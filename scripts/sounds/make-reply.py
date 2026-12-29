"""Makes the short Skycar sound for a technician's reply.

It belongs to the opening signature (make-signature.py): the same felt-on-glass notes in E major with a small breath of the
swell before them. Everything is calculated here, with no recordings or samples from anyone else, so Skycar owns the result.
Needs numpy and scipy. Writes reply.wav to the current folder; then:
  ffmpeg -i reply.wav -b:a 128k public/sounds/reply.mp3
"""
import wave
import numpy as np
from scipy.signal import butter, sosfilt, fftconvolve
SR = 44100
rng = np.random.default_rng(11)
E4, B4, E5, B5, FS6 = 329.63, 493.88, 659.26, 987.77, 1479.98


def times(seconds):
    return np.arange(int(seconds * SR)) / SR


def band(x, low, high):
    return sosfilt(butter(2, [low, high], 'band', fs=SR, output='sos'), x)


def note(pitch, seconds, warm=1.):
    """A soft hammer on glass, as in the signature."""
    t = times(seconds)
    x = np.zeros_like(t)
    for ratio, level, decay in [(1, 1, .26), (2.002, .30, .20), (3.01, .12, .15), (4.03, .05, .12), (5.42, .03, .08)]:
        for detune in (-.0011, .0011):
            x += .5 * level * np.sin(2 * np.pi * pitch * ratio * (1 + detune) * t + ratio) * np.exp(-t / decay / warm)
    x *= np.clip((seconds - t) / .25, 0, 1)  # ends without a click
    return x * (1 - np.exp(-t / .005)) + .05 * band(rng.standard_normal(len(t)), 900, 2600) * np.exp(-t / .018)


def add(mix, sound, at, pan, level):
    start = int(at * SR)
    n = min(len(sound), mix.shape[1] - start)
    angle = (pan + 1) * np.pi / 4
    mix[0, start:start + n] += sound[:n] * np.cos(angle) * level
    mix[1, start:start + n] += sound[:n] * np.sin(angle) * level


def room(mix, decay=.5, wet=.24):
    t = times(decay * 1.3)
    out = mix.copy()
    for side in (0, 1):
        tail = band(rng.standard_normal(len(t)) * np.exp(-6.9 * t / decay) * np.minimum(1, t / .02), 250, 5500)
        out[side] += wet * fftconvolve(mix[side], tail / np.sqrt((tail ** 2).sum()))[:mix.shape[1]]
    return out


mix = np.zeros((2, int(1.05 * SR)))
t = times(.16)
add(mix, band(rng.standard_normal(len(t)), 1500, 7000) * (t / .16) ** 3 * np.clip((.16 - t) / .02, 0, 1), 0, 0, .10)
# Three rising steps, the last one held back a little: a question answered.
for pitch, at, pan, level in [(B4, .13, -.35, .42), (E5, .24, .0, .46), (B5, .43, .3, .52)]:
    add(mix, note(pitch, 1.4), at, pan, level)
    add(mix, note(pitch / 2, 1.2, 1.1), at, -pan, level * .35)
add(mix, note(E4, 1.4, 1.2), .43, 0, .22)
add(mix, note(FS6, 1.0, .6), .50, -.4, .10)
mix = room(mix)
# It ends soon after the third note: the owner found a longer tail dragging (29 December 2026).
fade = int(.4 * SR)
mix[:, -fade:] *= np.cos(np.linspace(0, np.pi / 2, fade)) ** 2
mix = np.tanh(mix / np.abs(mix).max() * 1.1) / np.tanh(1.1) * .5
with wave.open('reply.wav', 'wb') as out:
    out.setnchannels(2)
    out.setsampwidth(2)
    out.setframerate(SR)
    out.writeframes((mix.T * 32767).astype('<i2').tobytes())
