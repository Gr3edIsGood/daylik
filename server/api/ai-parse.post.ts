// Types inlined here — Nitro can't cross srcDir boundary to ~/types
type ProjectStatus = 'active' | 'paused' | 'completed'
type TaskStatus = 'backlog' | 'todo' | 'in_progress' | 'blocked' | 'done' | 'skipped'
type TaskPriority = 'low' | 'medium' | 'high'
type RepeatDay = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun'
type ContactRelationship = 'friend' | 'family' | 'colleague' | 'client' | 'mentor' | 'other'
interface AIDraftProject { name: string; description?: string; color?: string; status: ProjectStatus }
interface AIDraftTask { projectName: string; title: string; description?: string; status: TaskStatus; priority: TaskPriority; dueDate?: string; dueTime?: string; labels: string[] }
interface AIDraftRoutine { title: string; category: string; repeatDays: RepeatDay[]; preferredTime?: string; priority: TaskPriority }
interface AIDraftPerson { name: string; relationship?: ContactRelationship; company?: string; notes?: string }
interface AIDraftNote { type: 'note' | 'journal' | 'quote'; content: string; title?: string; source?: string }
interface AIDraft { projects: AIDraftProject[]; tasks: AIDraftTask[]; routines: AIDraftRoutine[]; people: AIDraftPerson[]; notes: AIDraftNote[] }

interface ParseContext {
  projects?: string[]
  people?: Array<{ name: string; relationship: string }>
}

