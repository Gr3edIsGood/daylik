/**
 * Publishes the source of the Daylik speech recognizer (app/lib/recognizer/,
 * GPL-3.0-or-later) as public/oss/daylik-recognizer-src.tar.gz. Runs on every
 * build, so the archive always matches the worker that build ships.
 */
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tarGz } from './tar.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const source = join(root, 'app/lib/recognizer')
const manifest = JSON.parse(await readFile(join(source, 'manifest.json'), 'utf8'))

const names = (await readdir(source)).sort()
const entries = await Promise.all(names.map(async name => ({ path: `daylik-recognizer/${name}`, data: await readFile(join(source, name)) })))
// The license text travels with the program (GPLv3 §4); fetch-asr.mjs downloads it.
entries.push({ path: 'daylik-recognizer/COPYING', data: await readFile(join(root, 'public/asr', manifest.version, manifest.files.license.name)) })

await mkdir(join(root, 'public/oss'), { recursive: true })
await writeFile(join(root, 'public/oss/daylik-recognizer-src.tar.gz'), tarGz(entries))
console.log(`[oss] daylik-recognizer-src.tar.gz (${entries.length} files)`)
