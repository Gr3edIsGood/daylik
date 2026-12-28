// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 the Daylik authors
// Daylik speech recognizer — a separate program from the Daylik app, see README.md.

/** Sinc lobes on each side of the kernel: enough to keep aliases out of the speech band. */
const LOBES = 16
/** Sub-sample positions with a precomputed kernel; the nearest one is used. */
const PHASES = 256

/**
 * Streaming resampler (Hann-windowed sinc, polyphase table). Blocks may have
 * any length: the output doesn't depend on how the input was split.
 */
export class Resampler {
  /** Input samples per output sample. */
  private readonly step: number
  /** Kernel half-width in input samples. */
  private readonly half: number
  /** PHASES rows of 2·half normalized taps: row p is the kernel for an output p/PHASES past an input sample. */
  private readonly kernels: Float32Array
  /** Input not consumed yet; starts with silence so the first output has left context. */
  private tail: Float32Array
  /** Position of the next output sample within `tail`. */
  private pos: number

  constructor(inputRate: number, outputRate: number) {
    this.step = inputRate / outputRate
    const cutoff = Math.min(1, outputRate / inputRate)
    const half = Math.ceil(LOBES / cutoff)
    const width = 2 * half
    this.kernels = new Float32Array(PHASES * width)
    for (let p = 0; p < PHASES; p++) {
      const row = this.kernels.subarray(p * width, (p + 1) * width)
      let norm = 0
      for (let t = 0; t < width; t++) {
        // Tap t reads input sample k - half + 1 + t for an output at k + p/PHASES.
        const x = t - half + 1 - p / PHASES
        const phase = Math.PI * x * cutoff
        row[t] = (phase === 0 ? 1 : Math.sin(phase) / phase) * (0.5 + 0.5 * Math.cos(Math.PI * x / half))
        norm += row[t]!
      }
      for (let t = 0; t < width; t++) row[t]! /= norm
    }
    this.half = half
    this.tail = new Float32Array(half)
    this.pos = half
  }

  push(block: Float32Array): Float32Array {
    if (this.step === 1) return block

    const input = new Float32Array(this.tail.length + block.length)
    input.set(this.tail)
    input.set(block, this.tail.length)

    const { step, half, kernels } = this
    const width = 2 * half
    // Outputs whose rightmost tap is already in: k + half < input.length.
    const count = Math.max(0, Math.ceil((input.length - half - 1 - this.pos) / step))
    const out = new Float32Array(count)
    for (let i = 0; i < count; i++) {
      const center = this.pos + i * step
      let k = Math.floor(center)
      let p = Math.round((center - k) * PHASES)
      if (p === PHASES) { k++; p = 0 }
      const row = p * width
      const first = k - half + 1
      let sum = 0
      for (let t = 0; t < width; t++) sum += input[first + t]! * kernels[row + t]!
      out[i] = sum
    }

    const next = this.pos + count * step
    const drop = Math.max(0, Math.floor(next) - half)
    this.tail = input.slice(drop)
    this.pos = next - drop
    return out
  }
}
