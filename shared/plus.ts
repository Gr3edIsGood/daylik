const DAY_MS = 24 * 60 * 60 * 1000

export const PLUS_LIMITS = {
  assistantTurns: 20,
  assistantWindowMs: DAY_MS,
  trialMs: 14 * DAY_MS,
  backupRetentionMs: 30 * DAY_MS,
  renewalGraceMs: 2 * DAY_MS,
  monthlyPrices: { RUB: 299, USD: 5 },
} as const

export const PLUS_API = {
  status: { method: 'GET', path: '/api/plus/status' },
  public: { method: 'GET', path: '/api/plus/public' },
  checkout: { method: 'POST', path: '/api/billing/checkout' },
  cancel: { method: 'POST', path: '/api/billing/cancel' },
  listBackups: { method: 'GET', path: '/api/backups' },
  createBackup: { method: 'POST', path: '/api/backups' },
  backupSummary: { method: 'GET', path: '/api/backups/:id/summary' },
  restoreBackup: { method: 'POST', path: '/api/backups/:id/restore' },
  export: { method: 'GET', path: '/api/export' },
} as const

// Stored timestamps are epoch milliseconds; API timestamps are UTC ISO 8601 strings.
export type PlusState = 'trial_available' | 'trial' | 'active' | 'cancelled' | 'expired'
/** subscriptions.status. `revoked` = full refund or chargeback. */
export type SubscriptionStatus = 'active' | 'cancelled' | 'expired' | 'revoked'
/** payments.status */
export type PaymentStatus = 'pending' | 'succeeded' | 'failed' | 'expired' | 'refunded' | 'chargeback'
/** payments.kind: `checkout` is created by Daylik; `recurring` and `external` arrive by webhook. */
export type PaymentKind = 'checkout' | 'recurring' | 'external'
/** backups.status */
export type BackupStatus = 'pending' | 'ready' | 'failed'

export interface PlusStatusResponse {
  enabled: boolean
  state: PlusState
  /** Last moment of access, including the renewal grace of an active subscription. */
  accessEndsAt: string | null
  /** End of the paid subscription period, null without a subscription in effect. */
  periodEndsAt: string | null
  /** Null while Plus is disabled. */
  remaining: number | null
  /** Next occupied slot to become available, or null when no slots are occupied. */
  resetAt: string | null
  billingAvailable: boolean
  backupsAvailable: boolean
}

/** Unset settings are null; nothing is substituted. */
export interface PlusPublicResponse {
  enabled: boolean
  seller: { name: string | null; inn: string | null }
  supportContact: string | null
}

// Error bodies use H3's message and optional data fields.
export type PlusAssistantError =
  | { statusCode: 402; message: 'plus_required' }
  | { statusCode: 429; message: 'plus_limit'; data: { resetAt: string } }
  | { statusCode: 429; message: 'assistant_busy' }
  | { statusCode: 502; message: 'assistant_unavailable' }

export type BillingCurrency = keyof typeof PLUS_LIMITS.monthlyPrices
export interface BillingCheckoutRequest { email: string; currency: BillingCurrency }
export interface BillingCheckoutResponse { paymentId: string; paymentUrl: string }
/** Cancel takes no request body. */
export interface BillingCancelResponse { accessEndsAt: string }
export type BillingError =
  | { statusCode: 400; message: 'billing_invalid_request' }
  | { statusCode: 404; message: 'billing_subscription_not_found' }
  | { statusCode: 409; message: 'billing_subscription_active' | 'billing_checkout_pending' }
  | { statusCode: 503; message: 'billing_unavailable' }
  | { statusCode: 502; message: 'billing_provider_error' }

export interface BackupInfo {
  id: string
  createdAt: string
  expiresAt: string
  isSafety: boolean
  sizeBytes: number
}
export interface BackupListResponse { backups: BackupInfo[] }
/** Create takes no request body. */
export interface BackupCreateResponse { backup: BackupInfo }
export interface BackupIdParams { id: string }
export interface BackupSummaryResponse { backup: BackupInfo; counts: AccountDataCounts }
export interface BackupRestoreRequest { confirm: true }
export interface BackupRestoreResponse { safetyBackup: BackupInfo }
export type BackupError =
  | { statusCode: 400; message: 'backup_confirmation_required' }
  | { statusCode: 402; message: 'plus_required' }
  | { statusCode: 404; message: 'backup_not_found' }
  | { statusCode: 409; message: 'backup_restore_conflict' }
  | { statusCode: 503; message: 'backups_unavailable' }
  | { statusCode: 502; message: 'backup_storage_error' }

export type AccountDataCollection =
  | 'projects' | 'tasks' | 'routines' | 'routineCompletions' | 'routineStreaks'
  | 'contacts' | 'contactNotes' | 'libraryItems'
  | 'financeAccounts' | 'financeCategories' | 'transactions'
export type AccountDataCounts = Record<AccountDataCollection, number>
/** Downloadable JSON; export is available independently of Plus. */
export interface AccountExportResponse {
  version: 1
  exportedAt: string
  data: Record<AccountDataCollection, Record<string, string | number | boolean | null>[]>
}
