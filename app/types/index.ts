// ─── Projects ────────────────────────────────────────────────────────────────

export type ProjectStatus = 'active' | 'paused' | 'completed'
export type ProjectType   = 'project' | 'retainer'

export interface Project {
  id: string
  name: string
  description?: string
  color: string
  icon: string
  status: ProjectStatus
  type: ProjectType
  retainerRate?: number
  billingCycle?: 'weekly' | 'monthly'
  client?: string
  createdAt: string
  updatedAt: string
  // Sharing metadata (set by server, absent on own projects)
  isShared?:        boolean
  sharePermission?: 'view' | 'edit' | null
  shareOwnerName?:  string | null
}

export interface ProjectShare {
  id:              string
  permission:      'view' | 'edit'
  status:          'pending' | 'accepted'
  token:           string
  createdAt:       string
  sharedWithName:  string | null   // null for pending invites
}

export interface JoinInvite {
  projectId:    string
  projectName:  string
  projectIcon:  string
  projectColor: string
  permission:   'view' | 'edit'
  ownerName:    string
}

// ─── Tasks ───────────────────────────────────────────────────────────────────

export type TaskStatus   = 'backlog' | 'todo' | 'in_progress' | 'blocked' | 'done' | 'skipped'
export type TaskPriority = 'low' | 'medium' | 'high'

export interface Task {
  id: string
  projectId: string
  title: string
  description?: string
  status: TaskStatus
  priority: TaskPriority
  dueDate?: string
  dueTime?: string
  labels: string[]
  notifyTimes?: number[]    // minutes before due time to send push, e.g. [30, 60]
  recurrence?: 'daily' | 'weekly' | 'monthly' | 'yearly' | null
  createdAt: string
  updatedAt: string
  // Shared-project context (populated by server when task is in a shared project)
  createdByMe?:       boolean
  createdByUsername?: string  // display name of the creator (if not you)
}

// ─── Routines ────────────────────────────────────────────────────────────────

export type RepeatDay = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun'

export interface Routine {
  id: string
  title: string
  category: string
  repeatDays: RepeatDay[]
  preferredTime?: string
  notifyAt?: string        // HH:MM — legacy single time (still read, but UI uses notifyTimes)
  notifyTimes?: string[]   // array of HH:MM times to send push, e.g. ["09:00","09:30"]
  priority: TaskPriority
  active: boolean
  createdAt: string
  updatedAt: string
}

export interface RoutineCompletion {
  routineId: string
  date: string
}

export interface RoutineStreak {
  routineId: string
  current: number
  longest: number
  lastDate?: string
}

// ─── Contacts (CRM) ──────────────────────────────────────────────────────────

export type ContactRelationship = 'friend' | 'family' | 'colleague' | 'client' | 'mentor' | 'other'

export interface ContactNote {
  id: string
  content: string
  createdAt: string
}

export interface Contact {
  id: string
  name: string
  relationship: ContactRelationship
  company?: string
  role?: string
  email?: string
  phone?: string
  birthday?: string
  lastContactDate?: string
  notes: ContactNote[]
  tags: string[]
  color: string
  createdAt: string
  updatedAt: string
}

// ─── Library ─────────────────────────────────────────────────────────────────

export type LibraryItemType = 'note' | 'journal' | 'highlight' | 'quote'

export interface LibraryItem {
  id: string
  type: LibraryItemType
  title?: string
  content: string
  source?: string
  tags: string[]
  favorite: boolean
  createdAt: string
  updatedAt: string
}

// ─── Finance ─────────────────────────────────────────────────────────────────

export type AccountKind     = 'cash' | 'card' | 'savings'
export type CategoryKind    = 'expense' | 'income'
export type TransactionKind = 'expense' | 'income' | 'transfer'

export interface FinanceAccount {
  id: string
  /** Set on the seeded account → UI renders `finance.account_labels.<slug>`. */
  slug?: string | null
  name: string
  kind: AccountKind
  /** Minor units (kopecks/cents) held before the first tracked transaction. */
  openingBalanceMinor: number
  archived: boolean
  createdAt: string
  updatedAt: string
}

export interface FinanceCategory {
  id: string
  /** Set on seeded categories → UI renders `finance.cat.<slug>`; null → render `name`. */
  slug?: string | null
  name: string
  icon: string
  color: string
  kind: CategoryKind
  /** Monthly budget in minor units; null = untracked. */
  monthlyLimitMinor?: number | null
  sortOrder: number
  createdAt: string
  updatedAt: string
}

