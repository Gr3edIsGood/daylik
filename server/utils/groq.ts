import OpenAI from 'openai'
import type { ChatFn } from './assistant'

/**
 * Groq (OpenAI-compatible) access for the assistant and speech-to-text.
 *
 * Models are configuration, not code: Groq retires models (llama-3.3-70b-
 * versatile started returning 404 and every voice request silently fell back
 * to a regex parser), so a retirement is fixed by changing AI_MODEL /
 * AI_STT_MODEL, and failures surface as errors instead of a fake answer.
 */
export const ASSISTANT_MODEL = process.env.AI_MODEL || 'openai/gpt-oss-120b'
export const STT_MODEL = process.env.AI_STT_MODEL || 'whisper-large-v3-turbo'

let client: OpenAI | null = null

export function groqClient(): OpenAI {
  const apiKey = process.env.GROQ_API_KEY
  if (!apiKey) throw new Error('GROQ_API_KEY is not configured')
  client ??= new OpenAI({
    apiKey,
    baseURL:    'https://api.groq.com/openai/v1',
    timeout:    45_000,
    maxRetries: 1,
  })
  return client
}

export interface ChatUsage { promptTokens: number; completionTokens: number }

export type ReasoningEffort = 'low' | 'medium' | 'high'
export const ASSISTANT_REASONING: ReasoningEffort = (process.env.AI_REASONING_EFFORT as ReasoningEffort) || 'low'

export function createGroqChat(
  model = ASSISTANT_MODEL,
  options: { reasoningEffort?: ReasoningEffort; onUsage?: (usage: ChatUsage) => void } = {},
): ChatFn {
  return async (messages) => {
    const response = await groqClient().chat.completions.create({
      model,
      messages,
      response_format:       { type: 'json_object' },
      temperature:           0.2,
      max_completion_tokens: 6000,
      reasoning_effort:      options.reasoningEffort ?? ASSISTANT_REASONING,
      // Groq-specific: keep the chain of thought out of the response body.
      include_reasoning:     false,
    } as OpenAI.ChatCompletionCreateParamsNonStreaming)
    if (response.usage) options.onUsage?.({ promptTokens: response.usage.prompt_tokens, completionTokens: response.usage.completion_tokens })
    const content = response.choices[0]?.message?.content
    if (!content) throw new Error(`Empty completion (finish_reason=${response.choices[0]?.finish_reason ?? 'unknown'})`)
    return content
  }
}
