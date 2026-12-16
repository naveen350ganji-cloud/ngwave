# NGwave

NGwave (Naveen Ganji wave) sends messages of up to 1,00,000 characters, and small files, from a phone to a laptop over sound. No network, cable or pairing needed.

**Open it:** https://naveen350ganji-cloud.github.io/ngwave/

## Sound handshake test (new)

https://naveen350ganji-cloud.github.io/ngwave/handshake.html connects two devices with a short chirp, then sends files directly over the same Wi-Fi or hotspot (WebRTC, no internet, no servers). A device on a different network shows an error and does not answer.

## Use

1. **Laptop:** open the link in Chrome or Edge, choose **Receive**, press **Start listening**, allow the microphone.
2. **Phone:** open the same link, choose **Send**, type text or pick a file, press **Send**. Keep the phone within about 1 m.
3. If the laptop lists missing packets (for example `3, 7-9`), type that list into **Resend only missing packets** on the phone.

The screen stays awake during a transfer, and the laptop keeps its progress if the page is reloaded.

## How it works

- Text is compressed (deflate) when that makes it smaller.
- The data is split into numbered packets of up to 140 bytes (ggwave's limit): a 7-byte header (`0x47`, transfer id, packet number, packet count) plus up to 133 data bytes.
- Packet 0 carries the original length, a CRC32 checksum, and the file name.
- Each packet is sent with ggwave's sound modem, which has its own Reed-Solomon error correction.

## How long it takes

One full packet: Normal ≈ 14 s, Fast ≈ 9 s, Fastest ≈ 5 s, plus 0.5 s between packets.
1,00,000 characters of English text compress to about 33 KB (≈ 250 packets): about 23 min on Fastest, 41 min on Fast.

## Credits

Built on [ggwave](https://github.com/ggerganov/ggwave) by Georgi Gerganov, MIT License (see `LICENSE-ggwave`).
