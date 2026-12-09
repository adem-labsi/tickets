# Contract: voice pack

A voice pack is a directory per language under `voice_dir` (`/usr/share/bank-queue/tv/voice`):

```
voice/
├── chime.wav
├── ar/ pack.json + *.wav
├── fr/ pack.json + *.wav
└── en/ pack.json + *.wav
```

Clips: WAV PCM 16-bit, mono or stereo, 22.05–48 kHz, short silence trimmed.

## `pack.json`

```json
{
  "lang": "fr",
  "clips": {
    "ticket": "ticket.wav",
    "counter": "guichet.wav",
    "letter": { "A": "A.wav", "B": "B.wav" },
    "number": { "0": "0.wav", "1": "1.wav", "99": "99.wav", "100": "100.wav", "900": "900.wav" },
    "joiner": "et.wav"
  },
  "numbers": {
    "use_joiner": "never",
    "hundreds_first": true
  }
}
```

- `letter`: one clip per ticket prefix letter used by the bank (missing letters are skipped).
- `number`: clips for 0–99 and 100, 200 … 900.
- Composition of `n` (0–999): `h = n − n % 100`, `r = n % 100`.
  - `h == 0`: `[r]`. `r == 0`: `[h]`.
  - otherwise: `[h, r]`, with `joiner` between them when `use_joiner` is `"always"`
    (Arabic: `"ثلاثمائة" "و" "خمسة وأربعون"`) or `"never"` (French/English).
  - `hundreds_first: false` reverses the order of the two parts if a language needs it.
- Ticket number `"A045"` → letter `A`, then the number 45 (leading zeros are not spoken).
- Numbers above 999 are spoken digit by digit.

## Sequence for one call

`chime`, then for each language in `announcement.languages`:
`ticket`, letter, number, and if `announcement.speak_counter`: `counter`, counter number.
The language block is repeated `announcement.repeat` times (the chime plays once).
`announcement.mode = chime` → chime only; `none` → nothing (the call is still highlighted).

## Replacing clips

Drop new WAV files with the same names (or edit `pack.json`) and restart bq-tv. No rebuild.
Placeholders for development: `tv-display/tools/make-placeholder-voice.py <outdir>`.
