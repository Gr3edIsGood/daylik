// Microphone capture for speech recognition: forwards mono PCM at the device's
// own sample rate. Resampling happens in the recognition worker, off the audio thread.
const BATCH = 2048

class PcmCapture extends AudioWorkletProcessor {
  constructor() {
    super()
    this.batch = new Float32Array(BATCH)
    this.filled = 0
  }

  process(inputs) {
    const channel = inputs[0][0]
    if (!channel) return true
    // BATCH is a multiple of the 128-frame render quantum, so a block always fits.
    this.batch.set(channel, this.filled)
    this.filled += channel.length
    if (this.filled === BATCH) {
      this.port.postMessage(this.batch, [this.batch.buffer])
      this.batch = new Float32Array(BATCH)
      this.filled = 0
    }
    return true
  }
}

registerProcessor('pcm-capture', PcmCapture)
