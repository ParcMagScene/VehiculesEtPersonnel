"""Genere la musique de fond de TetriMag : theme Korobeiniki inverse.

Source : examples/korobeiniki.mid du depot public revengator/spectrumizer
(partition MIDI de la chanson traditionnelle russe Korobeiniki, domaine public).
Le script lit les 4 pistes, inverse l'ordre temporel des notes
(start' = total - start - duree), puis synthetise un WAV bouclable.
Usage : python3 scripts/gen-magtris-music.py
"""
import array
import math
import struct
import wave
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "scripts/assets/korobeiniki.mid"
OUT = ROOT / "public/magtris/tetris-theme-reversed.wav"
RATE = 32000
PPQ = 480
TEMPO_US = 400000
TOTAL_TICKS = 15360  # 32 temps a 150 BPM = 12,8 s


def vlq(data, pos):
    value = 0
    while True:
        b = data[pos]
        pos += 1
        value = (value << 7) | (b & 0x7F)
        if not (b & 0x80):
            return value, pos


def parse_midi(path):
    data = path.read_bytes()
    if data[:4] != b"MThd":
        raise SystemExit(f"Fichier MIDI invalide : {path}")
    hlen = struct.unpack(">I", data[4:8])[0]
    _fmt, ntrks, div = struct.unpack(">HHH", data[8:14])
    if div != PPQ:
        raise SystemExit(f"Division MIDI inattendue : {div}")
    pos = 8 + hlen
    tracks = []
    for _ in range(ntrks):
        if data[pos:pos + 4] != b"MTrk":
            raise SystemExit("Bloc MTrk manquant")
        tlen = struct.unpack(">I", data[pos + 4:pos + 8])[0]
        body = data[pos + 8:pos + 8 + tlen]
        pos += 8 + tlen
        t = 0
        i = 0
        running = None
        active = {}
        notes = []
        while i < len(body):
            delta, i = vlq(body, i)
            t += delta
            status = body[i]
            if status & 0x80:
                i += 1
            else:
                status = running
            if status == 0xFF:
                _typ = body[i]
                i += 1
                ln, i = vlq(body, i)
                i += ln
                continue
            if status in (0xF0, 0xF7):
                ln, i = vlq(body, i)
                i += ln
                continue
            running = status
            hi = status & 0xF0
            if hi in (0xC0, 0xD0):
                i += 1
                continue
            d1 = body[i]
            d2 = body[i + 1]
            i += 2
            if hi == 0x90 and d2 > 0:
                active[d1] = (t, d2)
            elif hi == 0x80 or (hi == 0x90 and d2 == 0):
                if d1 in active:
                    start, vel = active.pop(d1)
                    notes.append((start, t - start, d1, vel))
        tracks.append(sorted(notes))
    return tracks


def triangle(phase):
    return 4.0 * abs((phase % 1.0) - 0.5) - 1.0


def square(phase, duty=0.5):
    return 1.0 if (phase % 1.0) < duty else -1.0


def synth(tracks):
    tick_s = TEMPO_US / 1_000_000 / PPQ
    total_s = TOTAL_TICKS * tick_s
    n_samples = int(round(total_s * RATE))
    buf = [0.0] * n_samples

    # Timbre, volume et enveloppe par piste (0 = melodie, 1 = basse,
    # 2 = accords, 3 = pulsation grave).
    timbres = [
        {"amp": 0.28, "attack": 0.006, "release": 0.05, "duty": 0.25},
        {"amp": 0.20, "attack": 0.004, "release": 0.03, "duty": 0.5},
        {"amp": 0.14, "attack": 0.02, "release": 0.12, "duty": 0.5},
        {"amp": 0.08, "attack": 0.003, "release": 0.02, "duty": 0.5},
    ]

    reversed_notes = []
    for track, notes in enumerate(tracks):
        for start, dur, pitch, vel in notes:
            new_start = TOTAL_TICKS - (start + dur)
            reversed_notes.append((new_start, dur, pitch, vel, track))

    for start, dur, pitch, vel, track in reversed_notes:
        cfg = timbres[track]
        freq = 440.0 * (2.0 ** ((pitch - 69) / 12.0))
        start_s = start * tick_s
        dur_s = dur * tick_s
        # Leger detache entre les notes de melodie et de basse.
        if track in (0, 1):
            dur_s *= 0.92
        first = int(round(start_s * RATE))
        count = max(1, int(round(dur_s * RATE)))
        amp = cfg["amp"] * (vel / 127.0)
        attack = max(1, int(cfg["attack"] * RATE))
        release = max(1, int(cfg["release"] * RATE))
        phase_step = freq / RATE
        for k in range(count):
            idx = first + k
            if idx >= n_samples:
                break
            t = k / RATE
            env = 1.0
            if k < attack:
                env = k / attack
            if count - k < release:
                env = min(env, (count - k) / release)
            phase = k * phase_step
            if track == 0:
                wave_sample = 0.55 * square(phase, cfg["duty"]) + 0.45 * triangle(phase)
            elif track == 1:
                wave_sample = 0.7 * triangle(phase) + 0.3 * math.sin(2 * math.pi * phase)
            elif track == 2:
                wave_sample = 0.8 * triangle(phase) + 0.2 * math.sin(2 * math.pi * phase)
            else:
                wave_sample = 0.6 * square(phase) + 0.4 * triangle(phase)
            buf[idx] += amp * env * wave_sample

    # Echo circulaire leger : le bouclage reste continu.
    delay = int(0.14 * RATE)
    dry = buf[:]
    for i in range(n_samples):
        buf[i] += 0.16 * dry[(i - delay) % n_samples] + 0.05 * dry[(i - 2 * delay) % n_samples]

    peak = max(abs(x) for x in buf) or 1.0
    scale = 0.85 / peak
    return [x * scale for x in buf], len(reversed_notes), total_s


def write_wav(samples):
    OUT.parent.mkdir(parents=True, exist_ok=True)
    pcm = array.array("h", (max(-32767, min(32767, int(s * 32767))) for s in samples))
    with wave.open(str(OUT), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(RATE)
        w.writeframes(pcm.tobytes())


def main():
    tracks = parse_midi(SRC)
    samples, note_count, total_s = synth(tracks)
    write_wav(samples)
    print(f"Source : {SRC.relative_to(ROOT)}")
    print(f"Pistes : {len(tracks)} · notes inversees : {note_count}")
    print(f"Duree : {total_s:.2f} s · boucle : {OUT.relative_to(ROOT)} ({OUT.stat().st_size} octets)")


if __name__ == "__main__":
    main()
