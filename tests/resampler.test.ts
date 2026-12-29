import { describe, expect, it } from 'vitest'
import { Resampler } from '../app/lib/recognizer/resampler'

const tone = (hz: number, rate: number, seconds: number) =>
  Float32Array.from({ length: rate * seconds }, (_, i) => Math.sin(2 * Math.PI * hz * i / rate))

/** Pushes `input` in blocks of the given sizes (cycled), like microphone callbacks of varying length. */
function feed(resampler: Resampler, input: Float32Array, sizes: number[]): number[] {
  const out: number[] = []
  for (let i = 0, s = 0; i < input.length; s++) {
    const n = sizes[s % sizes.length]!
    out.push(...resampler.push(input.subarray(i, i + n)))
    i += n
  }
  return out
}

// Away from the edges, which see the zero padding before the first sample and the unflushed tail.
const middle = (samples: number[]) => samples.slice(200, -200)

describe('Resampler (microphone rate → 16 kHz)', () => {
  it.each([48_000, 44_100])('keeps a speech-band tone intact from %i Hz', (rate) => {
    const out = feed(new Resampler(rate, 16_000), tone(1000, rate, 1), [2048])
    const expected = out.map((_, i) => Math.sin(2 * Math.PI * 1000 * i / 16_000))
    const error = Math.max(...middle(out.map((v, i) => Math.abs(v - expected[i]!))))
    expect(error).toBeLessThan(1e-3)
  })

  it.each([48_000, 44_100])('removes a 12 kHz tone from %i Hz instead of folding it into the speech band', (rate) => {
    const out = feed(new Resampler(rate, 16_000), tone(12_000, rate, 1), [2048])
    expect(Math.max(...middle(out).map(Math.abs))).toBeLessThan(1e-3) // below −60 dB
  })

  it('gives the same output however the input is split into blocks', () => {
    let seed = 1
    const noise = Float32Array.from({ length: 48_000 }, () => (seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31) / 2 ** 31 - 0.5)
    const whole = feed(new Resampler(48_000, 16_000), noise, [2048])
    const ragged = feed(new Resampler(48_000, 16_000), noise, [1, 128, 777, 5000, 3])
    expect(ragged).toEqual(whole)
  })
})
