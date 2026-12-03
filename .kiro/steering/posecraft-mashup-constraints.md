---
inclusion: always
---

# PoseCraft mashup: hard constraints

These apply to every change in this project.

- **No network request carries video, audio or landmark data.** Do not add `fetch`, `XMLHttpRequest`, `WebSocket` or `sendBeacon` calls that send them. Do not add convenience network calls (for example a CDN font) either.
- **No copyrighted music.** Use only generated or original audio.
- **No invented tempo.** Every BPM comes from the motion estimate, audio beat detection or the user. Never hard-code a demo BPM.
- **Speed_Scale_Range is 0.85 to 1.15.** Never scale a clip outside it. If the tempos cannot be matched inside it, fall back to scale 1.
