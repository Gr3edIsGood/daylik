// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 the Daylik authors
// Daylik speech recognizer — a separate program from the Daylik app, see README.md.

/**
 * The recognizer's whole interface: messages to and from its Web Worker.
 * Audio and plain options go in, text and status come out.
 */

/** Names the user is likely to say. TinyASR keeps the 32 rarest phrases, `primary` first. */
export interface SpeechHints { primary: string; secondary: string }

export type ToRecognizer =
  /** Is the model on the device, and how much would downloading it take? */
  | { type: 'status' }
  /** Load the model into memory, downloading it if needed. */
  | { type: 'load' }
  | { type: 'start'; id: number; lang: 'ru' | 'en'; hints: SpeechHints; sampleRate: number }
  /** Mono PCM at `sampleRate` from 'start'. */
  | { type: 'audio'; id: number; pcm: Float32Array }
  | { type: 'finish'; id: number }
  | { type: 'cancel'; id: number }

export type FromRecognizer =
  | { type: 'status'; cached: boolean; downloadBytes: number }
  /** 0..1, only while downloading. */
  | { type: 'progress'; fraction: number }
  | { type: 'loaded' }
  | { type: 'load_failed' }
  | { type: 'text'; id: number; text: string }
  | { type: 'failed'; id: number }
