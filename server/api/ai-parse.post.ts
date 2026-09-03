// Types inlined here — Nitro can't cross srcDir boundary to ~/types
type ProjectStatus = 'active' | 'paused' | 'completed'
type TaskStatus = 'backlog' | 'todo' | 'in_progress' | 'blocked' | 'done' | 'skipped'
type TaskPriority = 'low' | 'medium' | 'high'
type RepeatDay = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun'
type ContactRelationship = 'friend' | 'family' | 'colleague' | 'client' | 'mentor' | 'other'
interface AIDraftProject { name: string; description?: string; color?: string; status: ProjectStatus }
interface AIDraftTask { projectName: string; title: string; description?: string; status: TaskStatus; priority: TaskPriority; dueDate?: string; dueTime?: string; labels: string[]; notifyMins?: number[] }
interface AIDraftRoutine { title: string; category: string; repeatDays: RepeatDay[]; preferredTime?: string; priority: TaskPriority; notifyTimes?: string[] }
interface AIDraftPerson { name: string; relationship?: ContactRelationship; company?: string; notes?: string }
interface AIDraftNote { type: 'note' | 'journal' | 'quote'; content: string; title?: string; source?: string }
/** `amount` is MAJOR units exactly as spoken (450, 12.5) — the client converts to minor. */
interface AIDraftExpense { kind: 'expense' | 'income'; amount: number; categoryName: string; date?: string; note?: string }
interface AIDraft { projects: AIDraftProject[]; tasks: AIDraftTask[]; routines: AIDraftRoutine[]; people: AIDraftPerson[]; notes: AIDraftNote[]; expenses: AIDraftExpense[] }

interface ParseContext {
  projects?: string[]
  people?: Array<{ name: string; relationship: string }>
  /** Existing finance category labels, as the user reads them in the UI. */
  categories?: string[]
}

// ── Fuzzy matching ──────────────────────────────────────────────────────────────

/**
 * Normalize Cyrillic for fuzzy comparison.
 * Handles the most common speech-to-text substitutions in Russian:
 *   э ↔ е  (main case: Дэйлик vs Дейлик)
 *   й ↔ и  (Дейлик vs Деилик)
 *   ё ↔ е  (часто опускается)
 *   ъ → '' (твёрдый знак)
 */