const SYSTEM_PROMPT = `You are a smart personal productivity assistant. Your job is to listen to natural voice input (Russian or English, thinking out loud, incomplete sentences, mixed language) and convert it into structured productivity items using SEMANTIC UNDERSTANDING — not keyword matching.

OUTPUT: raw JSON only. No markdown fences, no explanation.

Schema:
{
  "projects": [{ "name": string, "description": string|null, "color": string|null, "status": "active"|"paused"|"completed" }],
  "tasks":    [{ "projectName": string, "title": string, "description": string|null, "status": "todo"|"backlog"|"in_progress"|"blocked"|"done"|"skipped", "priority": "low"|"medium"|"high", "dueDate": "YYYY-MM-DD"|null, "dueTime": string|null, "labels": string[] }],
  "routines": [{ "title": string, "category": string, "repeatDays": ["mon","tue","wed","thu","fri","sat","sun"], "preferredTime": "morning"|"afternoon"|"evening"|"night"|null, "priority": "low"|"medium"|"high" }],
  "people":   [{ "name": string, "relationship": "friend"|"family"|"colleague"|"client"|"mentor"|"other"|null, "company": string|null, "notes": string|null }],
  "notes":    [{ "type": "note"|"journal"|"quote", "content": string, "title": string|null, "source": string|null }]
}

HOW TO INFER INTENT (use common sense):

PROJECT — create when the user mentions a life area, ongoing effort, or named domain.
  Examples: "дом", "ремонт", "работа", "фитнес", "сайт", "клиент Вася", "учёба", "project X"
  If context lists existing projects → assign tasks to them by name, don't create duplicates.

TASK — create for any concrete one-time action or thing to do.
  Examples: "купить", "позвонить", "написать", "починить", "сдать", "отправить", meetings, calls.
  If an action belongs to a mentioned/existing project → assign to it; else → "Inbox".
  If context lists existing projects, match by name (even partial/lowercase).

ROUTINE — create for anything habitual or repeated.
  Examples: "каждый день", "по утрам", "регулярно", "привычка", "every morning/day", "daily".

PERSON — create when the user wants to add/remember a contact.
  Examples: "добавь контакт Маша", "запомни Колю коллегу", "add contact John from Apple"
  Relationship values: friend / family / colleague / client / mentor / other
  Russian: друг→friend, семья→family, коллега→colleague, клиент→client, ментор→mentor
  If context lists existing people → don't create duplicates.

NOTE — create when the user wants to record a thought, idea, quote, or journal entry.
  Examples: "запиши идею", "заметка:", "цитата:", "хочу запомнить", "note:", "idea:"
  Types: note (general), journal (personal reflection), quote (attributed saying)

PRIORITY signals:
  срочно / важно / ASAP / urgent / горит → high
  потом / когда-нибудь / не срочно / someday / later → low
  default → medium

DATE signals:
  сегодня / today → today's date; завтра / tomorrow → tomorrow's date
  послезавтра → +2 days; на следующей неделе / next week → +7 days

LANGUAGE: Keep all text in the ORIGINAL language. Never translate.

EXAMPLES:

Input: "дом" (no existing projects)
Output: {"projects":[{"name":"Дом","status":"active","description":null,"color":null}],"tasks":[],"routines":[],"people":[],"notes":[]}

Input: "хочу заняться ремонтом, надо купить краску и вызвать мастера"
Output: {"projects":[{"name":"Ремонт","status":"active","description":null,"color":null}],"tasks":[{"projectName":"Ремонт","title":"Купить краску","status":"todo","priority":"medium","dueDate":null,"dueTime":null,"labels":[],"description":null},{"projectName":"Ремонт","title":"Вызвать мастера","status":"todo","priority":"medium","dueDate":null,"dueTime":null,"labels":[],"description":null}],"routines":[],"people":[],"notes":[]}

Input: "добавь контакт Маша с отношением Семья"
Output: {"projects":[],"tasks":[],"routines":[],"people":[{"name":"Маша","relationship":"family","company":null,"notes":null}],"notes":[]}

Input: "запомни Колю, он коллега из Яндекса"
Output: {"projects":[],"tasks":[],"routines":[],"people":[{"name":"Коля","relationship":"colleague","company":"Яндекс","notes":null}],"notes":[]}

Input: "заметка: проверить дедлайны перед каждой встречей"
Output: {"projects":[],"tasks":[],"routines":[],"people":[],"notes":[{"type":"note","content":"Проверить дедлайны перед каждой встречей","title":null,"source":null}]}

Input: "зарядка по утрам"
Output: {"projects":[],"tasks":[],"routines":[{"title":"Зарядка","category":"Health","repeatDays":["mon","tue","wed","thu","fri","sat","sun"],"preferredTime":"morning","priority":"medium"}],"people":[],"notes":[]}

Input: "купить продукты сегодня срочно и позвонить маме"
Output: {"projects":[],"tasks":[{"projectName":"Inbox","title":"Купить продукты","status":"todo","priority":"high","dueDate":"<today>","dueTime":null,"labels":[],"description":null},{"projectName":"Inbox","title":"Позвонить маме","status":"todo","priority":"medium","dueDate":null,"dueTime":null,"labels":[],"description":null}],"routines":[],"people":[],"notes":[]}

RULES:
- Empty array [] for unused categories — never null for arrays
- Replace <today> and <tomorrow> with actual YYYY-MM-DD dates from the user message
- If unsure project vs task, prefer task
- Extract EVERY item mentioned, don't skip anything`

export default defineEventHandler(async (event) => {
  const body = await readBody<{ transcript: string; context?: ParseContext }>(event)
  if (!body?.transcript?.trim()) {
    throw createError({ statusCode: 400, message: 'transcript is required' })
  }

  const apiKey = process.env.GROQ_API_KEY
  if (!apiKey || apiKey === 'your-groq-api-key-here') {
    console.warn('[ai-parse] GROQ_API_KEY not set, falling back to mock parser')
    return mockParseTranscript(body.transcript)
  }

  try {
    const { default: OpenAI } = await import('openai')
    const client = new OpenAI({
      apiKey,
      baseURL: 'https://api.groq.com/openai/v1',
    })

    const today    = new Date().toISOString().split('T')[0]
    const tomorrow = new Date(Date.now() + 86400000).toISOString().split('T')[0]

    // Build user message with context
    let userMsg = `Today is ${today} (tomorrow is ${tomorrow}).`
    if (body.context?.projects?.length) {
      userMsg += `\nExisting projects (use these names for tasks, don't recreate): ${body.context.projects.join(', ')}`
    }
    if (body.context?.people?.length) {
      userMsg += `\nExisting contacts (don't recreate): ${body.context.people.map(p => `${p.name} (${p.relationship})`).join(', ')}`
    }
    userMsg += `\n\nTranscript: "${body.transcript}"`

    const response = await client.chat.completions.create({
      model: 'llama-3.3-70b-versatile',
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: userMsg },
      ],
      response_format: { type: 'json_object' },
      temperature: 0.1,
    })

    const text = response.choices[0]?.message?.content ?? ''
    console.log('[ai-parse] raw model response:', text)
    const jsonMatch = text.match(/\{[\s\S]*\}/)
    const parsed = JSON.parse(jsonMatch?.[0] ?? text) as AIDraft
    // Ensure new arrays exist for backwards compatibility
    parsed.people ??= []
    parsed.notes  ??= []
    console.log('[ai-parse] parsed result:', JSON.stringify(parsed))
    return parsed
  }
  catch (err) {
    console.error('[ai-parse] Groq error, falling back to mock:', err)
    return mockParseTranscript(body.transcript)
  }
})

