// SHA-256 for the server and the page. The browser has only an asynchronous one,
// and the page needs thousands of short texts at once.
const primes: number[] = []
for (let n = 2; primes.length < 64; n++) if (primes.every((p) => n % p)) primes.push(n)
const fraction = (x: number) => ((x - Math.floor(x)) * 2 ** 32) | 0
const start = primes.slice(0, 8).map((p) => fraction(Math.sqrt(p)))
const steps = Int32Array.from(primes.map((p) => fraction(Math.cbrt(p))))
const encoder = new TextEncoder()

const w = new Int32Array(64)
const shared = new Uint8Array(2 ** 17)

export function sha256(text: string) {
  // One character takes at most three bytes, and the end of the text at most 72 more.
  const most = text.length * 3 + 72
  const blocks = most <= shared.length ? shared : new Uint8Array(most)
  const { written } = encoder.encodeInto(text, blocks)
  const length = ((written + 72) >> 6) << 6
  blocks.fill(0, written, length)
  blocks[written] = 0x80
  const view = new DataView(blocks.buffer)
  view.setUint32(length - 8, Math.floor(written / 2 ** 29))
  view.setUint32(length - 4, written << 3)
  let [s0, s1, s2, s3, s4, s5, s6, s7] = start
  for (let at = 0; at < length; at += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getInt32(at + i * 4)
    for (let i = 16; i < 64; i++) {
      const a = w[i - 15],
        b = w[i - 2]
      w[i] =
        w[i - 16] +
        (((a >>> 7) | (a << 25)) ^ ((a >>> 18) | (a << 14)) ^ (a >>> 3)) +
        w[i - 7] +
        (((b >>> 17) | (b << 15)) ^ ((b >>> 19) | (b << 13)) ^ (b >>> 10))
    }
    let a = s0,
      b = s1,
      c = s2,
      d = s3,
      e = s4,
      f = s5,
      g = s6,
      h = s7
    for (let i = 0; i < 64; i++) {
      const one =
        (h +
          (((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))) +
          ((e & f) ^ (~e & g)) +
          steps[i] +
          w[i]) |
        0
      const two =
        ((((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))) +
          ((a & b) ^ (a & c) ^ (b & c))) |
        0
      h = g
      g = f
      f = e
      e = (d + one) | 0
      d = c
      c = b
      b = a
      a = (one + two) | 0
    }
    s0 = (s0 + a) | 0
    s1 = (s1 + b) | 0
    s2 = (s2 + c) | 0
    s3 = (s3 + d) | 0
    s4 = (s4 + e) | 0
    s5 = (s5 + f) | 0
    s6 = (s6 + g) | 0
    s7 = (s7 + h) | 0
  }
  return hex(s0) + hex(s1) + hex(s2) + hex(s3) + hex(s4) + hex(s5) + hex(s6) + hex(s7)
}
const hex = (v: number) => ((v >>> 0) + 2 ** 32).toString(16).slice(1)
