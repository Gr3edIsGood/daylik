/**
 * Downloads the speech recognizer's third-party files (TinyASR WebAssembly,
 * model weights, license texts) into public/asr/<version>/, plus what GPLv3
 * §6(d) asks for next to them: the Corresponding Source of TinyASR (mirrored
 * here, so its availability doesn't depend on upstream) and directions to it.
 * The ~36 MB of binaries stay out of git; every file is pinned in
 * app/lib/recognizer/manifest.json.
 *
 * Runs before `pnpm dev` / `pnpm build`; files already in place are only verified.
 */
import { createHash } from 'node:crypto'
import { access, mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tarGz } from './tar.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const manifest = JSON.parse(await readFile(join(root, 'app/lib/recognizer/manifest.json'), 'utf8'))
const dir = join(root, 'public/asr', manifest.version)
const repo = manifest.repository.replace('https://github.com/', '')
const raw = `https://raw.githubusercontent.com/${repo}/${manifest.commit}`

async function download(url) {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`)
  return Buffer.from(await res.arrayBuffer())
}

await mkdir(dir, { recursive: true })

await Promise.all(Object.values(manifest.files).map(async (file) => {
  const target = join(dir, file.name)
  const existing = await readFile(target).catch(() => null)
  if (existing && createHash('sha256').update(existing).digest('hex') === file.sha256) return

  const bytes = await download(file.url ?? `${raw}/${file.source}`)
  if (createHash('sha256').update(bytes).digest('hex') !== file.sha256) throw new Error(`${file.name}: SHA-256 mismatch`)
  await writeFile(target, bytes)
  console.log(`[asr] ${file.name} ${(bytes.length / 1e6).toFixed(1)} MB`)
}))

// Source mirror: the files TinyASR's WebAssembly is built from, each checked
// against its git blob hash in the pinned commit's tree.
const mirror = join(dir, manifest.sourceMirror.name)
if (!await access(mirror).then(() => true, () => false)) {
  const res = await fetch(`https://api.github.com/repos/${repo}/git/trees/${manifest.commit}?recursive=1`)
  if (!res.ok) throw new Error(`source tree: HTTP ${res.status}`)
  const { tree, truncated } = await res.json()
  if (truncated) throw new Error('source tree: listing truncated')
  const wanted = tree
    .filter(e => e.type === 'blob' && manifest.sourceMirror.include.some(p => (p.endsWith('/') ? e.path.startsWith(p) : e.path === p)))
    .sort((a, b) => a.path.localeCompare(b.path))
  const prefix = `tinyasr-${manifest.version}/`
  const entries = await Promise.all(wanted.map(async (e) => {
    const data = await download(`${raw}/${e.path}`)
    const blob = createHash('sha1').update(`blob ${data.length}\0`).update(data).digest('hex')
    if (blob !== e.sha) throw new Error(`${e.path}: git hash mismatch`)
    return { path: prefix + e.path, data }
  }))
  await writeFile(mirror, tarGz(entries))
  console.log(`[asr] ${manifest.sourceMirror.name} (${entries.length} files)`)
}

// GPLv3 §4 / §6(d): notices and directions to the Corresponding Source, next to the object code.
const { files } = manifest
await writeFile(join(dir, 'NOTICE.txt'), `Third-party files used by the Daylik speech recognizer
=======================================================

All files in this directory are distributed unmodified. Human-readable
version: https://dayliker.com/licenses

TinyASR (${files.wasm.name}, ${files.wasmRelaxed.name}, ${files.model.name})
------------------------------------------------------------------------------
Copyright (C) Dmytro Karaush (https://github.com/dkaraush) and the other
TinyASR contributors. Published at ${manifest.repository}
and https://huggingface.co/TelegramMessenger/TinyASR.

TinyASR is free software: you can redistribute it and/or modify it under the
terms of the GNU General Public License as published by the Free Software
Foundation, either version 3 of the License, or (at your option) any later
version. It is distributed WITHOUT ANY WARRANTY; without even the implied
warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See
LICENSE.txt (sections 15 and 16) for the full license.

Corresponding Source, commit ${manifest.commit}:
  - mirror (kept available for as long as these files are distributed):
    https://dayliker.com/asr/${manifest.version}/${manifest.sourceMirror.name}
  - upstream: ${manifest.repository}/tree/${manifest.commit}
  - the WebAssembly files are built by web/build.sh in that tree
  - the model in its form for modification (float32 checkpoint and training scripts):
    ${manifest.modelSource.checkpoint}
    ${manifest.modelSource.training}

Silero VAD (${files.vad.name})
------------------------------------------
Copyright (c) 2020-present Silero Team. MIT License, see ${files.sileroLicense.name}.
https://github.com/snakers4/silero-vad

Rust standard library (compiled into the WebAssembly files)
-----------------------------------------------------------
Copyright (c) The Rust Project Contributors. MIT License (or Apache-2.0, at
your option), see ${files.rustLicense.name}. https://github.com/rust-lang/rust

Training data
-------------
The TinyASR models were trained primarily on YODAS v3 (ESPnet), audio from
YouTube under the Creative Commons Attribution 3.0 license
(https://creativecommons.org/licenses/by/3.0/). Dataset card:
https://huggingface.co/datasets/espnet/yodas3. Chen W. et al., "YODAS v3: Over
1 Million Hours of High-Bandwidth, Stereophonic, Multilingual Speech",
Interspeech 2026, doi:10.21437/Interspeech.2026-386.
`)
