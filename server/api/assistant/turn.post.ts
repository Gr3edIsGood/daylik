import { RateLimitError } from 'openai'
import { TurnRequestSchema, type TurnResponse } from '#shared/assistant'

export default defineEventHandler(async (event): Promise<TurnResponse> => {
  // Paid model call: signed-in users only.
  const userId = await requireUserId(event)

  const parsed = TurnRequestSchema.safeParse(await readBody(event))
  if (!parsed.success) {
    throw createError({ statusCode: 400, message: 'Invalid assistant request' })
  }

  const ctx = loadAssistantContext(userId, parsed.data.locale)
  const started = Date.now()
  try {
    const { dropped, ...response } = await runAssistantTurn(parsed.data, ctx, createAssistantChat())
    // Counts only — transcripts and drafts are personal data and stay out of logs.
    console.info(`[assistant] ok ${Date.now() - started}ms actions=${response.draft.length} dropped=${dropped} question=${response.needsAnswer}`)
    return response
  }
  catch (err) {
    console.error(`[assistant] failed after ${Date.now() - started}ms:`, err instanceof Error ? err.message : err)
    // Provider quota exhausted (SDK already retried once): tell the client to wait, not that the feature is broken.
    if (err instanceof RateLimitError) throw createError({ statusCode: 429, message: 'assistant_busy' })
    throw createError({ statusCode: 502, message: 'assistant_unavailable' })
  }
})