// ─── Fallback mock parser ────────────────────────────────────────────────────

function cap(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1)
}

function parseDatePhrase(phrase: string): string | undefined {
  const lower = phrase.toLowerCase().trim()
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  if (lower === 'today' || lower === 'сегодня') return today.toISOString().split('T')[0]
  if (lower === 'tomorrow' || lower === 'завтра') {
    const d = new Date(today); d.setDate(d.getDate() + 1)
    return d.toISOString().split('T')[0]
  }
  const dayNames: Record<string, number> = { sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6 }
  const m = lower.match(/(monday|tuesday|wednesday|thursday|friday|saturday|sunday)/)
  if (m) {
    const d = new Date(today)
    const delta = (dayNames[m[1]] - d.getDay() + 7) % 7 || 7
    d.setDate(d.getDate() + delta)
    return d.toISOString().split('T')[0]
  }
  return undefined
}

function inferCategory(title: string): string {
  if (/stretch|workout|exercise|run|walk|gym|water|sleep|meditat|breath|зарядка|спорт|бег|вода/i.test(title)) return 'Health'
  if (/read|study|learn|english|vocab|course|book|читать|учить|курс|книга/i.test(title)) return 'Learning'
  if (/work|meeting|email|report|code|deploy|отчёт|встреча|звонок|задача/i.test(title)) return 'Work'
  return 'General'
}

