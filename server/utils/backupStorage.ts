import { createHash, createHmac } from 'node:crypto'
import { isBackupStorageConfigured, plusSettings } from './entitlements'

/**
 * Minimal S3 client (Signature V4) for backup archives. Any S3-compatible
 * service works: with BACKUP_S3_ENDPOINT set, requests go path-style to that
 * endpoint; without it, to AWS S3 in BACKUP_S3_REGION.
 */

export class BackupStorageError extends Error {}

export interface BackupStorage {
  put(key: string, body: Uint8Array<ArrayBuffer>): Promise<void>
  get(key: string): Promise<Uint8Array>
  delete(key: string): Promise<void>
}

const sha256Hex = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex')
const hmac = (key: string | Buffer, data: string) => createHmac('sha256', key).update(data).digest()
// SigV4 wants RFC 3986 encoding, which encodeURIComponent misses for these characters.
const rfc3986 = (value: string) =>
  encodeURIComponent(value).replace(/[!'()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)

export interface SignInput {
  method: string
  url: URL
  /** Headers to sign besides host; must include x-amz-date and x-amz-content-sha256. */
  headers: Record<string, string>
  region: string
  accessKeyId: string
  secretAccessKey: string
}

/** The Authorization header for an S3 request (AWS Signature Version 4). */
export function signS3Request({ method, url, headers, region, accessKeyId, secretAccessKey }: SignInput): string {
  const signed = Object.entries({ ...headers, host: url.host })
    .map(([name, value]) => [name.toLowerCase(), value.trim()] as const)
    .sort(([a], [b]) => (a < b ? -1 : 1))
  const signedHeaders = signed.map(([name]) => name).join(';')
  const query = [...url.searchParams].map(([k, v]) => `${rfc3986(k)}=${rfc3986(v)}`).sort().join('&')
  const amzDate = headers['x-amz-date']!
  const canonicalRequest = [
    method,
    url.pathname,
    query,
    ...signed.map(([name, value]) => `${name}:${value}`),
    '',
    signedHeaders,
    headers['x-amz-content-sha256'],
  ].join('\n')
  const scope = `${amzDate.slice(0, 8)}/${region}/s3/aws4_request`
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256Hex(canonicalRequest)].join('\n')
  let key = hmac(`AWS4${secretAccessKey}`, amzDate.slice(0, 8))
  for (const part of [region, 's3', 'aws4_request']) key = hmac(key, part)
  const signature = hmac(key, stringToSign).toString('hex')
  return `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope},SignedHeaders=${signedHeaders},Signature=${signature}`
}

/** Null when storage is not configured: backups are then off. */
export function backupStorage(): BackupStorage | null {
  if (!isBackupStorageConfigured()) return null
  // isBackupStorageConfigured guarantees everything but the endpoint.
  const { endpoint, region, bucket, accessKeyId, secretAccessKey } = plusSettings().backupStorage as
    { endpoint: string | null; region: string; bucket: string; accessKeyId: string; secretAccessKey: string }

  async function send(method: 'PUT' | 'GET' | 'DELETE', key: string, body?: Uint8Array<ArrayBuffer>): Promise<Response> {
    const path = key.split('/').map(rfc3986).join('/')
    const url = endpoint
      ? new URL(`${endpoint.replace(/\/+$/, '')}/${rfc3986(bucket)}/${path}`)
      : new URL(`https://${bucket}.s3.${region}.amazonaws.com/${path}`)
    const headers = {
      'x-amz-content-sha256': sha256Hex(body ?? ''),
      'x-amz-date': new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, ''),
    }
    const authorization = signS3Request({ method, url, headers, region, accessKeyId, secretAccessKey })

    let response: Response
    try {
      response = await fetch(url, { method, body, headers: { ...headers, authorization }, signal: AbortSignal.timeout(60_000) })
    }
    catch (err) {
      throw new BackupStorageError(`Backup storage ${method} failed`, { cause: err })
    }
    if (!response.ok) {
      await response.body?.cancel()
      throw new BackupStorageError(`Backup storage ${method} returned ${response.status}`)
    }
    return response
  }

  return {
    async put(key, body) {
      await (await send('PUT', key, body)).body?.cancel()
    },
    async get(key) {
      const response = await send('GET', key)
      try {
        return new Uint8Array(await response.arrayBuffer())
      }
      catch (err) {
        throw new BackupStorageError('Backup storage GET failed', { cause: err })
      }
    },
    async delete(key) {
      await (await send('DELETE', key)).body?.cancel()
    },
  }
}
