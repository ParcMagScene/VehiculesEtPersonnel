/**
 * Garde-fou du scheduler servi au kiosque TV.
 *
 * La route `/tv-client/pollScheduler.js` renvoie un fichier **tel quel** au
 * navigateur du kiosque, qui n'a ni bundler ni résolution de modules en dehors
 * de `/tv-client` : un réexport relatif (ou un import) y produit un 404
 * silencieux, `main.js` ne s'exécute pas et le kiosque reste blanc — le défaut
 * rencontré le 8 décembre en déplaçant le module hors de `apps/web/src`.
 *
 * Ces tests vérifient que le fichier servi est autonome et que la route sert
 * bien celui-là, et pas le fichier du front.
 */

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const SHARED_FILE = resolve(REPO_ROOT, 'shared/pollScheduler.js');
const WEB_WRAPPER = resolve(REPO_ROOT, 'apps/web/src/utils/pollScheduler.js');
const SERVER = resolve(REPO_ROOT, 'apps/api/server.js');

describe('scheduler servi sous /tv-client/pollScheduler.js', () => {
  it('le fichier servi est autonome : ni réexport, ni import', () => {
    const source = readFileSync(SHARED_FILE, 'utf8');

    expect(source).not.toMatch(/^\s*export\s+\*\s+from/m);
    expect(source).not.toMatch(/^\s*export\s*\{[^}]*\}\s*from/m);
    expect(source).not.toMatch(/\bfrom\s+['"]/);
    expect(source).not.toMatch(/\bimport\s*\(/);
    expect(source).toMatch(/export function registerPoll\b/);
    expect(source).toMatch(/export function getPollSchedulerState\b/);
  });

  it('s’importe et expose son API sans bundler', async () => {
    const mod = await import('../../../../shared/pollScheduler.js');

    expect(typeof mod.registerPoll).toBe('function');
    expect(typeof mod.getPollSchedulerState).toBe('function');
  });

  it('la route TV sert le module partagé, jamais le fichier du front', () => {
    const server = readFileSync(SERVER, 'utf8');
    const route = server.match(/app\.get\('\/tv-client\/pollScheduler\.js'[\s\S]*?\n\}\);/);

    expect(route).not.toBeNull();
    expect(route[0]).toContain("'shared', 'pollScheduler.js'");
    expect(route[0]).not.toMatch(/'web'/);
  });

  it('le fichier du front est un réexport, donc inutilisable comme fichier servi', () => {
    const wrapper = readFileSync(WEB_WRAPPER, 'utf8');

    expect(wrapper).toMatch(/export \* from '\.\.\/\.\.\/\.\.\/\.\.\/shared\/pollScheduler\.js'/);
    expect(wrapper).not.toMatch(/export function registerPoll\b/);
  });
});
