import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

class FakeAudio {
  static instances = [];

  constructor(src) {
    this.src = src;
    this.loop = false;
    this.preload = '';
    this.volume = 1;
    this.currentTime = 0;
    this.play = vi.fn(() => Promise.resolve());
    this.pause = vi.fn();
    FakeAudio.instances.push(this);
  }
}

describe('magtrisMusic — musique de fond', () => {
  beforeEach(() => {
    vi.resetModules();
    localStorage.clear();
    FakeAudio.instances = [];
    vi.stubGlobal('Audio', FakeAudio);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it('charge la boucle inversee et la joue en boucle', async () => {
    const { playMagtrisMusic } = await import('../utils/magtrisMusic');
    playMagtrisMusic();
    expect(FakeAudio.instances).toHaveLength(1);
    const audio = FakeAudio.instances[0];
    expect(audio.src).toContain('magtris/tetris-theme-reversed.wav');
    expect(audio.loop).toBe(true);
    expect(audio.play).toHaveBeenCalledTimes(1);
  });

  it('met en pause puis arrete et remet au debut', async () => {
    const { pauseMagtrisMusic, playMagtrisMusic, stopMagtrisMusic } =
      await import('../utils/magtrisMusic');
    playMagtrisMusic();
    const audio = FakeAudio.instances[0];
    pauseMagtrisMusic();
    expect(audio.pause).toHaveBeenCalledTimes(1);
    audio.currentTime = 4.2;
    stopMagtrisMusic();
    expect(audio.pause).toHaveBeenCalledTimes(2);
    expect(audio.currentTime).toBe(0);
  });

  it('applique le volume par defaut puis le volume memorise', async () => {
    const { playMagtrisMusic } = await import('../utils/magtrisMusic');
    playMagtrisMusic();
    expect(FakeAudio.instances[0].volume).toBeCloseTo(0.32);

    vi.resetModules();
    localStorage.setItem('magtris:musicVolume', '75');
    const { playMagtrisMusic: playStored } = await import('../utils/magtrisMusic');
    playStored();
    expect(FakeAudio.instances[1].volume).toBeCloseTo(0.6);
  });

  it('regle et memorise le volume de la musique, borne entre 0 et 100', async () => {
    const { playMagtrisMusic, setMagtrisMusicVolume } = await import('../utils/magtrisMusic');
    playMagtrisMusic();
    const audio = FakeAudio.instances[0];

    setMagtrisMusicVolume(25);
    expect(audio.volume).toBeCloseTo(0.2);
    expect(localStorage.getItem('magtris:musicVolume')).toBe('25');

    setMagtrisMusicVolume(150);
    expect(audio.volume).toBeCloseTo(0.8);
    expect(localStorage.getItem('magtris:musicVolume')).toBe('100');

    setMagtrisMusicVolume(-10);
    expect(audio.volume).toBeCloseTo(0);
    expect(localStorage.getItem('magtris:musicVolume')).toBe('0');
  });

  it('ignore une lecture refusee par le navigateur', async () => {
    FakeAudio.prototype.play = vi.fn(() => Promise.reject(new Error('autoplay')));
    const { playMagtrisMusic } = await import('../utils/magtrisMusic');
    expect(() => playMagtrisMusic()).not.toThrow();
    await Promise.resolve();
  });
});