function mockParseTranscript(transcript: string): AIDraft {
  const result: AIDraft = { projects: [], tasks: [], routines: [] }
  const s = transcript.trim()
  const extractedProjectNames: string[] = []

  // ── Routines first (habitual language) ──────────────────────────────────────
  if (/каждый|каждое|ежедневно|регулярно|привычка|по утрам|по вечерам/i.test(s)
    || /every\s+(morning|evening|night|day|afternoon|weekday|weekend)|daily|remind\s+me/i.test(s)) {
    let preferredTime: RepeatDay extends never ? string : string | undefined
    if (/утр|morning/i.test(s)) preferredTime = 'morning'
    else if (/вечер|evening/i.test(s)) preferredTime = 'evening'
    else if (/ночь|night/i.test(s)) preferredTime = 'night'
    else if (/день|afternoon/i.test(s)) preferredTime = 'afternoon'
    const repeatDays: RepeatDay[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']
    // Strip the temporal prefix to get the actual habit title
    const titleMatch = s.match(/(?:каждый\s+\w+|каждое\s+\w+|по утрам|по вечерам|every\s+\w+|daily)\s+(.+)/i)
    const title = titleMatch ? cap(titleMatch[1].trim()) : cap(s)
    result.routines.push({ title, category: inferCategory(title), repeatDays, preferredTime, priority: 'medium' })
    return result
  }

  // ── Projects ─────────────────────────────────────────────────────────────────
  // Explicit: "проект X", "create project X", "project called X"
  const projectPatterns = [
    /(?:создай|добавь|новый|хочу|начать|заняться)\s+(?:проект\s+)?["«]?([а-яёА-ЯЁa-zA-Z][^"»!?,]{1,30})["»]?/i,
    /(?:create|add|new|start)\s+(?:a\s+)?project\s+(?:called|named)?\s*"?([a-zA-Z][^"!?,]{1,30})"?/i,
    /проект\s+["«]?([^"»!?,\n]+)["»]?/i,
  ]
  for (const pat of projectPatterns) {
    const m = s.match(pat)
    if (m) {
      const name = cap(m[1].trim())
      if (!result.projects.find(p => p.name === name)) {
        result.projects.push({ name, status: 'active' })
        extractedProjectNames.push(name)
      }
      break
    }
  }

  // ── Tasks ─────────────────────────────────────────────────────────────────────
  // Split by common Russian/English task conjunctions
  const chunks = s.split(/\s+и\s+|\s+,\s+и\s+|\s*,\s*(?=(?:купить|позвонить|написать|сделать|починить|отправить|встреча|задача|нужно|надо|buy|call|write|fix|send|review|finish|prepare|schedule)\s)/i)

  for (const chunk of chunks) {
    const c = chunk.trim()
    if (!c) continue

    // Task action words (Russian)
    const ruTaskMatch = c.match(/(?:задача\s+|нужно\s+|надо\s+|хочу\s+сделать\s+|не забыть\s+)?(?:купить|позвонить|написать|сделать|починить|отправить|встретиться|позвать|оплатить|проверить|подготовить|обсудить|согласовать|вызвать|записаться|забронировать)\s+(.+)/i)
    const ruGenericTask = c.match(/(?:задача|нужно|надо)\s+(?:(?:будет|сделать)\s+)?(.+)/i)
    // EN task verbs
    const enTaskMatch = c.match(/(?:(?:i\s+)?(?:need|have)\s+to\s+|(?:add|create)\s+(?:a\s+)?task\s+(?:to\s+)?)?(?:buy|call|write|fix|review|finish|prepare|send|schedule|book|check|discuss|set up|update)\s+(.+)/i)
    const enGenericTask = c.match(/(?:task|i need to|i have to|i should|don't forget to)\s+(.+)/i)

    const match = ruTaskMatch || ruGenericTask || enTaskMatch || enGenericTask
    if (!match) continue

    let title = (ruTaskMatch
      ? (c.match(/^(.+)/i)?.[0] ?? match[1])
      : match[1]).trim()

    // For Russian action verbs, use full phrase as title
    if (ruTaskMatch) {
      const actionVerb = c.match(/^(?:задача\s+|нужно\s+|надо\s+)?(купить|позвонить|написать|сделать|починить|отправить|встретиться|позвать|оплатить|проверить|подготовить|обсудить|согласовать|вызвать|записаться|забронировать\s+.+)/i)
      if (actionVerb) title = actionVerb[1].trim()
    }

    let dueDate: string | undefined
    let priority: TaskPriority = 'medium'

    if (/сегодня|today/i.test(title)) { dueDate = parseDatePhrase('сегодня'); title = title.replace(/сегодня|today/gi, '').trim() }
    if (/завтра|tomorrow/i.test(title)) { dueDate = parseDatePhrase('завтра'); title = title.replace(/завтра|tomorrow/gi, '').trim() }
    if (/срочно|важно|urgent|asap/i.test(title)) { priority = 'high'; title = title.replace(/срочно|важно|urgent|asap/gi, '').trim() }
    if (/потом|позже|someday|later/i.test(title)) { priority = 'low'; title = title.replace(/потом|позже|someday|later/gi, '').trim() }

    // Clean trailing punctuation
    title = cap(title.replace(/[.,!?]+$/, '').trim())
    if (!title || title.length < 2) continue

    const projectName = extractedProjectNames.length === 1 ? extractedProjectNames[0] : 'Inbox'
    if (!result.tasks.find(t => t.title === title)) {
      result.tasks.push({ projectName, title, status: 'todo', priority, dueDate, labels: [] })
    }
  }

  return result
}
