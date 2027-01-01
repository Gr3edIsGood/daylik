/**
 * Live assistant eval: runs scripts/eval/cases.ts through the production turn
 * code (runAssistantTurn + createAssistantChat) against real models and reports
 * per-model pass rates, latency and token use.
 *
 *   pnpm eval:voice-ai -- --models openai/gpt-oss-120b@low,openai/gpt-oss-20b@low [--only money,dates] [--per-category 3] [--tpm 4000] [--repeat 2]
 *
 * Needs AI_API_KEY and, for a provider other than Groq, AI_BASE_URL; all models
 * of one run come from that provider. The JSON report goes to stdout, the
 * human summary to stderr. Model output is non-deterministic:
 * compare rates across runs, don't read a single flip as a regression.
 *
 * Rate limits are shared with production when run with the production key.
 * --tpm caps this run's token use per model per minute; leave headroom for real
 * users. The default suits Groq's free tier (8000 tokens/min, 1000 requests/day);
 * raise it on a paid plan.
 * Configs run concurrently; configs of the same model share one budget.
 */
import type { DraftAction, HistoryMessage, SavedEntry } from '../shared/assistant'
import { runAssistantTurn, type AssistantContext, type ChatFn } from '../server/utils/assistant'
import { createAssistantChat, ASSISTANT_MODEL, ASSISTANT_REASONING, type ReasoningEffort } from '../server/utils/assistantModel'
import { BASE_CONTEXT, BASE_CONTEXT_EN, DEFAULT_CLOCK, type ActionMatcher, type EvalCase, type Expectation } from './eval/fixtures'
import { CASES } from './eval/cases'

/** Sliding one-minute token budget for one model. Calls run one at a time per budget. */
class TokenBudget {
  private entries: Array<{ at: number; tokens: number }> = []
  private queue: Promise<void> = Promise.resolve()
  private average = 3000
  private calls = 0

  constructor(private readonly tpm: number) {}

  /** Runs `fn` once the window has room for an average call; records its real token use. */
  run<T>(fn: (record: (tokens: number) => void) => Promise<T>): Promise<T> {
    const result = this.queue.then(async () => {
      for (;;) {
        const now = Date.now()
        this.entries = this.entries.filter(e => now - e.at < 60_000)
        const used = this.entries.reduce((s, e) => s + e.tokens, 0)
        if (used + this.average <= this.tpm || !this.entries.length) break
        await new Promise(r => setTimeout(r, this.entries[0]!.at + 60_000 - now + 100))
      }
      const entry = { at: Date.now(), tokens: this.average }
      this.entries.push(entry)
      return fn((tokens) => {
        entry.tokens = tokens
        this.calls++
        this.average += (tokens - this.average) / this.calls
      })
    })
    this.queue = result.then(() => undefined, () => undefined)
    return result
  }
}

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 ? process.argv[i + 1] : undefined
}

function valueAt(obj: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), obj)
}

function actionText(a: DraftAction): string {
  switch (a.type) {
    case 'create_project': return a.name
    case 'create_contact': return a.name
    case 'create_note':    return `${a.title ?? ''} ${a.content}`
    case 'update_task':    return `${a.taskTitle} ${a.changes.title ?? ''}`
    case 'add_transaction': return a.note ?? ''
    default:               return a.title
  }
}

function matches(a: DraftAction, m: ActionMatcher): boolean {
  if (a.type !== m.type) return false
  if (m.title && !new RegExp(m.title, 'iu').test(actionText(a))) return false
  for (const [path, expected] of Object.entries(m.fields ?? {})) {
    const actual = valueAt(a, path)
    if (expected === '<set>') { if (actual == null) return false; continue }
    if (JSON.stringify(actual) !== JSON.stringify(expected)) return false
  }
  return true
}

