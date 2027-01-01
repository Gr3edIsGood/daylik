import { askWorker } from '~/composables/usePwa'
import { isAsrModelSaved } from '~/lib/speechRecognizer'

const DONE_KEY = 'daylik:http-cache-cleared'

/**
 * Earlier releases downloaded the speech model through the browser's HTTP cache,
 * which kept a second copy (~36 MB) next to the one in Cache Storage. Scripts
 * can't delete it; the server can ask the browser to, once per installation.
 */
export async function dropSecondModelCopy() {
  if (localStorage.getItem(DONE_KEY)) return
  if (!(await caches.keys()).some(name => name.startsWith('daylik-asr-'))) return
  // While the saved model is incomplete, that copy spares the user a download.
  if (!await isAsrModelSaved()) return
  // A window still open on an earlier release may have its files only in the HTTP cache.
  // This one doesn't need it: the worker that answers has stored all of its files.
  const controller = navigator.serviceWorker.controller
  if (!controller || await askWorker(controller, 'COUNT_WINDOWS') !== 1) return
  await $fetch('/api/http-cache', { method: 'DELETE' })
  localStorage.setItem(DONE_KEY, '1')
}
