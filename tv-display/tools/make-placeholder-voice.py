#!/usr/bin/env python3
"""Write a placeholder voice pack for bq-tv development.

    make-placeholder-voice.py OUTDIR [--tones]

Layout and rules: specs/001-tv-display/contracts/voice-pack.md
With espeak-ng installed, clips are spoken by espeak-ng (robotic, but you can
check the order of the words); otherwise, or with --tones, each clip is a
short beep. Replace with real recordings before deployment: same file names.
"""
import json
import math
import os
import shutil
import struct
import subprocess
import sys
import wave

RATE = 22050
LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ"
NUMBERS = list(range(0, 100)) + list(range(100, 1000, 100))

# Words spoken by espeak-ng for the fixed clips.
WORDS = {
    "ar": {"ticket": "تذكرة", "counter": "الشباك", "joiner": "و"},
    "fr": {"ticket": "ticket", "counter": "guichet", "joiner": "et"},
    "en": {"ticket": "ticket", "counter": "counter", "joiner": "and"},
}
# Arabic says "three hundred AND forty-five"; French and English do not.
JOINER = {"ar": "always", "fr": "never", "en": "never"}


def tone(path, freqs, ms=220):
    """Write a mono 16-bit WAV with one beep per frequency."""
    frames = bytearray()
    for f in freqs:
        n = int(RATE * ms / 1000)
        for i in range(n):
            env = min(1.0, i / 200, (n - i) / 200)  # no clicks
            frames += struct.pack("<h", int(12000 * env * math.sin(2 * math.pi * f * i / RATE)))
        frames += b"\0\0" * int(RATE * 0.04)
    with wave.open(path, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(RATE)
        w.writeframes(bytes(frames))


def speak(path, lang, text):
    subprocess.run(["espeak-ng", "-v", lang, "-s", "150", "-w", path, text],
                   check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def main():
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    if len(args) != 1:
        sys.exit(__doc__)
    out = args[0]
    use_tts = "--tones" not in sys.argv and shutil.which("espeak-ng") is not None
    os.makedirs(out, exist_ok=True)
    tone(os.path.join(out, "chime.wav"), [880, 660], ms=300)

    for lang in ("ar", "fr", "en"):
        d = os.path.join(out, lang)
        os.makedirs(d, exist_ok=True)

        def clip(name, text, freq):
            path = os.path.join(d, name)
            if use_tts:
                try:
                    speak(path, lang, text)
                    return name
                except (subprocess.CalledProcessError, OSError):
                    pass
            tone(path, [freq])
            return name

        clips = {
            "ticket": clip("ticket.wav", WORDS[lang]["ticket"], 500),
            "counter": clip("counter.wav", WORDS[lang]["counter"], 400),
            "joiner": clip("joiner.wav", WORDS[lang]["joiner"], 300),
            "letter": {c: clip(f"letter_{c}.wav", c, 600 + 10 * i) for i, c in enumerate(LETTERS)},
            "number": {str(n): clip(f"n{n}.wav", str(n), 700 + n % 100 * 5) for n in NUMBERS},
        }
        pack = {"lang": lang, "placeholder": True, "clips": clips,
                "numbers": {"use_joiner": JOINER[lang], "hundreds_first": True}}
        with open(os.path.join(d, "pack.json"), "w", encoding="utf-8") as f:
            json.dump(pack, f, ensure_ascii=False, indent=1)
    print(f"placeholder voice pack in {out} ({'espeak-ng' if use_tts else 'tones'})")


if __name__ == "__main__":
    main()