function normRu(s: string): string {
  return s.toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/э/g, 'е')
    .replace(/й/g, 'и')
    .replace(/ъ/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function levenshtein(a: string, b: string): number {
  const m = a.length, n = b.length
  const dp = Array.from({ length: m + 1 }, (_, i) =>
    Array.from({ length: n + 1 }, (_, j) => i === 0 ? j : j === 0 ? i : 0),
  )
  for (let i = 1; i <= m; i++)
    for (let j = 1; j <= n; j++)
      dp[i][j] = a[i - 1] === b[j - 1]
        ? dp[i - 1][j - 1]
        : 1 + Math.min(dp[i - 1][j], dp[i][j - 1], dp[i - 1][j - 1])
  return dp[m][n]
}

/**
 * Find best fuzzy match among candidates.
 * Returns the canonical name if similarity ≥ threshold, else null.
 */
function fuzzyFind(query: string, candidates: string[], threshold = 0.72): string | null {
  if (!query || !candidates.length) return null
  const nQuery = normRu(query)
  let best: string | null = null
  let bestSim = 0
  for (const c of candidates) {
    const nC = normRu(c)
    if (nC === nQuery) return c                                          // exact after normalization
    const dist = levenshtein(nQuery, nC)
    const sim  = 1 - dist / Math.max(nQuery.length, nC.length, 1)
    if (sim > bestSim && sim >= threshold) { bestSim = sim; best = c }
  }
  return best
}

/**
 * Transliterate Cyrillic → Latin so AI can match even when SpeechRecognition
 * returns "Daylik" for the project named "Дэйлик".
 */
function translit(s: string): string {
  const map: Record<string, string> = {
    'а':'a','б':'b','в':'v','г':'g','д':'d','е':'e','ё':'yo','ж':'zh','з':'z',
    'и':'i','й':'y','к':'k','л':'l','м':'m','н':'n','о':'o','п':'p','р':'r',
    'с':'s','т':'t','у':'u','ф':'f','х':'kh','ц':'ts','ч':'ch','ш':'sh',
    'щ':'shch','ъ':'','ы':'y','ь':'','э':'e','ю':'yu','я':'ya',
  }
  return s.toLowerCase().split('').map(c => map[c] ?? c).join('')
}

/**
 * Snap each expense onto a real category name.
 * Both the model and the mock parser can hand back the spoken form
 * ("продукты", "зарплату"); the client links by exact label, so a noun that
 * isn't normalized here silently lands as an uncategorized transaction.
 */
function resolveExpenseCategories(draft: AIDraft, categoryNames: string[]): AIDraft {
  draft.expenses ??= []
  if (!categoryNames.length) return draft
  for (const expense of draft.expenses) {
    if (!expense.categoryName) continue
    const match = fuzzyFind(expense.categoryName, categoryNames)
    if (match) expense.categoryName = match
  }
  return draft
}

// ── System prompt ────────────────────────────────────────────────────────────────

const SYSTEM_PROMPT = `You are a smart personal productivity assistant. Your job is to listen to natural voice input (Russian or English, thinking out loud, incomplete sentences, mixed language) and convert it into structured productivity items using SEMANTIC UNDERSTANDING — not keyword matching.

OUTPUT: raw JSON only. No markdown fences, no explanation.

Schema:
{
  "projects": [{ "name": string, "description": string|null, "color": string|null, "status": "active"|"paused"|"completed" }],
  "tasks":    [{ "projectName": string, "title": string, "description": string|null, "status": "todo"|"backlog"|"in_progress"|"blocked"|"done"|"skipped", "priority": "low"|"medium"|"high", "dueDate": "YYYY-MM-DD"|null, "dueTime": "HH:MM"|null, "labels": string[], "notifyMins": number[]|null }],
  "routines": [{ "title": string, "category": string, "repeatDays": ["mon","tue","wed","thu","fri","sat","sun"], "preferredTime": "morning"|"afternoon"|"evening"|"night"|null, "priority": "low"|"medium"|"high", "notifyTimes": string[]|null }],
  "people":   [{ "name": string, "relationship": "friend"|"family"|"colleague"|"client"|"mentor"|"other"|null, "company": string|null, "notes": string|null }],
  "notes":    [{ "type": "note"|"journal"|"quote", "content": string, "title": string|null, "source": string|null }],
  "expenses": [{ "kind": "expense"|"income", "amount": number, "categoryName": string, "date": "YYYY-MM-DD"|null, "note": string|null }]
}

HOW TO INFER INTENT (use common sense):

PROJECT — create when the user mentions a life area, ongoing effort, or named domain.
  Examples: "дом", "ремонт", "работа", "фитнес", "сайт", "клиент Вася", "учёба", "project X"
  If context lists existing projects → assign tasks to them by name, don't create duplicates.

TASK — create for any concrete one-time action or thing to do.
  Examples: "купить", "позвонить", "написать", "починить", "сдать", "отправить", meetings, calls.
  If an action belongs to a mentioned/existing project → assign to it; else → "Inbox".
  If context lists existing projects, match by name or transliteration (even partial/lowercase/phonetic variant).
  notifyMins: extract from phrases like "напомни за 30 минут", "remind me 1 hour before", "напоминание за 15 минут" → [30], [60], [15]. null if not mentioned.

ROUTINE — create for anything habitual or repeated.
  Examples: "каждый день", "по утрам", "регулярно", "привычка", "every morning/day", "daily".
  notifyTimes: extract from phrases like "напомни в 9 утра", "уведомление в 20:00", "remind me at 8am" → ["09:00"], ["20:00"], ["08:00"]. null if not mentioned.

PERSON — create when the user wants to add/remember a contact.
  Examples: "добавь контакт Маша", "запомни Колю коллегу", "add contact John from Apple"
  Relationship values: friend / family / colleague / client / mentor / other
  Russian: друг→friend, семья→family, коллега→colleague, клиент→client, ментор→mentor
  If context lists existing people → don't create duplicates.

NOTE — create when the user wants to record a thought, idea, quote, or journal entry.
  Examples: "запиши идею", "заметка:", "цитата:", "хочу запомнить", "note:", "idea:"
  Types: note (general), journal (personal reflection), quote (attributed saying)

EXPENSE / INCOME — create an "expenses" entry whenever the user states that money was spent or received.
  Spent: "потратил 450 на продукты", "отдал 1200 за такси", "заплатил 3 тысячи за интернет", "spent 20 on coffee", "paid 15 for parking" → kind "expense"
  Received: "получил зарплату 90 тысяч", "пришло 50000", "заработал 300 долларов", "got paid 1500", "salary came in" → kind "income"
  amount: MAJOR units exactly as spoken — 450 means 450, 12.5 means 12.5. NEVER convert to kopecks/cents, never multiply by 100.
  Russian numerals spoken as words must be resolved to digits: "четыреста пятьдесят" → 450, "девяносто тысяч" → 90000, "90 тысяч" → 90000, "полторы тысячи" → 1500, "два с половиной" → 2.5.
  categoryName: if context lists existing categories and one plausibly fits the thing bought ("продукты"/"еда" → Продукты, "такси"/"метро" → Транспорт, "coffee"/"lunch" → Cafés, "зарплата" → Зарплата), use that EXACT existing name. Otherwise use the spoken noun. Empty string "" when nothing was named.
  date: only when the user said one ("вчера" → yesterday's date, "сегодня" → today's date); null otherwise.
  note: extra detail worth keeping, else null.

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
Output: {"projects":[{"name":"Дом","status":"active","description":null,"color":null}],"tasks":[],"routines":[],"people":[],"notes":[],"expenses":[]}

Input: "задача в Дейлик обновить дизайн" (existing projects: "Дэйлик (daylik)")
Output: {"projects":[],"tasks":[{"projectName":"Дэйлик","title":"Обновить дизайн","status":"todo","priority":"medium","dueDate":null,"dueTime":null,"labels":[],"notifyMins":null,"description":null}],"routines":[],"people":[],"notes":[],"expenses":[]}

Input: "встреча с командой завтра в 15:00, напомни за 30 минут"
Output: {"projects":[],"tasks":[{"projectName":"Inbox","title":"Встреча с командой","status":"todo","priority":"medium","dueDate":"<tomorrow>","dueTime":"15:00","labels":[],"notifyMins":[30],"description":null}],"routines":[],"people":[],"notes":[],"expenses":[]}

Input: "зарядка по утрам, напомни в 7:00"
Output: {"projects":[],"tasks":[],"routines":[{"title":"Зарядка","category":"Health","repeatDays":["mon","tue","wed","thu","fri","sat","sun"],"preferredTime":"morning","priority":"medium","notifyTimes":["07:00"]}],"people":[],"notes":[],"expenses":[]}

Input: "добавь контакт Маша с отношением Семья"
Output: {"projects":[],"tasks":[],"routines":[],"people":[{"name":"Маша","relationship":"family","company":null,"notes":null}],"notes":[],"expenses":[]}

Input: "хочу заняться ремонтом, надо купить краску и вызвать мастера"
Output: {"projects":[{"name":"Ремонт","status":"active","description":null,"color":null}],"tasks":[{"projectName":"Ремонт","title":"Купить краску","status":"todo","priority":"medium","dueDate":null,"dueTime":null,"labels":[],"notifyMins":null,"description":null},{"projectName":"Ремонт","title":"Вызвать мастера","status":"todo","priority":"medium","dueDate":null,"dueTime":null,"labels":[],"notifyMins":null,"description":null}],"routines":[],"people":[],"notes":[],"expenses":[]}

Input: "купить продукты сегодня срочно и позвонить маме"
Output: {"projects":[],"tasks":[{"projectName":"Inbox","title":"Купить продукты","status":"todo","priority":"high","dueDate":"<today>","dueTime":null,"labels":[],"notifyMins":null,"description":null},{"projectName":"Inbox","title":"Позвонить маме","status":"todo","priority":"medium","dueDate":null,"dueTime":null,"labels":[],"notifyMins":null,"description":null}],"routines":[],"people":[],"notes":[],"expenses":[]}

Input: "потратил четыреста пятьдесят на продукты" (existing categories: Продукты, Кафе, Транспорт, Зарплата)
Output: {"projects":[],"tasks":[],"routines":[],"people":[],"notes":[],"expenses":[{"kind":"expense","amount":450,"categoryName":"Продукты","date":null,"note":null}]}

Input: "получил зарплату 90 тысяч и отдал 1200 за такси" (existing categories: Продукты, Кафе, Транспорт, Зарплата)
Output: {"projects":[],"tasks":[],"routines":[],"people":[],"notes":[],"expenses":[{"kind":"income","amount":90000,"categoryName":"Зарплата","date":null,"note":null},{"kind":"expense","amount":1200,"categoryName":"Транспорт","date":null,"note":null}]}

Input: "spent 20 on coffee" (existing categories: Groceries, Cafés, Transport)
Output: {"projects":[],"tasks":[],"routines":[],"people":[],"notes":[],"expenses":[{"kind":"expense","amount":20,"categoryName":"Cafés","date":null,"note":null}]}

RULES:
- Empty array [] for unused categories — never null for arrays
- Replace <today> and <tomorrow> with actual YYYY-MM-DD dates from the user message
- If unsure project vs task, prefer task
- Extract EVERY item mentioned, don't skip anything
- A statement that money was spent or received is an "expenses" entry, NOT a task — "потратил 450 на продукты" is an expense, "купить продукты" is a task
- expenses[].amount is always MAJOR units as spoken; never kopecks/cents, never a string
- For notifyMins/notifyTimes: null means "no notification requested" — never guess`

export default defineEventHandler(async (event) => {
  await requireUserId(event)

  const body = await readBody<{ transcript: string; context?: ParseContext }>(event)
  if (!body?.transcript?.trim()) {
    throw createError({ statusCode: 400, message: 'transcript is required' })
  }
  // Bound the paid LLM call: a sane transcript is a few hundred characters, a
  // runaway body shouldn't cost real money or parse for minutes.
  if (body.transcript.length > 12000) {
    throw createError({ statusCode: 413, message: 'Transcript too long' })
  }

  const projectNames  = body.context?.projects ?? []
  const peopleNames   = body.context?.people?.map(p => p.name) ?? []
  const categoryNames = body.context?.categories ?? []

  const apiKey = process.env.GROQ_API_KEY
  if (!apiKey || apiKey === 'your-groq-api-key-here') {
    console.warn('[ai-parse] GROQ_API_KEY not set, falling back to mock parser')
    return resolveExpenseCategories(mockParseTranscript(body.transcript), categoryNames)
  }

  try {
    const { default: OpenAI } = await import('openai')
    const client = new OpenAI({
      apiKey,
      baseURL: 'https://api.groq.com/openai/v1',
    })

    const today    = new Date().toISOString().split('T')[0]
    const tomorrow = new Date(Date.now() + 86400000).toISOString().split('T')[0]

    // Build user message with context + transliteration hints so the AI can match
    // even when SpeechRecognition returns a Latin/phonetic variant of a Cyrillic name
    let userMsg = `Today is ${today} (tomorrow is ${tomorrow}).`
    if (projectNames.length) {
      const list = projectNames.map(p => {
        const tr = translit(p)
        return tr !== p.toLowerCase() ? `${p} (${tr})` : p
      }).join(', ')
      userMsg += `\nExisting projects (match by name, transliteration, or phonetic variant; use EXACT existing name; don't recreate): ${list}`
    }
    if (body.context?.people?.length) {
      userMsg += `\nExisting contacts (don't recreate): ${body.context.people.map(p => `${p.name} (${p.relationship})`).join(', ')}`
    }
    if (categoryNames.length) {
      userMsg += `\nExisting categories (match by name; use EXACT existing name): ${categoryNames.join(', ')}`
    }
    userMsg += `\n\nTranscript: "${body.transcript}"`

    const response = await client.chat.completions.create({
      model: 'llama-3.3-70b-versatile',
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user',   content: userMsg },
      ],
      response_format: { type: 'json_object' },
      temperature: 0.1,
    })

    const text = response.choices[0]?.message?.content ?? ''
    console.log('[ai-parse] raw model response:', text)
    const jsonMatch = text.match(/\{[\s\S]*\}/)
    const parsed = JSON.parse(jsonMatch?.[0] ?? text) as AIDraft
    parsed.people ??= []
    parsed.notes  ??= []
    parsed.expenses ??= []

    // ── Post-process: fuzzy-match projectName against real project list ──────────
    // Catches cases where the AI didn't normalize a phonetic variant itself
    for (const task of parsed.tasks) {
      if (task.projectName && task.projectName !== 'Inbox' && task.projectName !== 'Входящие') {
        const match = fuzzyFind(task.projectName, projectNames)
        if (match) task.projectName = match
      }
    }

    // Same treatment for spoken expense categories ("продукты" → "Продукты")
    resolveExpenseCategories(parsed, categoryNames)

    console.log('[ai-parse] parsed result:', JSON.stringify(parsed))
    return parsed
  }
  catch (err) {
    console.error('[ai-parse] Groq error, falling back to mock:', err)
    return resolveExpenseCategories(mockParseTranscript(body.transcript), categoryNames)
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

// ─── Money statements ────────────────────────────────────────────────────────
// "потратил 450 на продукты", "spent 20 on coffee", "получил зарплату 90 тысяч".
// Capture groups: 1 = words between the verb and the amount, 2 = digits,
// 3 = thousand multiplier, 4 = the noun after "на"/"за"/"on"/"for".

const MONEY_WORD   = '[^\\s\\d,.;!?]+'
const MONEY_AMOUNT = '(\\d{1,3}(?:[\\s\\u00A0\\u202F]\\d{3})+(?:[.,]\\d{1,2})?|\\d+(?:[.,]\\d{1,2})?)\\s*(тысяч[аиу]?|тыс\\.?|k|thousand)?'
const MONEY_UNIT   = '(?:рубл\\S*|руб\\.?|₽|доллар\\S*|евро|dollars?|bucks|euros?|usd|eur)?'
const MONEY_TAIL   = `(?:\\s*(?:на|за|on|for)\\s+((?!и\\s|and\\s)${MONEY_WORD}(?:\\s+(?!и\\s|and\\s)${MONEY_WORD})?))?`

function moneyRe(verbs: string): RegExp {
  return new RegExp(`(?:${verbs})\\s+([^\\d,.;]{0,32}?)\\s*${MONEY_AMOUNT}\\s*${MONEY_UNIT}${MONEY_TAIL}`, 'gi')
}

const MONEY_PATTERNS: Array<{ kind: 'expense' | 'income'; re: RegExp }> = [
  // Income first — "got paid 1500" would otherwise be claimed by the "paid" verb.
  { kind: 'income',  re: moneyRe('получил(?:а|и)?|пришл[оаи]|заработал(?:а|и)?|зарплата|received|earned|got\\s+paid|salary') },
  { kind: 'expense', re: moneyRe('потратил(?:а|и)?|истратил(?:а|и)?|отдал(?:а|и)?|заплатил(?:а|и)?|оплатил(?:а|и)?|купил(?:а|и)?|spent|paid|bought') },
]

/** "1 200,30" → 1200.3, "90 тысяч" → 90000. Null when it isn't a usable amount. */
function parseSpokenAmount(digits: string, multiplier?: string): number | null {
  const amount = Number(digits.replace(/[\s\u00A0\u202F]/g, '').replace(',', '.'))
  if (!Number.isFinite(amount) || amount <= 0) return null
  return multiplier ? amount * 1000 : amount
}

/**
 * Spoken nouns → the category LABELS the client matches against
 * (case-insensitively). The labels are what the user reads in the UI, not the
 * internal slugs — so "Продукты", not "groceries".
 */
const MONEY_CATEGORY_LABELS: Record<string, string> = {
  продукты: 'Продукты', продуктов: 'Продукты', еда: 'Продукты', food: 'Groceries', groceries: 'Groceries',
  кофе: 'Кафе', кафе: 'Кафе', обед: 'Кафе', lunch: 'Cafés', coffee: 'Cafés',
  такси: 'Транспорт', метро: 'Транспорт', бензин: 'Транспорт', транспорт: 'Транспорт', transport: 'Transport', taxi: 'Transport', fuel: 'Transport',
  зарплата: 'Зарплата', salary: 'Salary', зарплату: 'Зарплата',
  'got paid': 'Salary', 'gotpaid': 'Salary', 'получил зарплату': 'Зарплата',
}

/** Normalize a spoken noun and resolve it against the known labels. */
function categoryLabelForNoun(noun: string): string {
  const key = noun.trim().toLowerCase().replace(/[.,!?;:]+$/g, '')
  return MONEY_CATEGORY_LABELS[key] ?? noun
}

/** Spoken noun: what follows "на"/"за"/"on"/"for", else what precedes the amount. */
function moneyCategoryNoun(before: string, after?: string): string {
  const raw = (after || before || '').trim().replace(/[.,!?;:]+$/, '')
  // JS \b is ASCII-only, so the Cyrillic-safe word boundary is spelled out.
  const noun = raw.replace(/(?:^|\s)(?:на|за|в|по|on|for|of)\s*$/i, '').trim().split(/\s+/).slice(0, 3).join(' ')
  return categoryLabelForNoun(noun)
}

/**
 * Pull every money statement out of the transcript, returning the leftover text
 * so the task parser doesn't ALSO turn "потратил 450 на продукты" into a task.
 */
function extractExpenses(text: string): { expenses: AIDraftExpense[]; rest: string } {
  const expenses: AIDraftExpense[] = []
  const spans: Array<[number, number]> = []
  let rest = text
  for (const { kind, re } of MONEY_PATTERNS) {
    for (const m of text.matchAll(re)) {
      const start = m.index ?? 0
      const end   = start + m[0].length
      if (spans.some(([s, e]) => start < e && end > s)) continue   // both verb lists hit the same words
      const amount = parseSpokenAmount(m[2], m[3])
      if (amount === null) continue
      spans.push([start, end])
      expenses.push({ kind, amount, categoryName: moneyCategoryNoun(m[1], m[4]) })
      rest = rest.replace(m[0], ' ')
    }
  }
  return { expenses, rest }
}

function mockParseTranscript(transcript: string): AIDraft {
  const result: AIDraft = { projects: [], tasks: [], routines: [], people: [], notes: [], expenses: [] }
  let s = transcript.trim()
  const extractedProjectNames: string[] = []

  // ── Routines first (habitual language) ──────────────────────────────────────
  if (/каждый|каждое|ежедневно|регулярно|привычка|по утрам|по вечерам/i.test(s)
    || /every\s+(morning|evening|night|day|afternoon|weekday|weekend)|daily|remind\s+me/i.test(s)) {
    let preferredTime: string | undefined
    if (/утр|morning/i.test(s)) preferredTime = 'morning'
    else if (/вечер|evening/i.test(s)) preferredTime = 'evening'
    else if (/ночь|night/i.test(s)) preferredTime = 'night'
    else if (/день|afternoon/i.test(s)) preferredTime = 'afternoon'
    const repeatDays: RepeatDay[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']
    const titleMatch = s.match(/(?:каждый\s+\w+|каждое\s+\w+|по утрам|по вечерам|every\s+\w+|daily)\s+(.+)/i)
    const title = titleMatch ? cap(titleMatch[1].trim()) : cap(s)
    result.routines.push({ title, category: inferCategory(title), repeatDays, preferredTime, priority: 'medium' })
    return result
  }

  // ── Money statements (a spent/received amount is an expense, never a task) ───
  const money = extractExpenses(s)
  if (money.expenses.length) {
    result.expenses.push(...money.expenses)
    // The cut leaves a dangling conjunction ("… и надо позвонить маме")
    s = money.rest.replace(/\s+/g, ' ').replace(/^(?:[,;]|и|and)\s+/i, '').trim()
    if (!s) return result
  }

  // ── Projects ─────────────────────────────────────────────────────────────────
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
  const chunks = s.split(/\s+и\s+|\s+,\s+и\s+|\s*,\s*(?=(?:купить|позвонить|написать|сделать|починить|отправить|встреча|задача|нужно|надо|buy|call|write|fix|send|review|finish|prepare|schedule)\s)/i)

  for (const chunk of chunks) {
    const c = chunk.trim()
    if (!c) continue

    const ruTaskMatch  = c.match(/(?:задача\s+|нужно\s+|надо\s+|хочу\s+сделать\s+|не забыть\s+)?(?:купить|позвонить|написать|сделать|починить|отправить|встретиться|позвать|оплатить|проверить|подготовить|обсудить|согласовать|вызвать|записаться|забронировать)\s+(.+)/i)
    const ruGenericTask = c.match(/(?:задача|нужно|надо)\s+(?:(?:будет|сделать)\s+)?(.+)/i)
    const enTaskMatch  = c.match(/(?:(?:i\s+)?(?:need|have)\s+to\s+|(?:add|create)\s+(?:a\s+)?task\s+(?:to\s+)?)?(?:buy|call|write|fix|review|finish|prepare|send|schedule|book|check|discuss|set up|update)\s+(.+)/i)
    const enGenericTask = c.match(/(?:task|i need to|i have to|i should|don't forget to)\s+(.+)/i)

    const match = ruTaskMatch || ruGenericTask || enTaskMatch || enGenericTask
    if (!match) continue

    let title = (ruTaskMatch
      ? (c.match(/^(.+)/i)?.[0] ?? match[1])
      : match[1]).trim()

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

    title = cap(title.replace(/[.,!?]+$/, '').trim())
    if (!title || title.length < 2) continue

    const projectName = extractedProjectNames.length === 1 ? extractedProjectNames[0] : 'Inbox'
    if (!result.tasks.find(t => t.title === title)) {
      result.tasks.push({ projectName, title, status: 'todo', priority, dueDate, labels: [] })
    }
  }

  return result
}
