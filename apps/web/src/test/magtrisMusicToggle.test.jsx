import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import MagtrisGame from '../components/mobile/MagtrisGame';

const { requestMock, musicMock } = vi.hoisted(() => ({
  requestMock: vi.fn(),
  musicMock: {
    playMagtrisMusic: vi.fn(),
    pauseMagtrisMusic: vi.fn(),
    stopMagtrisMusic: vi.fn(),
    readMagtrisMusicVolume: vi.fn(() => 40),
    setMagtrisMusicVolume: vi.fn(),
  },
}));

vi.mock('../utils/api', () => ({ default: { request: requestMock } }));
vi.mock('../utils/magtrisMusic', () => musicMock);

const openGame = async () => {
  const view = render(<MagtrisGame currentUser={{ id: 7 }} onBack={() => {}} />);
  await act(async () => {
    await Promise.resolve();
  });
  fireEvent.click(screen.getByRole('button', { name: 'Jouer seul' }));
  fireEvent.click(screen.getByRole('button', { name: 'Charger' }));
  await act(async () => {
    await Promise.resolve();
  });
  return view;
};

describe('MagtrisGame — musique de fond', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    requestMock.mockReset();
    musicMock.playMagtrisMusic.mockClear();
    musicMock.pauseMagtrisMusic.mockClear();
    musicMock.stopMagtrisMusic.mockClear();
    musicMock.setMagtrisMusicVolume.mockClear();
    requestMock.mockImplementation((url) => {
      if (url === '/magtris/state') {
        return Promise.resolve({ levels: [], best: {}, unlocked: ['vl'], recent: [] });
      }
      if (url === '/magtris/settings') {
        return Promise.resolve({
          settings: { phrases: [], replies: [], options: { gravityMs: 50, extraSeconds: 0 } },
        });
      }
      return Promise.resolve({});
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('active, coupe et memorise la musique de fond', async () => {
    const view = await openGame();
    musicMock.playMagtrisMusic.mockClear();
    musicMock.pauseMagtrisMusic.mockClear();

    const button = screen.getByRole('button', { name: 'Musique de fond' });
    expect(button).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(button);
    expect(button).toHaveAttribute('aria-pressed', 'true');
    expect(localStorage.getItem('magtris:music')).toBe('on');
    expect(musicMock.playMagtrisMusic).toHaveBeenCalled();

    fireEvent.click(button);
    expect(button).toHaveAttribute('aria-pressed', 'false');
    expect(localStorage.getItem('magtris:music')).toBe('off');
    expect(musicMock.pauseMagtrisMusic).toHaveBeenCalled();

    view.unmount();
    expect(musicMock.stopMagtrisMusic).toHaveBeenCalled();
  });

  it('coupe la musique pendant la pause et la reprend apres', async () => {
    const view = await openGame();
    fireEvent.click(screen.getByRole('button', { name: 'Musique de fond' }));
    musicMock.playMagtrisMusic.mockClear();
    musicMock.pauseMagtrisMusic.mockClear();

    fireEvent.click(screen.getByRole('button', { name: 'Mettre en pause' }));
    expect(musicMock.pauseMagtrisMusic).toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Reprendre la partie' }));
    expect(musicMock.playMagtrisMusic).toHaveBeenCalled();

    view.unmount();
  });

  it("n'active pas la musique pendant la pause et la reprend ensuite", async () => {
    const view = await openGame();
    fireEvent.click(screen.getByRole('button', { name: 'Mettre en pause' }));
    musicMock.playMagtrisMusic.mockClear();

    fireEvent.click(screen.getByRole('button', { name: 'Musique de fond' }));
    expect(screen.getByRole('button', { name: 'Musique de fond' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(musicMock.playMagtrisMusic).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Reprendre la partie' }));
    expect(musicMock.playMagtrisMusic).toHaveBeenCalled();

    view.unmount();
  });

  it('regle le volume de la musique, distinct des sons du jeu', async () => {
    const view = await openGame();
    expect(screen.queryByRole('slider', { name: 'Volume de la musique de fond' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Musique de fond' }));
    musicMock.setMagtrisMusicVolume.mockClear();

    const slider = screen.getByRole('slider', { name: 'Volume de la musique de fond' });
    expect(slider).toHaveValue('40');
    expect(screen.getByText('40%')).toBeInTheDocument();

    fireEvent.change(slider, { target: { value: '70' } });
    expect(musicMock.setMagtrisMusicVolume).toHaveBeenCalledWith(70);
    expect(screen.getByText('70%')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sons du jeu' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    view.unmount();
  });
});
