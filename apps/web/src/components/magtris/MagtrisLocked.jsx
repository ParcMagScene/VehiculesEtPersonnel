// ═══════════════════════════════════════════════════════════════════
// MagtrisLocked.jsx — jeu fermé : message clair au lieu du jeu
// ═══════════════════════════════════════════════════════════════════
// Affiché quand un non-admin ouvre ?module=magtris alors que les
// paramètres réservent le jeu aux administrateurs.

import './MagtrisLocked.css';

import { Lock } from 'lucide-react';

import { Button } from '@/design-system';

function MagtrisLocked({ onBack }) {
  return (
    <div className="magtris-locked">
      <Lock size={32} />
      <h2>Jeu Magtris</h2>
      <p>
        Ce jeu est réservé aux administrateurs. Un administrateur peut l’ouvrir à tous depuis les
        paramètres d’eMag.
      </p>
      <Button onClick={onBack}>Retour aux véhicules</Button>
    </div>
  );
}

export default MagtrisLocked;
