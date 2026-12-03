const AFFAIRE_TYPE_COLORS = {
  Prestation: '#3b82f6',
  Location: '#f59e0b',
  Installation: '#10b981',
  Vente: '#8b5cf6',
  'Tournée': '#ec4899',
};

function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

export function getPersonnelBadge(personnel = '') {
  const name = String(personnel || '').trim();
  if (!name) return '';

  return `<div class="col-personnel" title="${escapeHtml(name)}"><svg class="tv-personnel-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="12" cy="7" r="4" fill="currentColor"/><path d="M4 21v-2a8 8 0 0 1 16 0v2H4Z" fill="currentColor"/></svg><span>${escapeHtml(name)}</span></div>`;
}

export function getEventBadges({
  section,
  affaireNum = '',
  affaireType = '',
  reservationVehicleReg = '',
  reservationVehicles,
}) {
  const hasVehicleList = Array.isArray(reservationVehicles);
  const vehicles = hasVehicleList
    ? reservationVehicles
        .map((vehicle) => ({
          name: String(vehicle?.name || '').trim(),
          registration: String(vehicle?.registration || '').trim(),
        }))
        .filter((vehicle) => vehicle.name || vehicle.registration)
    : [];
  const prettyVehicleReg = String(reservationVehicleReg || '').trim();
  const vehicleBadges = hasVehicleList
    ? vehicles
        .map((vehicle) => {
          const label = [vehicle.registration, vehicle.name].filter(Boolean).join(' · ');
          const title = [vehicle.name, vehicle.registration].filter(Boolean).join(' · ');
          return `<span class="tv-vehicle-badge" title="${escapeHtml(title)}">${escapeHtml(label)}</span>`;
        })
        .join('')
    : prettyVehicleReg
      ? `<span class="tv-vehicle-badge" title="${escapeHtml(prettyVehicleReg)}">${escapeHtml(prettyVehicleReg)}</span>`
      : '';
  const vehicleBadge = ['chargement', 'courses'].includes(section) ? vehicleBadges : '';

  const badgeColor = AFFAIRE_TYPE_COLORS[affaireType] || '#3b82f6';
  const affaireBadge = affaireNum
    ? `<span class="tv-affaire-badge" style="--badge-color:${badgeColor}">${escapeHtml(affaireNum)}</span>`
    : '';

  return { vehicleBadge, affaireBadge };
}

if (typeof window !== 'undefined') {
  window.getEventBadges = getEventBadges;
}

if (typeof globalThis !== 'undefined') {
  globalThis.getEventBadges = getEventBadges;
}
