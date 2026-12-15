import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import MagtrisGame from '../components/mobile/MagtrisGame';

const { requestMock } = vi.hoisted(() => ({ requestMock: vi.fn() }));

vi.mock('../utils/api', () => ({ default: { request: requestMock } }));

const advance = async (ms) => {
  await act(async () => {
    vi.advanceTimersByTime(ms);
  });
};

const waitFor = async (find) => {
  for (let step = 0; step < 600 && !find(); step += 1) {
    await advance(10);
  }
  expect(find()).not.toBeNull();
};

describe('MagtrisGame — démarrage automatique du duel chez l’hôte', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    requestMock.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
    localStorage.clear();
  });

  it('démarre le duel chez l’hôte quand l’invité accepte, sans rechargement', async () => {
    const pendingMatch = {
      id: 55,
      status: 'pending',
      hostId: 7,
      hostName: 'Moi',
      guestId: 8,
      guestName: 'Bob',
      level: 'vl',
      levelLabel: 'VL',
      target: 6,
      hostRows: 0,
      guestRows: 0,
    };
    const playingMatch = { ...pendingMatch, status: 'playing', remainingMs: 150 * 1000 };
    let guestAccepted = false;

    requestMock.mockImplementation((url, options = {}) => {
      if (url === '/magtris/settings') {
        return Promise.resolve({
          settings: { phrases: [], replies: [], options: { gravityMs: 50, extraSeconds: 0 } },
        });
      }
      if (url === '/magtris/players') {
        return Promise.resolve({ players: [{ id: 8, name: 'Bob' }] });
      }
      if (url === '/magtris/matches' && options.method === 'POST') {
        return Promise.resolve({ match: pendingMatch });
      }
      if (url === '/magtris/matches') return Promise.resolve({ matches: [] });
      if (url === `/magtris/matches/${pendingMatch.id}`) {
        return Promise.resolve({ match: guestAccepted ? playingMatch : pendingMatch });
      }
      return Promise.resolve({});
    });

    const view = render(<MagtrisGame currentUser={{ id: 7 }} onBack={() => {}} />);
    const container = view.container;
    await act(async () => {
      await Promise.resolve();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Défi à deux' }));
    await waitFor(() => container.querySelectorAll('select')[1]);
    fireEvent.change(container.querySelectorAll('select')[1], { target: { value: '8' } });
    fireEvent.click(screen.getByRole('button', { name: 'Envoyer le défi' }));
    await waitFor(() => screen.queryByText('Défi envoyé'));
    expect(container.querySelector('.magtris-play--battle')).toBeNull();

    guestAccepted = true;
    await advance(2000);
    await act(async () => {
      await Promise.resolve();
    });

    expect(container.querySelector('.magtris-play--battle')).not.toBeNull();
    expect(screen.queryByText('Défi envoyé')).toBeNull();
    const calls = requestMock.mock.calls.map(
      ([url, options = {}]) => `${options.method || 'GET'} ${url}`,
    );
    expect(calls.filter((call) => call === 'GET /magtris/state')).toHaveLength(1);
    expect(calls.filter((call) => call === 'GET /magtris/settings')).toHaveLength(1);
    expect(calls.filter((call) => call === 'GET /magtris/matches')).toHaveLength(1);
    expect(calls).toContain(`GET /magtris/matches/${pendingMatch.id}`);

    view.unmount();
  });
});
