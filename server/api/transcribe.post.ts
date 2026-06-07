export default defineEventHandler(async (event) => {
  const apiKey = process.env.GROQ_API_KEY
  if (!apiKey) {
    throw createError({ statusCode: 500, message: 'GROQ_API_KEY not configured' })
  }

  const formData = await readFormData(event)
  const audioFile = formData.get('audio') as File | null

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
