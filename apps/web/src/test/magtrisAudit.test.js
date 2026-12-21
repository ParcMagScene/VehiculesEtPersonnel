// Tests — audit Magtris : clavier, accessibilité, animations, code mort.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { cargoAriaLabel, keyboardActionFor, quaiItemLabel } from '../utils/magtris';
import { GAME_SOUND_TYPES, SOUND_TYPES } from '../utils/notificationSound';

const keyEvent = (key, extra = {}) => ({
  key,
  preventDefault() {},
  ...extra,
});

const keyTarget = (tagName, extra = {}) => {
  const target = { tagName, ...extra };
  target.closest = (selector) => (selector.includes('button') ? target : null);
  return target;
};

const css = readFileSync(resolve(process.cwd(), 'src/components/mobile/MagtrisGame.css'), 'utf8');

describe('magtris — clavier', () => {
  it('associe les touches de jeu aux actions', () => {
    expect(keyboardActionFor(keyEvent('ArrowLeft'))).toBe('left');
    expect(keyboardActionFor(keyEvent('ArrowRight'))).toBe('right');
    expect(keyboardActionFor(keyEvent('ArrowUp'))).toBe('rotate');
    expect(keyboardActionFor(keyEvent('ArrowDown'))).toBe('push');
    expect(keyboardActionFor(keyEvent(' '))).toBe('push');
    expect(keyboardActionFor(keyEvent('Spacebar'))).toBe('push');
  });

  it('laisse la pause a Echap et a la touche P', () => {
    expect(keyboardActionFor(keyEvent('Escape'))).toBe('toggle-pause');
    expect(keyboardActionFor(keyEvent('p'))).toBe('toggle-pause');
    expect(keyboardActionFor(keyEvent('P'))).toBe('toggle-pause');
  });

  it('ignore les champs de saisie et le contenu editable', () => {
    expect(keyboardActionFor(keyEvent('ArrowLeft', { target: keyTarget('INPUT') }))).toBeNull();
    expect(keyboardActionFor(keyEvent(' ', { target: keyTarget('TEXTAREA') }))).toBeNull();
    expect(keyboardActionFor(keyEvent('ArrowUp', { target: keyTarget('SELECT') }))).toBeNull();
    expect(
      keyboardActionFor(keyEvent(' ', { target: keyTarget('DIV', { isContentEditable: true }) })),
    ).toBeNull();
  });

  it('laisse Espace activer un bouton focalise mais garde les fleches', () => {
    const button = keyTarget('BUTTON');
    expect(keyboardActionFor(keyEvent(' ', { target: button }))).toBeNull();
    expect(keyboardActionFor(keyEvent('Enter', { target: button }))).toBeNull();
    expect(keyboardActionFor(keyEvent('ArrowLeft', { target: button }))).toBe('left');
  });

  it('ignore modificateurs, repetitions et evenements deja traites', () => {
    expect(keyboardActionFor(keyEvent('ArrowLeft', { ctrlKey: true }))).toBeNull();
    expect(keyboardActionFor(keyEvent('ArrowLeft', { metaKey: true }))).toBeNull();
    expect(keyboardActionFor(keyEvent('ArrowLeft', { altKey: true }))).toBeNull();
    expect(keyboardActionFor(keyEvent('ArrowDown', { repeat: true }))).toBeNull();
    expect(keyboardActionFor(keyEvent('ArrowUp', { repeat: true }))).toBeNull();
    expect(keyboardActionFor(keyEvent('ArrowDown', { defaultPrevented: true }))).toBeNull();
    expect(keyboardActionFor(null)).toBeNull();
  });
});

describe('magtris — accessibilite', () => {
  it('donne un libelle clair aux elements du quai', () => {
    expect(quaiItemLabel({ kind: 'case', label: 'Flight-case S' })).toBe('Charger Flight-case S');
    expect(quaiItemLabel({ kind: 'worker', label: 'Technicien coincé' })).toBe(
      'Pousser le technicien coincé dans le camion',
    );
    expect(quaiItemLabel(null)).toBe('Charger un élément');
  });

  it('decrit le chargement pour les lecteurs d ecran', () => {
    expect(cargoAriaLabel({ rowsLoaded: 1, target: 6, score: 35 })).toBe(
      'Espace de chargement : 1 ligne sur 6, score 35 points',
    );
    expect(cargoAriaLabel({ rowsLoaded: 0, target: 6, score: 0 })).toBe(
      'Espace de chargement : 0 lignes sur 6, score 0 points',
    );
    expect(cargoAriaLabel()).toBe('Espace de chargement : 0 lignes sur 0, score 0 points');
  });
});

describe('magtris — animations', () => {
  it('fige toutes les animations quand la partie est en pause', () => {
    expect(css).toMatch(
      /\.magtris-play\.is-paused[\s\S]*?animation-play-state:\s*paused !important/,
    );
    expect(css).toContain('magtris-pusher-return-move');
  });

  it('desactive animations et transitions en mouvement reduit', () => {
    const media = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'));
    expect(media).toContain('animation: none !important;');
    expect(media).toContain('transition: none !important;');
    expect(media).toContain('.magtris *');
  });

  it('ne garde plus de bloc de styles gore duplique', () => {
    expect(css.match(/Techniciens écrasés : sang/g) || []).toHaveLength(1);
    expect(css.match(/@keyframes magtris-gore-cry/g) || []).toHaveLength(1);
    expect(css.match(/@keyframes magtris-gore-pop/g) || []).toHaveLength(1);
  });
});

describe('magtris — sons', () => {
  it('fournit des sons dedies aux actions et aux resultats', () => {
    expect(GAME_SOUND_TYPES).toEqual(
      expect.arrayContaining([
        'select',
        'move',
        'rotate',
        'push',
        'lock',
        'line',
        'combo',
        'quad',
        'victory',
        'defeat',
        'start',
        'pause',
        'resume',
        'tick',
        'opponent',
      ]),
    );
  });

  it('ne melange pas les sons du jeu avec les sons de notification', () => {
    expect(SOUND_TYPES).not.toContain('victory');
    expect(SOUND_TYPES).not.toContain('scream');
  });
});
