/** In-memory Cache Storage and Web Locks with the browser rules the app relies on. */

const absolute = (key: string | { url: string }) => new URL(typeof key === 'string' ? key : key.url, 'https://app.test').href

export class FakeCaches {
  /** Insertion order is creation order, as in browsers. */
  readonly stores = new Map<string, Map<string, { bytes: ArrayBuffer; status: number }>>()
  quota = Infinity
  /** Like Chrome, a deleted cache takes up its space until the page is gone; deleted entries don't. */
  private ghosts = 0

  constructor(private readonly fetchFile: (request: Request | string) => Promise<Response>) {}

  usage() {
    let sum = this.ghosts
    for (const store of this.stores.values()) for (const { bytes } of store.values()) sum += bytes.byteLength
    return sum
  }

  /** Paths kept in a cache, or null when there is no such cache. */
  paths(name: string) {
    const store = this.stores.get(name)
    return store ? [...store.keys()].map(url => new URL(url).pathname).sort() : null
  }

  async keys() { return [...this.stores.keys()] }
  async has(name: string) { return this.stores.has(name) }
  async delete(name: string) {
    for (const { bytes } of this.stores.get(name)?.values() ?? []) this.ghosts += bytes.byteLength
    return this.stores.delete(name)
  }

  async match(key: string | Request, { cacheName }: { cacheName?: string } = {}) {
    for (const name of cacheName ? [cacheName] : [...this.stores.keys()]) {
      const hit = this.stores.has(name) && await (await this.open(name)).match(key)
      if (hit) return hit
    }
    return undefined
  }

  async open(name: string) {
    const store = this.stores.get(name) ?? new Map<string, { bytes: ArrayBuffer; status: number }>()
    this.stores.set(name, store)
    const put = async (key: string | { url: string }, response: Response) => {
      const bytes = await response.arrayBuffer()
      const replaced = store.get(absolute(key))?.bytes.byteLength ?? 0
      if (this.usage() - replaced + bytes.byteLength > this.quota) throw new DOMException('Quota exceeded', 'QuotaExceededError')
      store.set(absolute(key), { bytes, status: response.status })
    }
    return {
      put,
      keys: async () => [...store.keys()].map(url => ({ url })),
      delete: async (key: string | { url: string }) => store.delete(absolute(key)),
      match: async (key: string | { url: string }) => {
        const hit = store.get(absolute(key))
        return hit && new Response(hit.bytes, { status: hit.status })
      },
      addAll: async (requests: (string | Request)[]) => {
        if (new Set(requests.map(absolute)).size < requests.length) throw new DOMException('duplicate requests', 'InvalidStateError')
        const responses = await Promise.all(requests.map(r => this.fetchFile(r)))
        if (responses.some(r => !r.ok)) throw new TypeError('Request failed')
        for (const [i, response] of responses.entries()) await put(requests[i]!, response)
      },
    }
  }
}

export class FakeLocks {
  private readonly tails = new Map<string, Promise<unknown>>()
  readonly held = new Set<string>()

  async query() { return { held: [...this.held].map(name => ({ name })) } }

  request(name: string, ...rest: unknown[]) {
    const work = rest.at(-1) as () => Promise<unknown>
    const shared = (rest[0] as { mode?: string }).mode === 'shared'
    const run = async () => {
      this.held.add(name)
      try { return await work() }
      finally { this.held.delete(name) }
    }
    if (shared) return run()
    const result = (this.tails.get(name) ?? Promise.resolve()).then(run)
    this.tails.set(name, result.catch(() => {}))
    return result
  }
}
