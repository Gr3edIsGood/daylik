import { sqliteTable, text, integer, real, uniqueIndex } from 'drizzle-orm/sqlite-core'

// ─── Users ────────────────────────────────────────────────────────────────────

export const users = sqliteTable('users', {
  id:           text('id').primaryKey(),
  username:     text('username').notNull().unique(),
  displayName:  text('display_name'),
  passwordHash: text('password_hash').notNull(),
  signupSource: text('signup_source'),   // channel that brought the user; null for accounts older than the column
  createdAt:    text('created_at').notNull(),
})

// ─── Projects ─────────────────────────────────────────────────────────────────

export const projects = sqliteTable('projects', {
  id:           text('id').primaryKey(),
  userId:       text('user_id').notNull(),
  name:         text('name').notNull(),
  description:  text('description'),
  color:        text('color').notNull().default('#64748B'),
  icon:         text('icon').notNull().default('📂'),
  status:       text('status').notNull().default('active'),
  type:         text('type').notNull().default('project'),
  retainerRate: real('retainer_rate'),
  billingCycle: text('billing_cycle'),
  client:       text('client'),
  createdAt:    text('created_at').notNull(),
  updatedAt:    text('updated_at').notNull(),
})

// ─── Tasks ────────────────────────────────────────────────────────────────────

export const tasks = sqliteTable('tasks', {
  id:          text('id').primaryKey(),
  userId:      text('user_id').notNull(),
  projectId:   text('project_id').notNull().default('inbox'),
  title:       text('title').notNull(),
  description: text('description'),
  status:      text('status').notNull().default('todo'),
  priority:    text('priority').notNull().default('medium'),
  dueDate:     text('due_date'),
  dueTime:     text('due_time'),
  labels:      text('labels').notNull().default('[]'),
  notifyTimes: text('notify_times'),  // JSON number[] — minutes before due time, e.g. [30, 60]
  recurrence:  text('recurrence'),    // 'daily' | 'weekly' | 'monthly' | 'yearly' | null
  idempotencyKey: text('idempotency_key'), // client key of a create; a retry with it returns the same task
  writeSeq:    integer('write_seq'),       // latest client write number; an older write never overwrites it
  createdAt:   text('created_at').notNull(),
  updatedAt:   text('updated_at').notNull(),
}, t => [
  // NULL keys (plain adds) never collide.
  uniqueIndex('tasks_user_idempotency_key').on(t.userId, t.idempotencyKey),
])

// ─── Routines ─────────────────────────────────────────────────────────────────

export const routines = sqliteTable('routines', {
  id:            text('id').primaryKey(),
  userId:        text('user_id').notNull(),
  title:         text('title').notNull(),
  category:      text('category').notNull().default('General'),
  repeatDays:    text('repeat_days').notNull().default('[]'),
  preferredTime: text('preferred_time'),
  notifyAt:      text('notify_at'),          // HH:MM — legacy single time (superseded by notifyTimes)
  notifyTimes:   text('notify_times'),       // JSON string[] — array of HH:MM times, e.g. ["09:00","09:30"]
  priority:      text('priority').notNull().default('medium'),
  active:        integer('active', { mode: 'boolean' }).notNull().default(true),
  createdAt:     text('created_at').notNull(),
  updatedAt:     text('updated_at').notNull(),
})

export const routineCompletions = sqliteTable('routine_completions', {
  id:        text('id').primaryKey(),
  userId:    text('user_id').notNull(),
  routineId: text('routine_id').notNull(),
  date:      text('date').notNull(),
})

export const routineStreaks = sqliteTable('routine_streaks', {
  id:        text('id').primaryKey(),
  userId:    text('user_id').notNull(),
  routineId: text('routine_id').notNull(),
  current:   integer('current').notNull().default(0),
  longest:   integer('longest').notNull().default(0),
  lastDate:  text('last_date'),
})

// ─── Contacts ─────────────────────────────────────────────────────────────────

export const contacts = sqliteTable('contacts', {
  id:              text('id').primaryKey(),
  userId:          text('user_id').notNull(),
  name:            text('name').notNull(),
  relationship:    text('relationship').notNull().default('friend'),
  company:         text('company'),
  role:            text('role'),
  email:           text('email'),
  phone:           text('phone'),
  birthday:        text('birthday'),
  lastContactDate: text('last_contact_date'),
  tags:            text('tags').notNull().default('[]'),
  color:           text('color').notNull().default('#64748B'),
  createdAt:       text('created_at').notNull(),
  updatedAt:       text('updated_at').notNull(),
})

export const contactNotes = sqliteTable('contact_notes', {
  id:        text('id').primaryKey(),
  userId:    text('user_id').notNull(),
  contactId: text('contact_id').notNull(),
  content:   text('content').notNull(),
  createdAt: text('created_at').notNull(),
})

// ─── Push subscriptions ───────────────────────────────────────────────────────