function check(expect: Expectation, draft: DraftAction[], reply: string, needsAnswer: boolean): string[] {
  const failures: string[] = []
  const count = (type: string) => draft.filter(a => a.type === type).length
  if (expect.needsAnswer !== undefined && expect.needsAnswer !== needsAnswer) failures.push(`needsAnswer=${needsAnswer}, want ${expect.needsAnswer}`)
  for (const [type, n] of Object.entries(expect.counts ?? {})) if (count(type) !== n) failures.push(`${type}=${count(type)}, want ${n}`)
  for (const [type, n] of Object.entries(expect.minCounts ?? {})) if (count(type) < n!) failures.push(`${type}=${count(type)}, want ≥${n}`)
  for (const [type, n] of Object.entries(expect.maxCounts ?? {})) if (count(type) > n!) failures.push(`${type}=${count(type)}, want ≤${n}`)
  if (expect.total !== undefined && draft.length !== expect.total) failures.push(`total=${draft.length}, want ${expect.total}`)
  if (expect.noOtherTypes) {
    const allowed = new Set([...Object.keys(expect.counts ?? {}), ...Object.keys(expect.minCounts ?? {}), ...Object.keys(expect.maxCounts ?? {})])
    const extra = [...new Set(draft.map(a => a.type).filter(t => !allowed.has(t)))]
    if (extra.length) failures.push(`unexpected types: ${extra.join(', ')}`)
  }
  for (const m of expect.has ?? []) if (!draft.some(a => matches(a, m))) failures.push(`missing ${JSON.stringify(m)}`)
  for (const m of expect.hasNot ?? []) if (draft.some(a => matches(a, m))) failures.push(`forbidden ${JSON.stringify(m)}`)
  if (expect.reply && !new RegExp(expect.reply, 'iu').test(reply)) failures.push(`reply !~ /${expect.reply}/`)
  return failures
}

interface TurnOutcome {
  input:     string
  ok:        boolean
  failures:  string[]
  ms:        number
  dropped:   number
  reply:     string
  draft:     DraftAction[]
  error?:    string
}

interface CaseOutcome { id: string; category: string; ok: boolean; turns: TurnOutcome[]; promptTokens: number; completionTokens: number }

async function runCase(c: EvalCase, model: string, reasoningEffort: ReasoningEffort, budget: TokenBudget): Promise<CaseOutcome> {
  const ctx: AssistantContext = { ...(c.locale === 'en' ? BASE_CONTEXT_EN : BASE_CONTEXT), ...c.context }
  const usage = { promptTokens: 0, completionTokens: 0 }
  // Latency counts model calls only, not time spent waiting for the token budget.
  let modelMs = 0
  const chat: ChatFn = messages => budget.run(async (record) => {
    const t = Date.now()
    try {
      return await createAssistantChat(model, {
        reasoningEffort,
        onUsage: (u) => {
          usage.promptTokens += u.promptTokens
          usage.completionTokens += u.completionTokens
          record(u.promptTokens + u.completionTokens)
        },
      })(messages)
    }
    finally {
      modelMs += Date.now() - t
    }
  })
  let draft: DraftAction[] = []
  const history: HistoryMessage[] = []
  const saved: SavedEntry[] = []
  const turns: TurnOutcome[] = []

  for (const turn of c.turns) {
    const started = modelMs
    try {
      const res = await runAssistantTurn(
        { input: turn.input, history: history.slice(-12), draft, saved, clock: c.clock ?? DEFAULT_CLOCK, locale: c.locale },
        ctx,
        chat,
      )
      const failures = check(turn.expect, res.draft, res.reply, res.needsAnswer)
      turns.push({ input: turn.input, ok: failures.length === 0, failures, ms: modelMs - started, dropped: res.dropped, reply: res.reply, draft: res.draft })
      draft = res.draft
      history.push({ role: 'user', content: turn.input }, { role: 'assistant', content: res.reply })
      // The user applies the draft: what it creates is saved, and the draft is empty.
      if (turn.apply) {
        for (const action of draft) {
          if (action.type !== 'update_task') saved.push({ id: `saved-${saved.length + 1}`, card: action })
        }
        draft = []
      }
    }
    catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      turns.push({ input: turn.input, ok: false, failures: [`error: ${message}`], ms: modelMs - started, dropped: 0, reply: '', draft: [], error: message })
      break // later turns depend on this one
    }
  }
  const ok = turns.length === c.turns.length && turns.every(t => t.ok)
  return { id: c.id, category: c.category, ok, turns, ...usage }
}

