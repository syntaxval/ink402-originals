"""The music of the promo video. One eighth note is one slice of the video, 0.4 seconds."""

import sys
import wave

import numpy as np

RATE = 48_000
STEP = 0.4
STEPS = 64
rng = np.random.default_rng(402)
left = np.zeros(int(RATE * STEP * STEPS))
right = np.zeros_like(left)


def pitch(note: float) -> float:
    return 440 * 2 ** ((note - 69) / 12)


def add(sound: np.ndarray, start: float, volume: float, pan: float = 0.0) -> None:
    at = int(start * RATE)
    sound = sound[: max(0, len(left) - at)] * volume
    left[at : at + len(sound)] += sound * np.sqrt((1 - pan) / 2)
    right[at : at + len(sound)] += sound * np.sqrt((1 + pan) / 2)


def seconds(length: float) -> np.ndarray:
    return np.arange(int(RATE * length)) / RATE


def pluck(note: float, length: float = 1.6) -> np.ndarray:
    t = seconds(length)
    tone = sum(
        np.sin(2 * np.pi * pitch(note) * k * t) * np.exp(-t * (2.6 + 2.4 * k)) / k**1.4
        for k in range(1, 6)
    )
    return tone * np.minimum(1, t / 0.004)


def pad(notes: list[int], length: float) -> np.ndarray:
    t = seconds(length + 0.8)
    tone = sum(
        np.sin(2 * np.pi * pitch(note + detune) * t + rng.uniform(0, 6))
        + 0.25 * np.sin(4 * np.pi * pitch(note + detune) * t)
        for note in notes
        for detune in (-0.06, 0.05)
    )
    fade = np.minimum(1, t / 0.9) * np.minimum(1, (length + 0.8 - t) / 0.9)
    return tone * fade / len(notes)


def bass(note: float, length: float) -> np.ndarray:
    t = seconds(length)
    fade = np.minimum(1, t / 0.02) * np.exp(-t * 0.9) * np.minimum(1, (length - t) / 0.1)
    return (np.sin(2 * np.pi * pitch(note) * t) + 0.3 * np.sin(4 * np.pi * pitch(note) * t)) * fade


def tick() -> np.ndarray:
    t = seconds(0.05)
    noise = np.diff(rng.normal(size=len(t) + 1))
    return noise * np.exp(-t * 130)


def kick() -> np.ndarray:
    t = seconds(0.35)
    return np.sin(2 * np.pi * (48 * t + 7 * (1 - np.exp(-t * 34)))) * np.exp(-t * 11)


# Eight bars of eight notes: root, chord, and which of its notes the melody picks.
BARS = [
    (45, [57, 60, 64, 71]),
    (41, [57, 60, 64, 65]),
    (48, [55, 60, 64, 71]),
    (43, [55, 59, 62, 69]),
    (45, [57, 60, 64, 71]),
    (40, [55, 59, 64, 67]),
    (41, [57, 60, 65, 69]),
    (48, [55, 60, 64, 67]),
]
PATTERN = [0, 2, 1, 3, 2, 1, 3, 2]

for bar, (root, chord) in enumerate(BARS):
    start = bar * 8 * STEP
    add(pad(chord, 8 * STEP), start, 0.1)
    for beat in (0, 4):
        add(bass(root - 12, 4 * STEP), start + beat * STEP, 0.26)
        if 2 <= bar < 7:
            add(kick(), start + beat * STEP, 0.42)
    for i, choice in enumerate(PATTERN):
        # The melody waits for the note to land, and stops at the very end.
        if (bar == 0 and i < 2) or (bar == 7 and i > 4):
            continue
        at = start + i * STEP
        add(pluck(chord[choice] + 12), at, 0.17, 0.45 * (-1) ** i)
        if bar >= 3:
            add(tick(), at, 0.03, -0.3 * (-1) ** i)
# "It was Bob."
for note in (57, 64, 69, 72):
    add(pluck(note, 3), 48.5 * STEP, 0.16)

# A little room.
for delay, volume in ((0.031, 0.22), (0.057, 0.18), (0.6, 0.2), (1.2, 0.07)):
    shift = int(delay * RATE)
    l, r = left.copy(), right.copy()
    left[shift:] += r[:-shift] * volume
    right[shift:] += l[:-shift] * volume

mix = np.stack([left, right], axis=1)
t = np.arange(len(mix)) / RATE
mix *= (np.minimum(1, t / 0.3) * np.minimum(1, (STEP * STEPS - t) / 1.2))[:, None]
mix = np.tanh(mix / np.abs(mix).max() * 1.2) * 0.62
with wave.open(sys.argv[1], "wb") as file:
    file.setnchannels(2)
    file.setsampwidth(2)
    file.setframerate(RATE)
    file.writeframes((mix * 32767).astype("<i2").tobytes())