export const pushSubscriptions = sqliteTable('push_subscriptions', {
  id:        text('id').primaryKey(),
  userId:    text('user_id').notNull(),
  endpoint:  text('endpoint').notNull().unique(),
  p256dh:    text('p256dh').notNull(),
  auth:      text('auth').notNull(),
  // How many minutes before task due time to notify (null = no task notifications)
  taskNotifyMinsBefore: integer('task_notify_mins_before'),
  // IANA timezone of the subscribing device (e.g. 'Europe/Moscow');
  // null → scheduler falls back to server time
  tz:        text('tz'),
  createdAt: text('created_at').notNull(),
})

// ─── Project shares ───────────────────────────────────────────────────────────

export const projectShares = sqliteTable('project_shares', {
  id:               text('id').primaryKey(),
  projectId:        text('project_id').notNull(),
  ownerUserId:      text('owner_user_id').notNull(),
  sharedWithUserId: text('shared_with_user_id'),     // null until accepted
  permission:       text('permission').notNull(),     // 'view' | 'edit'
  token:            text('token').notNull().unique(),
  status:           text('status').notNull().default('pending'), // 'pending' | 'accepted'
  createdAt:        text('created_at').notNull(),
})

// ─── Library ──────────────────────────────────────────────────────────────────

export const libraryItems = sqliteTable('library_items', {
  id:        text('id').primaryKey(),
  userId:    text('user_id').notNull(),
  type:      text('type').notNull().default('note'),
  title:     text('title'),
  content:   text('content').notNull(),
  source:    text('source'),
  tags:      text('tags').notNull().default('[]'),
  favorite:  integer('favorite', { mode: 'boolean' }).notNull().default(false),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

// ─── Finance ──────────────────────────────────────────────────────────────────

export const financeAccounts = sqliteTable('finance_accounts', {
  id:                  text('id').primaryKey(),
  userId:              text('user_id').notNull(),
  // Same localization contract as categories: the seeded account carries a
  // slug so the client can label it per-locale; renamed/custom ones have null.
  slug:                text('slug'),
  name:                text('name').notNull(),
  kind:                text('kind').notNull().default('cash'),  // 'cash' | 'card' | 'savings'
  // Balance the account held before the first tracked transaction. Current
  // balance is derived (opening + income − expense ± transfers), never stored,
  // so editing any transaction can't leave a stale cached total behind.
  openingBalanceMinor: integer('opening_balance_minor').notNull().default(0),
  archived:            integer('archived', { mode: 'boolean' }).notNull().default(false),
  createdAt:           text('created_at').notNull(),
  updatedAt:           text('updated_at').notNull(),
})

export const financeCategories = sqliteTable('finance_categories', {
  id:                text('id').primaryKey(),
  userId:            text('user_id').notNull(),
  // Seeded categories carry a stable slug so the client can localize them
  // (`finance.cat.<slug>`); user-created ones have slug = null and render `name`.
  slug:              text('slug'),
  name:              text('name').notNull(),
  icon:              text('icon').notNull().default('💸'),
  color:             text('color').notNull().default('#64748B'),
  kind:              text('kind').notNull().default('expense'),  // 'expense' | 'income'
  monthlyLimitMinor: integer('monthly_limit_minor'),             // null = no budget
  sortOrder:         integer('sort_order').notNull().default(0),
  createdAt:         text('created_at').notNull(),
  updatedAt:         text('updated_at').notNull(),
})

export const transactions = sqliteTable('transactions', {
  id:     text('id').primaryKey(),
  userId: text('user_id').notNull(),
  kind:   text('kind').notNull().default('expense'),  // 'expense' | 'income' | 'transfer'
  // Minor units (kopecks/cents), always positive — `kind` carries the direction.
  // Integer, not real: float cents drift once you sum a month of rows.
  amountMinor: integer('amount_minor').notNull(),
  accountId:   text('account_id'),
  toAccountId: text('to_account_id'),  // transfer destination, else null
  categoryId:  text('category_id'),    // null for transfers
  projectId:   text('project_id'),     // optional link to a project/retainer
  date:        text('date').notNull(), // YYYY-MM-DD
  note:        text('note'),
  createdAt:   text('created_at').notNull(),
  updatedAt:   text('updated_at').notNull(),
})

// ─── Passkeys (WebAuthn) ──────────────────────────────────────────────────────

export const webauthnCredentials = sqliteTable('webauthn_credentials', {
  // Base64URL credential id as issued by the authenticator
  id:         text('id').primaryKey(),
  userId:     text('user_id').notNull(),
  publicKey:  text('public_key').notNull(),   // base64url COSE key
  counter:    integer('counter').notNull().default(0),
  backedUp:   integer('backed_up', { mode: 'boolean' }).notNull().default(false),
  transports: text('transports').notNull().default('[]'),  // JSON string[]
  aaguid:     text('aaguid'),
  name:       text('name').notNull().default('Passkey'),   // user-facing device label
  createdAt:  text('created_at').notNull(),
  lastUsedAt: text('last_used_at'),
})

// Short-lived registration/authentication challenges. Kept in SQLite rather than
// Nitro's in-memory storage so a server restart mid-ceremony fails cleanly and a
// multi-process deployment cannot lose the challenge it is about to verify.
export const webauthnChallenges = sqliteTable('webauthn_challenges', {
  attemptId: text('attempt_id').primaryKey(),
  challenge: text('challenge').notNull(),
  expiresAt: integer('expires_at').notNull(),   // epoch ms
})
