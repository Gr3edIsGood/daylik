/**
 * Voice/text assistant contract shared by the client (VoiceCapture) and the
 * server (/api/assistant/turn).
 *
 * The conversation lives on the client: every turn sends the short history and
 * the current draft, the server answers with a reply and the full replacement
 * draft. Nothing is written until the user applies the draft. The server never
 * trusts IDs from the client or the model — every reference is re-checked
 * against the caller's own data (see sanitizeDraft in server/utils).
 */
import { z } from 'zod'

export const ASSISTANT_LIMITS = {
  maxInputChars:   4000,
  maxHistory:      12,
  maxActions:      40,
  /** Objects one conversation may remember as applied. */
  maxSaved:        40,
  maxRecordingSec: 180,
} as const

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'YYYY-MM-DD')
const hhmm    = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'HH:MM')
const text    = (max: number) => z.string().trim().min(1).max(max)

export const TaskPrioritySchema  = z.enum(['low', 'medium', 'high'])
export const TaskStatusSchema    = z.enum(['backlog', 'todo', 'in_progress', 'blocked', 'done', 'skipped'])
export const RepeatDaySchema     = z.enum(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'])
export const PreferredTimeSchema = z.enum(['morning', 'afternoon', 'evening', 'night'])
export const RelationshipSchema  = z.enum(['friend', 'family', 'colleague', 'client', 'mentor', 'other'])
export const NoteKindSchema      = z.enum(['note', 'journal', 'quote'])
export const LocaleSchema        = z.enum(['ru', 'en'])

// ── Draft actions ─────────────────────────────────────────────────────────────
// `id` is a draft-local key: it lets the UI keep selection/edits stable across
// turns and lets a create_task point at a create_project in the same draft.

/** `projectId`: an existing project id, the id of a create_project action, or null (Inbox). */
export const CreateProjectSchema = z.object({
  id:          z.string().min(1).max(64),
  type:        z.literal('create_project'),
  name:        text(120),
  description: z.string().max(500).nullable(),
})

export const CreateTaskSchema = z.object({
  id:          z.string().min(1).max(64),
  type:        z.literal('create_task'),
  title:       text(300),
  projectId:   z.string().max(128).nullable(),
  dueDate:     isoDate.nullable(),
  dueTime:     hhmm.nullable(),
  priority:    TaskPrioritySchema,
  notifyMins:  z.array(z.number().int().min(0).max(10080)).max(5),
  description: z.string().max(2000).nullable(),
})

export const TaskChangesSchema = z.object({
  title:     text(300).optional(),
  dueDate:   isoDate.nullable().optional(),
  dueTime:   hhmm.nullable().optional(),
  priority:  TaskPrioritySchema.optional(),
  status:    TaskStatusSchema.optional(),
  projectId: z.string().max(128).nullable().optional(),
})

export const UpdateTaskSchema = z.object({
  id:        z.string().min(1).max(64),
  type:      z.literal('update_task'),
  taskId:    z.string().min(1).max(128),
  /** Current title of the task being changed; filled by the server for display. */
  taskTitle: z.string().max(300),
  changes:   TaskChangesSchema,
})

export const CreateRoutineSchema = z.object({
  id:            z.string().min(1).max(64),
  type:          z.literal('create_routine'),
  title:         text(200),
  repeatDays:    z.array(RepeatDaySchema).min(1).max(7),
  preferredTime: PreferredTimeSchema.nullable(),
  notifyTimes:   z.array(hhmm).max(5),
})

export const CreateContactSchema = z.object({
  id:           z.string().min(1).max(64),
  type:         z.literal('create_contact'),
  name:         text(120),
  relationship: RelationshipSchema,
  company:      z.string().max(120).nullable(),
})

export const CreateNoteSchema = z.object({
  id:      z.string().min(1).max(64),
  type:    z.literal('create_note'),
  kind:    NoteKindSchema,
  title:   z.string().max(200).nullable(),
  content: text(5000),
})

/** Money is integer minor units (kopecks/cents), always positive; `kind` gives direction. */
export const AddTransactionSchema = z.object({
  id:          z.string().min(1).max(64),
  type:        z.literal('add_transaction'),
  kind:        z.enum(['expense', 'income']),
  amountMinor: z.number().int().positive().max(100_000_000_000),
  categoryId:  z.string().max(128).nullable(),
  /** null when the user has several accounts and none was named — the UI asks. */
  accountId:   z.string().max(128).nullable(),
  date:        isoDate,
  note:        z.string().max(500).nullable(),
})

export const DraftActionSchema = z.discriminatedUnion('type', [
  CreateProjectSchema,
  CreateTaskSchema,
  UpdateTaskSchema,
  CreateRoutineSchema,
  CreateContactSchema,
  CreateNoteSchema,
  AddTransactionSchema,
])

export type DraftAction     = z.infer<typeof DraftActionSchema>
export type DraftActionType = DraftAction['type']
export type TaskChanges     = z.infer<typeof TaskChangesSchema>

// ── Applied actions ──────────────────────────────────────────────────────────

/** A card that creates an object: every action but update_task. */
export const CreateActionSchema = z.discriminatedUnion('type', [
  CreateProjectSchema,
  CreateTaskSchema,
  CreateRoutineSchema,
  CreateContactSchema,
  CreateNoteSchema,
  AddTransactionSchema,
])

export type CreateAction = z.infer<typeof CreateActionSchema>

/**
 * An object the user applied in this conversation, with the card that created it.
 * The next turn is told about it, so that a request already carried out is not
 * proposed — and, if the model proposes it anyway, not applied a second time.
 */
export const SavedEntrySchema = z.object({
  /** Id of the saved object. */
  id:   z.string().min(1).max(128),
  card: CreateActionSchema,
  /** The user deleted the object, or it is waiting out its undo window. */
  deleted: z.boolean().optional(),
})

export type SavedEntry = z.infer<typeof SavedEntrySchema>

// ── Turn ──────────────────────────────────────────────────────────────────────

export const HistoryMessageSchema = z.object({
  role:    z.enum(['user', 'assistant']),
  content: z.string().max(ASSISTANT_LIMITS.maxInputChars),
})

export const TurnRequestSchema = z.object({
  input:   text(ASSISTANT_LIMITS.maxInputChars),
  history: z.array(HistoryMessageSchema).max(ASSISTANT_LIMITS.maxHistory),
  draft:   z.array(DraftActionSchema).max(ASSISTANT_LIMITS.maxActions),
  /** What the user already applied in this conversation; absent in requests from older builds. */
  saved:   z.array(SavedEntrySchema).max(ASSISTANT_LIMITS.maxSaved).optional(),
  /** The user's wall clock: relative dates ("в пятницу") resolve against it, not the server's. */
  clock: z.object({
    date:     isoDate,
    time:     hhmm,
    timezone: z.string().min(1).max(64),
  }),
  locale: LocaleSchema,
})

export type HistoryMessage = z.infer<typeof HistoryMessageSchema>
export type TurnRequest    = z.infer<typeof TurnRequestSchema>

export interface TurnResponse {
  /** Short answer shown (and optionally spoken) to the user. */
  reply:       string
  /** True when the reply is a question the user should answer before applying. */
  needsAnswer: boolean
  /** Full replacement draft. */
  draft:       DraftAction[]
}
