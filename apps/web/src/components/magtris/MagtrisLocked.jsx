// ═══════════════════════════════════════════════════════════════════
// MagtrisLocked.jsx — jeu fermé : message commun au bureau et au mobile
// ═══════════════════════════════════════════════════════════════════
// Affiché quand un non-admin ouvre le jeu alors que les paramètres le
// réservent aux administrateurs.

import './MagtrisLocked.css';

import { Lock } from 'lucide-react';

import { Button } from '@/design-system';

function MagtrisLocked({ onBack, backLabel = 'Retour' }) {
  return (
    <div className="magtris-locked">
      <Lock size={32} />
      <h2>Jeu Magtris</h2>
      <p>
        Ce jeu est réservé aux administrateurs. Un administrateur peut l’ouvrir à tous depuis les
        paramètres d’eMag.
      </p>
      <Button onClick={onBack}>{backLabel}</Button>
    </div>
  );
}

export default MagtrisLocked;
