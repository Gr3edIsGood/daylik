/**
 * Drops expired deletion snapshots every minute, so an undone-able deletion
 * does not linger in the database once the user stops deleting. The project
 * deletion push to former members happens here too: only once the undo window
 * has closed, never when the owner undid it. Server-less deployments only run
 * the plugin in production, like the other schedulers.
 */
import { purgeExpired } from '../utils/deletionUndo'

let running = false

async function tick() {
  if (running) return
  running = true
  try {
    await purgeExpired()
  }
  catch (err) {
    console.error('[undo] purge failed', err)
  }
  finally {
    running = false
  }
}

export default defineNitroPlugin(() => {
  if (process.env.NODE_ENV !== 'production') return
  tick()
  setInterval(tick, 60_000)
})
