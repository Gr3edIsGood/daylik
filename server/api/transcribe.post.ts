import { eq } from 'drizzle-orm'
import { RateLimitError } from 'openai'
import { db } from '../db/index'
import { contacts, projects } from '../db/schema'

const MAX_AUDIO_BYTES = 10 * 1024 * 1024 // ~10 MiB — large enough for a spoken message, small enough to bound memory + paid Whisper cost
const MAX_PROMPT_CHARS = 600            // Whisper only reads the last ~224 tokens of the prompt

export default defineEventHandler(async (event) => {
  // Paid AI endpoint — must be a signed-in user so an anonymous client can't
  // burn Groq credits or memory via unbounded multipart uploads.
  const userId = await requireUserId(event)

  const formData = await readFormData(event)
  const audioFile = formData.get('audio')
  if (!audioFile || typeof audioFile === 'string') {
    throw createError({ statusCode: 400, message: 'No audio file provided' })
  }
  if (audioFile.size > MAX_AUDIO_BYTES) {
    throw createError({ statusCode: 413, message: 'Audio file too large' })
  }
  const language = formData.get('language') === 'en' ? 'en' : 'ru'

  // The user's own names as a spelling hint: without it Whisper writes
  // "Дейлик" for the project "Дэйлик" and the assistant can't match it.
  const names = [
    ...db.select({ name: projects.name }).from(projects).where(eq(projects.userId, userId)).all(),
    ...db.select({ name: contacts.name }).from(contacts).where(eq(contacts.userId, userId)).all(),
  ].map(r => r.name).filter(n => n !== 'Inbox')
  const prompt = [...new Set(names)].join(', ').slice(0, MAX_PROMPT_CHARS)

  const started = Date.now()
  try {
    const transcription = await groqClient().audio.transcriptions.create({
      file:            audioFile,
      model:           STT_MODEL,
      language,
      response_format: 'json',
      temperature:     0,
      ...(prompt ? { prompt } : {}),
    })
    console.info(`[transcribe] ok ${Date.now() - started}ms bytes=${audioFile.size}`)
    return { transcript: transcription.text.trim() }
  }
  catch (err) {
    console.error(`[transcribe] failed after ${Date.now() - started}ms:`, err instanceof Error ? err.message : err)
    if (err instanceof RateLimitError) throw createError({ statusCode: 429, message: 'transcription_busy' })
    throw createError({ statusCode: 502, message: 'transcription_unavailable' })
  }
})
