# Daylik speech recognizer

On-device speech recognition for Daylik: a Web Worker that runs
[TinyASR](https://github.com/dkaraush/tinyasr) compiled to WebAssembly. Audio
goes in, text comes out; nothing leaves the browser.

This directory is a **separate program** from the Daylik app. The app does not
import its code: it starts `worker.ts` as a Web Worker and exchanges the plain
messages defined in `protocol.ts` (PCM audio and options in, status and text
out). Copyright (C) 2026 the Daylik authors.

## License

GNU General Public License, version 3 or (at your option) any later version
(`COPYING`). This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY
or FITNESS FOR A PARTICULAR PURPOSE.

## Files

| File | Role |
|---|---|
| `worker.ts` | Entry point: the message loop |
| `protocol.ts` | The messages, i.e. the program's whole interface |
| `engine.ts` | Binding to TinyASR's C API (`include/tinyasr.h`) in WebAssembly |
| `resampler.ts` | Microphone rate → 16 kHz |
| `files.ts` | Downloads TinyASR's files and keeps them in Cache Storage |
| `manifest.json` | The TinyASR files used, pinned by SHA-256 |

## Building

Daylik's build bundles `worker.ts` with Vite into one module-worker script
(`_nuxt/worker-*.js`); no npm dependencies are involved. The TinyASR files it
loads are listed in `manifest.json` and served, unmodified, from
`/asr/<version>/` together with their license texts and the TinyASR source
code (`tinyasr-<version>-src.tar.gz`).

Source of this program as deployed: https://dayliker.com/oss/daylik-recognizer-src.tar.gz
