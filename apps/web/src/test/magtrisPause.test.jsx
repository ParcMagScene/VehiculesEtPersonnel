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

const tick = () => advance(10);

const waitFor = async (find, maxSteps = 600) => {
  for (let step = 0; step < maxSteps && !find(); step += 1) {
    await tick();
  }
  expect(find()).not.toBeNull();
};

const duelMatch = {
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

const renderGame = async () => {
  const view = render(<MagtrisGame currentUser={{ id: 7 }} onBack={() => {}} />);
  await act(async () => {
    await Promise.resolve();
  });
  return view;
};

const openSolo = async () => {
  const view = await renderGame();
  fireEvent.click(screen.getByRole('button', { name: 'Jouer' }));
  return view;
};

const openDuel = async () => {
  const view = await renderGame();
  const container = view.container;
  fireEvent.click(screen.getByRole('button', { name: 'Défi à deux' }));
  await waitFor(() => container.querySelectorAll('select')[1]);
  fireEvent.change(container.querySelectorAll('select')[1], { target: { value: '8' } });
  fireEvent.click(screen.getByRole('button', { name: 'Envoyer le défi' }));
  await waitFor(() => screen.queryByText('Défi envoyé'));
  await advance(2000);
  await act(async () => {
    await Promise.resolve();
  });
  expect(container.querySelector('.magtris-play--battle')).not.toBeNull();
  return view;
};

const quaiReady = (container) => {
  const items = [...container.querySelectorAll('.magtris-quai-item')];
  return items.length === 3 && items.every((item) => !item.disabled) ? items : null;
};

const chooseQuai = (container) => {
  const items = quaiReady(container);
  expect(items).not.toBeNull();
  fireEvent.click(items[0]);
};

describe('MagtrisGame — minuteurs en pause', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    requestMock.mockReset();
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
        return Promise.resolve({ match: duelMatch });
      }
      if (url === '/magtris/matches') return Promise.resolve({ matches: [] });
      if (url === `/magtris/matches/${duelMatch.id}`) {
        return Promise.resolve({ match: { ...duelMatch, status: 'playing' } });
      }
      return Promise.resolve({});
    });
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('fige le quai pendant la pause puis reprend avec le temps restant', async () => {
    const view = await openSolo();
    const container = view.container;
    const pending = () => container.querySelectorAll('.magtris-quai-item.is-pending');
    expect(pending()).toHaveLength(3);

    await advance(100);
    fireEvent.click(screen.getByRole('button', { name: 'Mettre en pause' }));
    await advance(5000);
    expect(pending()).toHaveLength(3);

    fireEvent.click(screen.getByRole('button', { name: 'Reprendre la partie' }));
    await advance(79);
    expect(pending()).toHaveLength(3);
    await advance(1);
    expect(pending()).toHaveLength(2);

    view.unmount();
  });

  it('fige le retour du poussoir pendant la pause', async () => {
    const view = await openSolo();
    const container = view.container;
    await waitFor(() => quaiReady(container));

    chooseQuai(container);
    fireEvent.click(screen.getByRole('button', { name: 'Pousser' }));
    const findPusher = () => container.querySelector('.magtris-pusher--return');
    await waitFor(findPusher);

    fireEvent.click(screen.getByRole('button', { name: 'Mettre en pause' }));
    await advance(5000);
    expect(findPusher()).not.toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Reprendre la partie' }));
    await advance(500);
    expect(findPusher()).toBeNull();

    view.unmount();
  });

  it('fige la gerbe de sang pendant la pause', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.05);
    const view = await openSolo();
    const container = view.container;
    await waitFor(() => quaiReady(container));

    chooseQuai(container);
    fireEvent.click(screen.getByRole('button', { name: 'Pousser' }));
    await waitFor(() => container.querySelector('.magtris-pusher--return'));
    await waitFor(() => quaiReady(container));
    // Le technicien seul entre et se pose au fond dans la colonne 0.
    await advance(500);

    chooseQuai(container);
    fireEvent.click(screen.getByRole('button', { name: 'Gauche' }));
    fireEvent.click(screen.getByRole('button', { name: 'Gauche' }));
    fireEvent.click(screen.getByRole('button', { name: 'Pousser' }));
    const findBurst = () => container.querySelector('.magtris-gore-burst-figure');
    await waitFor(findBurst);
    await advance(100);

    fireEvent.click(screen.getByRole('button', { name: 'Mettre en pause' }));
    await advance(5000);
    expect(findBurst()).not.toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Reprendre la partie' }));
    await advance(2000);
    expect(findBurst()).toBeNull();

    view.unmount();
  });
  it.each(['p', 'Escape'])(
    'ignore %s apres la pause unique du duel sans figer les minuteurs',
    async (key) => {
      const view = await openDuel();
      const container = view.container;
      const pending = () => container.querySelectorAll('.magtris-quai-item.is-pending');
      expect(pending()).toHaveLength(3);

      await advance(100);
      fireEvent.click(screen.getByRole('button', { name: 'Mettre en pause' }));
      expect(screen.getByRole('dialog', { name: 'Partie en pause' })).toBeInTheDocument();
      await advance(1000);
      expect(pending()).toHaveLength(3);

      fireEvent.click(screen.getByRole('button', { name: 'Reprendre la partie' }));
      fireEvent.keyDown(window, { key });
      expect(screen.queryByRole('dialog', { name: 'Partie en pause' })).toBeNull();
      expect(screen.getByRole('button', { name: 'Pause déjà utilisée' })).toBeDisabled();

      await advance(80);
      expect(pending()).toHaveLength(2);

      view.unmount();
    },
  );
});
