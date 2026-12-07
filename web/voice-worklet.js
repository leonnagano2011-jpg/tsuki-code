// Passes microphone sound to the page as 30 ms pieces at 16 kHz, whatever speed the
// device records at (iPhones usually use 48 kHz). Each output sample is the average
// of the input it covers.
class Pieces extends AudioWorkletProcessor {
  constructor() {
    super();
    this.step = sampleRate / 16000; // input samples for each output sample
    this.left = this.step;
    this.sum = 0;
    this.piece = new Float32Array(480);
    this.at = 0;
  }
  process([input]) {
    for (const x of input[0] || []) {
      let part = 1;
      while (part > 0) {
        const used = Math.min(part, this.left);
        this.sum += x * used;
        this.left -= used;
        part -= used;
        if (this.left > 1e-9) break;
        this.piece[this.at++] = this.sum / this.step;
        this.left = this.step;
        this.sum = 0;
        if (this.at === 480) {
          this.port.postMessage(this.piece.slice());
          this.at = 0;
        }
      }
    }
    return true;
  }
}
registerProcessor("pieces", Pieces);
