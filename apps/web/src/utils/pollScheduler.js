/**
 * Scheduler des pollings — implémentation partagée avec le client TV.
 *
 * Le module vit dans `shared/pollScheduler.js`, hors de `apps/web/src`, parce
 * que le kiosque TV le charge aussi (servi sous `/tv-client/pollScheduler.js`) :
 * un refactor du front ne doit pas pouvoir casser l'affichage TV. Ce fichier ne
 * sert qu'à garder les imports historiques (`./pollScheduler`,
 * `../utils/pollScheduler`) stables côté front.
 */
export * from '../../../../shared/pollScheduler.js';
export { default } from '../../../../shared/pollScheduler.js';
