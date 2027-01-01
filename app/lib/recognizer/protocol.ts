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
  /** Load the model from the device into memory. Never downloads: answers 'status' if files are missing. */
  | { type: 'load' }
  /** The user agreed: download what is missing, then load. */
  | { type: 'download' }
  /** The user agreed: delete the older model to make room for the one in memory. Answers 'loaded'. */
  | { type: 'replace_older' }
  | { type: 'start'; id: number; lang: 'ru' | 'en'; hints: SpeechHints; sampleRate: number }
  /** Mono PCM at `sampleRate` from 'start'. */
  | { type: 'audio'; id: number; pcm: Float32Array }
  | { type: 'finish'; id: number }
  | { type: 'cancel'; id: number }

export type FromRecognizer =
  /** `downloadBytes`: what is still missing, 0 when `cached`. */
  | { type: 'status'; cached: boolean; downloadBytes: number }
  /** 0..1, only while downloading. */
  | { type: 'progress'; fraction: number }
  /**
   * `saved`: false when the browser refused to store the model; it works until the app is closed.
   * `olderBytes`: above 0 when there was no room for it next to an older model, which stays until 'replace_older'.
   */
  | { type: 'loaded'; saved: boolean; olderBytes: number }
  /** 'download': the files didn't arrive. 'engine': recognition couldn't start from the files on the device. */
  | { type: 'load_failed'; reason: 'download' | 'engine' }
  | { type: 'text'; id: number; text: string }
  | { type: 'failed'; id: number }
