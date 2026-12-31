import { deleteExpiredBackups, runDailyBackups } from '../utils/backupService'

let running = false

async function tick() {
  // A slow storage round must not overlap the next one.
  if (running) return
  running = true
  try {
    await deleteExpiredBackups()
    await runDailyBackups()
  }
  catch (err) {
    console.error('[backups] scheduler run failed', err)
  }
  finally {
    running = false
  }
}

export default defineNitroPlugin(() => {
  if (process.env.NODE_ENV !== 'production') return
  tick()
  setInterval(tick, 60 * 60 * 1000)
})
