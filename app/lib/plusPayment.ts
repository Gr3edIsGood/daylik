/**
 * Marker for a checkout the user was just sent to pay. The payment provider's
 * return URL is not part of the API contract, so the UI does not trust it:
 * after the redirect it opens the Daylik+ section and polls the status API
 * while this marker is fresh, whatever the address says.
 */
const KEY = 'daylik:plus-payment'
/** Long enough to cover a slow return from the payment page, short enough not to linger. */
const FRESH_MS = 15 * 60_000

interface PendingPayment { id: string; at: number }

export function markPlusPayment(paymentId: string) {
  if (import.meta.server) return
  localStorage.setItem(KEY, JSON.stringify({ id: paymentId, at: Date.now() } satisfies PendingPayment))
}

/** The marker, if it exists and is still fresh. */
export function pendingPlusPayment(): { id: string } | null {
  if (import.meta.server) return null
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? 'null') as PendingPayment | null
    if (value?.id && Date.now() - value.at <= FRESH_MS) return { id: value.id }
  }
  catch { /* corrupt entry — nothing pending */ }
  return null
}

export function clearPlusPayment() {
  if (import.meta.server) return
  localStorage.removeItem(KEY)
}
