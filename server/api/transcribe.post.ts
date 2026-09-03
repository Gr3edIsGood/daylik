const MAX_AUDIO_BYTES = 10 * 1024 * 1024 // ~10 MiB — large enough for a spoken message, small enough to bound memory + paid Whisper cost

export default defineEventHandler(async (event) => {
  // Paid AI endpoint — must be a signed-in user so an anonymous client can't
  // burn Groq credits or memory via unbounded multipart uploads.
  await requireUserId(event)

  const apiKey = process.env.GROQ_API_KEY
  if (!apiKey) {
    throw createError({ statusCode: 500, message: 'GROQ_API_KEY not configured' })
  }

  const formData = await readFormData(event)
  const audioFile = formData.get('audio') as File | null
  if (audioFile && typeof audioFile !== 'string' && audioFile.size > MAX_AUDIO_BYTES) {
    throw createError({ statusCode: 413, message: 'Audio file too large' })
  }

  if (!audioFile || typeof audioFile === 'string') {
    throw createError({ statusCode: 400, message: 'No audio file provided' })
  }

  try {
    const { default: OpenAI } = await import('openai')
    const client = new OpenAI({
      apiKey,
      baseURL: 'https://api.groq.com/openai/v1',
    })

    const transcription = await client.audio.transcriptions.create({
      file: audioFile,
      model: 'whisper-large-v3-turbo',
      response_format: 'json',
    })

    return { transcript: transcription.text }
  }
  catch (err: any) {
    console.error('[transcribe] Whisper error:', err)
    throw createError({ statusCode: 500, message: err?.message ?? 'Transcription failed' })
  }
})
