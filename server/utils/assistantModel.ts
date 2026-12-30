import OpenAI from 'openai'
import type { ChatFn } from './assistant'

/**
 * Model access for the assistant, over any OpenAI-compatible API. Speech is
 * recognized on the user's device (app/lib/recognizer), so audio never reaches
 * the server.
 *
 * Provider and model are configuration, not code: providers retire models
 * (llama-3.3-70b-versatile started returning 404 on Groq and every voice
 * request silently fell back to a regex parser), so a retirement is fixed by
 * changing AI_MODEL, and failures surface as errors instead of a fake answer.
 */
export const ASSISTANT_MODEL = process.env.AI_MODEL || 'openai/gpt-oss-120b'

let client: OpenAI | null = null

function assistantClient(): OpenAI {
  const apiKey = process.env.AI_API_KEY
  if (!apiKey) throw new Error('AI_API_KEY is not configured')
  client ??= new OpenAI({
    apiKey,
    baseURL:    process.env.AI_BASE_URL || 'https://api.groq.com/openai/v1',
    timeout:    45_000,
    maxRetries: 1,
  })
  return client
}

export interface ChatUsage { promptTokens: number; completionTokens: number }

export type ReasoningEffort = 'low' | 'medium' | 'high'
export const ASSISTANT_REASONING: ReasoningEffort = (process.env.AI_REASONING_EFFORT as ReasoningEffort) || 'low'

export function createAssistantChat(
  model = ASSISTANT_MODEL,
  options: { reasoningEffort?: ReasoningEffort; onUsage?: (usage: ChatUsage) => void } = {},
): ChatFn {
  return async (messages) => {
    // Standard parameters only: provider-specific ones may be rejected elsewhere.
    const response = await assistantClient().chat.completions.create({
      model,
      messages,
      response_format:       { type: 'json_object' },
      temperature:           0.2,
      max_completion_tokens: 6000,
      reasoning_effort:      options.reasoningEffort ?? ASSISTANT_REASONING,
    })
    if (response.usage) options.onUsage?.({ promptTokens: response.usage.prompt_tokens, completionTokens: response.usage.completion_tokens })
    const content = response.choices[0]?.message?.content
    if (!content) throw new Error(`Empty completion (finish_reason=${response.choices[0]?.finish_reason ?? 'unknown'})`)
    return content
  }
}
