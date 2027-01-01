/**
 * usePwa — app updates and offline awareness.
 *
 * A new version is only offered. The service worker (public/sw.js) downloads it
 * and waits; update() is the one place that activates it and reloads the
 * window, and only the window where the user pressed the button.
 */
import { useOnline } from '@vueuse/core'
import { asrModelState, asrReplacing } from '~/lib/speechRecognizer'

const ACTIVATION_TIMEOUT_MS = 10_000
const REPLY_TIMEOUT_MS = 5_000

// Module-level — safe in SPA (no server-side request sharing)
const _needRefresh = ref(false)
const _status = ref<'idle' | 'blocked' | 'updating' | 'failed'>('idle')
const _recordings = ref(0)
let _registration: ServiceWorkerRegistration | null = null
let _offered: string | null = null
let _dismissed: string | null = null

/** A reload now would lose a recording or the model. */
const _busy = computed(() => _recordings.value > 0 || asrModelState.value === 'downloading' || asrReplacing.value)

/** Keeps the update from reloading the window until `work` settles. */
export async function duringRecording<T>(work: Promise<T>): Promise<T> {
  _recordings.value++
  try {
    return await work
  }
  finally {
    _recordings.value--
  }
}

/** Offers `build` unless the user has already put it off. */
export function offerUpdate(build: string) {
  if (build === _dismissed) return
  _offered = build
  _needRefresh.value = true
}

/** Offers the newest installed version when this window runs another one. */
export async function checkInstalledUpdate(reg: ServiceWorkerRegistration, currentBuild: string) {
  _registration = reg
  // No waiting worker but another build in control: the update was accepted in another window.
  const newest = reg.waiting ?? navigator.serviceWorker.controller
  const build = newest && await askWorker<string>(newest, 'GET_BUILD')
  if (build && build !== currentBuild) offerUpdate(build)
}

/** Null from workers that don't know the question, such as those from before the update offer. */
export function askWorker<T>(worker: ServiceWorker, type: 'GET_BUILD' | 'COUNT_WINDOWS'): Promise<T | null> {
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel()
    const settle = (answer: T | null) => {
      clearTimeout(timer)
      port1.close()
      resolve(answer)
    }
    const timer = setTimeout(settle, REPLY_TIMEOUT_MS, null)
    port1.onmessage = event => settle(event.data ?? null)
    worker.postMessage({ type }, [port2])
  })
}

/** False when the worker was replaced by a newer one or can't take over yet. */
function activate(worker: ServiceWorker): Promise<boolean> {
  return new Promise((resolve) => {
    const settle = (done: boolean) => {
      clearTimeout(timer)
      worker.removeEventListener('statechange', onChange)
      resolve(done)
    }
    const onChange = () => {
      if (worker.state === 'activated') settle(true)
      else if (worker.state === 'redundant') settle(false)
    }
    const timer = setTimeout(settle, ACTIVATION_TIMEOUT_MS, false)
    worker.addEventListener('statechange', onChange)
    worker.postMessage({ type: 'SKIP_WAITING' })
  })
}

export function usePwa() {
  const isOnline = useOnline()

  async function update() {
    if (_status.value === 'updating') return
    if (_busy.value) {
      _status.value = 'blocked'
      return
    }
    _status.value = 'updating'
    const waiting = _registration?.waiting
    if (waiting && !await activate(waiting)) {
      _status.value = 'failed'
      return
    }
    // The user may have started recording while the worker was taking over.
    if (_busy.value) {
      _status.value = 'blocked'
      return
    }
    window.location.reload()
  }

  function dismissUpdate() {
    _dismissed = _offered
    _needRefresh.value = false
  }

  return {
    isOnline,
    needRefresh: readonly(_needRefresh),
    /** The button was pressed during a recording or download that is still going on. */
    updateBlocked: computed(() => _status.value === 'blocked' && _busy.value),
    updating:      computed(() => _status.value === 'updating'),
    updateFailed:  computed(() => _status.value === 'failed'),
    update,
    dismissUpdate,
  }
}