export interface Transaction {
  id: string
  kind: TransactionKind
  /** Minor units, always positive — direction comes from `kind`. */
  amountMinor: number
  accountId?: string | null
  toAccountId?: string | null
  categoryId?: string | null
  projectId?: string | null
  /** YYYY-MM-DD */
  date: string
  note?: string | null
  createdAt: string
  updatedAt: string
}

/** Per-category month rollup used by the analytics tab and the Today ring. */
export interface CategorySpend {
  category: FinanceCategory
  spentMinor: number
  /** Share of the month's total for this kind, 0–1. */
  share: number
  /** spent / monthlyLimitMinor, or null when the category has no budget. */
  limitRatio: number | null
}

export interface MonthSummary {
  /** YYYY-MM */
  month: string
  incomeMinor: number
  expenseMinor: number
  /** income − expense; negative means the month burned savings. */
  netMinor: number
  /** Sum of monthlyLimitMinor across expense categories that have one. */
  budgetMinor: number
  /** Spend inside budgeted categories only — comparable against budgetMinor. */
  budgetedSpentMinor: number
}

// ─── AI Draft ────────────────────────────────────────────────────────────────

export interface AIDraftProject {
  name: string
  description?: string
  color?: string
  type?: ProjectType
  status: ProjectStatus
}

export interface AIDraftTask {
  projectName: string
  title: string
  description?: string
  status: TaskStatus
  priority: TaskPriority
  dueDate?: string
  dueTime?: string
  labels: string[]
  notifyMins?: number[]    // "remind me 30 mins before" → [30]
}

export interface AIDraftRoutine {
  title: string
  category: string
  repeatDays: RepeatDay[]
  preferredTime?: string
  priority: TaskPriority
  notifyTimes?: string[]   // "напомни в 9 утра" → ["09:00"]
}

export interface AIDraftPerson {
  name: string
  relationship?: ContactRelationship
  company?: string
  notes?: string
}

export interface AIDraftNote {
  type: 'note' | 'journal' | 'quote'
  content: string
  title?: string
  source?: string
}

export interface AIDraftExpense {
  kind: 'expense' | 'income'
  /** Major units as spoken ("450", "12.50") — converted to minor on save. */
  amount: number
  /** Matched against existing category names; unknown → category left unset. */
  categoryName: string
  /** YYYY-MM-DD; omitted means today. */
  date?: string
  note?: string
}

export interface AIDraft {
  projects: AIDraftProject[]
  tasks:    AIDraftTask[]
  routines: AIDraftRoutine[]
  people:   AIDraftPerson[]
  notes:    AIDraftNote[]
  expenses: AIDraftExpense[]
}

// ─── Chat ────────────────────────────────────────────────────────────────────

export type ChatRole = 'user' | 'assistant'

export interface ChatMessage {
  id: string
  role: ChatRole
  content: string
  createdAt: string
}

// ─── Passkeys ────────────────────────────────────────────────────────────────

export interface Passkey {
  id:          string
  name:        string
  backedUp:    boolean
  createdAt:   string
  lastUsedAt?: string
}

// ─── Constants ───────────────────────────────────────────────────────────────

export const PROJECT_COLORS = [
  '#5B5BD6', '#7C3AED', '#DB2777', '#DC2626', '#EA580C',
  '#D97706', '#16A34A', '#0891B2', '#0284C7', '#64748B',
]

export const PROJECT_ICONS = [
  '💼', '🚀', '🎯', '📱', '🌐', '🛒', '📊', '✍️',
  '🎨', '🔧', '📚', '🏠', '💡', '🎵', '🌿',
]

export const TASK_STATUS_LABELS: Record<TaskStatus, string> = {
  backlog:     'Backlog',
  todo:        'To Do',
  in_progress: 'In Progress',
  blocked:     'Blocked',
  done:        'Done',
  skipped:     'Skipped',
}

export const TASK_STATUS_COLORS: Record<TaskStatus, string> = {
  backlog:     '#94a3b8',
  todo:        '#3b82f6',
  in_progress: '#f59e0b',
  blocked:     '#ef4444',
  done:        '#22c55e',
  skipped:     '#94a3b8',
}

export const PRIORITY_COLORS: Record<TaskPriority, string> = {
  low:    '#94a3b8',
  medium: '#f59e0b',
  high:   '#ef4444',
}

export const CONTACT_COLORS = [
  '#5B5BD6', '#7C3AED', '#DB2777', '#0891B2', '#16A34A',
  '#EA580C', '#D97706', '#0284C7', '#DC2626', '#64748B',
]

export const ALL_DAYS: RepeatDay[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']

export const DAY_LABELS: Record<RepeatDay, string> = {
  mon: 'M', tue: 'T', wed: 'W', thu: 'T', fri: 'F', sat: 'S', sun: 'S',
}