/** First k single-turn and first k multi-turn cases of every category. */
function perCategory(cases: EvalCase[], k: number): EvalCase[] {
  const taken = new Map<string, number>()
  return cases.filter((c) => {
    const key = `${c.category}/${c.turns.length > 1 ? 'multi' : 'single'}`
    const n = taken.get(key) ?? 0
    taken.set(key, n + 1)
    return n < k
  })
}

function percentile(values: number[], p: number): number {
  if (!values.length) return 0
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)]!
}

async function main() {
  const configs = (arg('models') ?? `${ASSISTANT_MODEL}@${ASSISTANT_REASONING}`).split(',').map(s => s.trim()).filter(Boolean)
  const only = arg('only')?.split(',')
  const repeat = Number(arg('repeat') ?? 1)
  const tpm = Number(arg('tpm') ?? 4000)
  const k = arg('per-category')
  const filtered = CASES.filter(c => !only || only.includes(c.category) || only.includes(c.id))
  const cases = k ? perCategory(filtered, Number(k)) : filtered
  const report: Record<string, unknown> = {}
  const budgets = new Map<string, TokenBudget>()
  console.error(`${cases.length} cases (${cases.reduce((s, c) => s + c.turns.length, 0)} turns) × ${configs.length} configs, ≤${tpm} tokens/min per model`)

  await Promise.all(configs.map(async (config) => {
    const [model, effort] = config.split('@') as [string, ReasoningEffort | undefined]
    if (!budgets.has(model)) budgets.set(model, new TokenBudget(tpm))
    const budget = budgets.get(model)!
    const runs: CaseOutcome[] = []
    let finished = 0
    const total = cases.length * repeat
    for (let r = 0; r < repeat; r++) {
      runs.push(...await Promise.all(cases.map(async (c) => {
        const outcome = await runCase(c, model, effort ?? ASSISTANT_REASONING, budget)
        // Throttled runs take tens of minutes; one line per case shows they are alive.
        const why = outcome.turns.filter(t => !t.ok).map(t => `«${t.input.slice(0, 50)}»: ${t.failures.join('; ')} → ${JSON.stringify(t.draft)}`).join(' | ')
        console.error(`[${config}] ${++finished}/${total} ${outcome.ok ? '✓' : '✗'} ${c.id}${why ? ` — ${why}` : ''}`)
        return outcome
      })))
    }

    const turns = runs.flatMap(r => r.turns)
    const byCategory: Record<string, { ok: number; total: number }> = {}
    for (const r of runs) {
      byCategory[r.category] ??= { ok: 0, total: 0 }
      byCategory[r.category]!.total++
      if (r.ok) byCategory[r.category]!.ok++
    }
    const latencies = turns.filter(t => !t.error).map(t => t.ms)
    const summary = {
      model,
      cases:       `${runs.filter(r => r.ok).length}/${runs.length}`,
      turns:       `${turns.filter(t => t.ok).length}/${turns.length}`,
      errors:      turns.filter(t => t.error).length,
      dropped:     turns.reduce((s, t) => s + t.dropped, 0),
      p50ms:       percentile(latencies, 50),
      p95ms:       percentile(latencies, 95),
      promptTokens:     runs.reduce((s, r) => s + r.promptTokens, 0),
      completionTokens: runs.reduce((s, r) => s + r.completionTokens, 0),
      byCategory,
    }
    report[config] = { summary, failures: runs.filter(r => !r.ok) }

    console.error(`\n== ${config}: cases ${summary.cases}, turns ${summary.turns}, errors ${summary.errors}, dropped ${summary.dropped}, p50 ${summary.p50ms}ms, p95 ${summary.p95ms}ms, tokens ${summary.promptTokens}+${summary.completionTokens}`)
    for (const [cat, v] of Object.entries(byCategory)) console.error(`   ${cat.padEnd(14)} ${v.ok}/${v.total}`)
    for (const r of runs.filter(x => !x.ok)) {
      for (const t of r.turns.filter(x => !x.ok)) console.error(`   ✗ ${r.id} «${t.input.slice(0, 70)}»: ${t.failures.join('; ')}`)
    }
  }))
  console.log(JSON.stringify(report, null, 2))
}

main().catch((err) => { console.error(err); process.exit(1) })
