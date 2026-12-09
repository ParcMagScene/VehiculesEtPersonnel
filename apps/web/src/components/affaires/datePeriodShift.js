/* ═══════════════════════════════════════════════════════════════
   datePeriodShift — décalage de la sélection de période (Affaires)

   Quand on navigue dans la frise (semaine / mois / année), la période
   affichée change. La sélection doit « glisser » du même pas pour rester
   dans la période active, en gardant sa durée et sa position relative.
   ═══════════════════════════════════════════════════════════════ */

const fmtISO = (d) => {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

const startOfDay = (d) => {
  const out = new Date(d);
  out.setHours(0, 0, 0, 0);
  return out;
};

/**
 * Décale une date ISO (YYYY-MM-DD) de N jours et/ou mois.
 * Le jour du mois est ramené au dernier jour du mois cible si besoin
 * (31 janvier + 1 mois → 28/29 février).
 *
 * @param {string} iso
 * @param {{ days?: number, months?: number, years?: number }} shift
 * @returns {string} date ISO, ou chaîne vide si l'entrée est vide
 */
export function shiftISODate(iso, { days = 0, months = 0, years = 0 } = {}) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return iso;

  const date = new Date(y, m - 1, d);
  if (days) date.setDate(date.getDate() + days);

  const monthDelta = months + years * 12;
  if (monthDelta) {
    const day = date.getDate();
    // Se placer au 1er avant de changer de mois : évite les débordements
    // (31 mars + 1 mois ne doit pas devenir le 1er mai).
    date.setDate(1);
    date.setMonth(date.getMonth() + monthDelta);
    const lastDay = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
    date.setDate(Math.min(day, lastDay));
  }

  return fmtISO(date);
}

/**
 * Pas de décalage entre deux ancres, selon le mode de la frise.
 * - semaine : jours (7 par cran)
 * - mois : mois calendaires
 * - année : années entières ; si l'année ne change pas (retour à
 *   aujourd'hui), pas de décalage : la sélection est déjà dans la vue.
 *
 * @param {'week'|'month'|'year'} mode
 * @param {Date} prevAnchor
 * @param {Date} nextAnchor
 * @returns {{ days?: number, months?: number, years?: number }}
 */
export function periodShift(mode, prevAnchor, nextAnchor) {
  if (!(prevAnchor instanceof Date) || !(nextAnchor instanceof Date)) return {};
  if (Number.isNaN(prevAnchor.getTime()) || Number.isNaN(nextAnchor.getTime())) return {};

  if (mode === 'week') {
    const days = Math.round(
      (startOfDay(nextAnchor).getTime() - startOfDay(prevAnchor).getTime()) / 86_400_000,
    );
    return days ? { days } : {};
  }

  const months =
    (nextAnchor.getFullYear() - prevAnchor.getFullYear()) * 12 +
    (nextAnchor.getMonth() - prevAnchor.getMonth());

  if (mode === 'month') return months ? { months } : {};

  const years = nextAnchor.getFullYear() - prevAnchor.getFullYear();
  return years ? { years } : {};
}
