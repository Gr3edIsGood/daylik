// Daily comparison of Daylik+ subscriptions with lava.top. Webhook retries stop
// after about three days; this catches renewals, cancellations and expiries
// whose events never arrived.

const DAY_MS = 24 * 60 * 60 * 1000
const FIRST_RUN_DELAY_MS = 5 * 60 * 1000

export default defineNitroPlugin(() => {
  if (process.env.NODE_ENV !== 'production') return
  let running = false
  const run = async () => {
    if (running) return
    running = true
    try {
      const { checked, failed } = await reconcileSubscriptions()
      if (checked) console.info(`[billing] reconciled ${checked} subscriptions, ${failed} failed`)
    }
    catch (err) {
      console.error('[billing] reconciliation failed:', err instanceof Error ? err.message : err)
    }
    finally {
      running = false
    }
  }
  console.log('[billing] Reconciliation scheduler started')
  setTimeout(run, FIRST_RUN_DELAY_MS)
  setInterval(run, DAY_MS)
})
