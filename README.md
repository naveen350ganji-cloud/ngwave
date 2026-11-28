# NGwave

NGwave (Naveen Ganji wave) sends messages and small files longer than ggwave's 140-byte limit, from a phone to a laptop, over sound.

## How it works

- The data is compressed (deflate) when that makes it smaller.
- It is split into numbered packets of up to 140 bytes: a 7-byte header (`0x47`, session id, packet number, packet count) plus up to 133 data bytes.
- Packet 0 carries the original length, a CRC32 checksum, and the file name.
- The receiver shows which packets arrived. Missing ones (for example `3, 7-9`) can be resent on their own from the phone.
- Plain ggwave messages from other apps are still shown on the receiver.

## Use

1. Put `index.html` next to `bindings/javascript/ggwave.js` (this repo already ships the single-file build as `index.html`).
2. Laptop: open the page in Chrome or Edge, choose **Receive**, press **Start listening**, allow the microphone.
3. Phone: open the page, choose **Send**, type text or pick a file, press **Send**.

Rough speeds (one full 140-byte packet): Normal ≈ 14 s, Fast ≈ 9 s, Fastest ≈ 5 s. Prose usually compresses to about half.

Built on [ggwave](https://github.com/ggerganov/ggwave) by Georgi Gerganov, MIT License.
