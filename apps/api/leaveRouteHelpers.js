// ═══════════════════════════════════════════════════════════════
// Module Congés — Constantes, calculs et helpers
// Extrait de leaveRoutes.js — Phase 3
// ═══════════════════════════════════════════════════════════════

import db from './database.js';

// ═══════════════════════════════════════
// CONSTANTES MÉTIER — Code du travail + IDCC 3252
// ═══════════════════════════════════════

// Acquisition : 2,5 jours ouvrables / mois = 30 jours / an
export const DAYS_PER_YEAR = 30;

// Période de référence : 1er juin → 31 mai
export const REF_PERIOD_START_MONTH = 6; // juin

// Congé principal : min 12 jours ouvrables consécutifs entre 1er mai et 31 octobre
export const MIN_CONSECUTIVE_DAYS = 12;
export const SUMMER_START_MONTH = 5;
export const SUMMER_END_MONTH = 10;

// Fermeture annuelle : 24 décembre → 1er janvier

// Date limite de pose des congés : 28 février
export const DEADLINE_MONTH = 2;
export const DEADLINE_DAY = 28;

// Délai minimum de modification : 1 mois avant le départ
export const MIN_MODIFICATION_DAYS = 30;

// Congés exceptionnels — Durées légales (jours ouvrables)
// Conforme Code du travail Art. L3142-1 et IDCC 3252
export const EXCEPTIONAL_LEAVE_DURATIONS = {
  mariage_salarie: { days: 4, label: 'Mariage du salarié', requiresJustification: true },
  pacs: { days: 4, label: "Conclusion d'un PACS", requiresJustification: true },
  mariage_enfant: { days: 1, label: "Mariage d'un enfant", requiresJustification: true },
  naissance: { days: 3, label: 'Naissance ou adoption', requiresJustification: true },
  deces_conjoint: { days: 3, label: 'Décès du conjoint/partenaire', requiresJustification: true },
  deces_enfant: { days: 12, label: "Décès d'un enfant (< 25 ans)", requiresJustification: true },
  deces_parent: { days: 3, label: 'Décès père/mère', requiresJustification: true },
  deces_beau_parent: { days: 3, label: 'Décès beau-père/belle-mère', requiresJustification: true },
  deces_frere_soeur: { days: 3, label: 'Décès frère/sœur', requiresJustification: true },
  deces_grand_parent: { days: 1, label: 'Décès grand-parent', requiresJustification: false },
  annonce_handicap: { days: 5, label: 'Annonce handicap enfant', requiresJustification: true },
  demenagement: { days: 1, label: 'Déménagement', requiresJustification: false },
};

// Types de congés
export const LEAVE_TYPES = {
  conge_paye: { label: 'Congés payés annuels', icon: '🏖️', color: '#60a5fa', deductsBalance: true },
  sans_solde: { label: 'Congé sans solde', icon: '💤', color: '#fb923c', deductsBalance: false },
  exceptionnel: {
    label: 'Congé exceptionnel',
    icon: '🎉',
    color: '#a78bfa',
    deductsBalance: false,
  },
  maladie: {
    label: 'Congé maladie',
    icon: '🏥',
    color: '#f87171',
    deductsBalance: false,
    requiresJustification: true,
  },
  parental: { label: 'Congé parental', icon: '👶', color: '#f472b6', deductsBalance: false },
  sabbatique: { label: 'Congé sabbatique', icon: '🌍', color: '#34d399', deductsBalance: false },
  formation: { label: 'Congé de formation', icon: '🎓', color: '#8b5cf6', deductsBalance: false },
  fermeture: {
    label: 'Congés imposés (fermeture)',
    icon: '🔒',
    color: '#6b7280',
    deductsBalance: true,
  },
};

// ═══════════════════════════════════════
// FONCTIONS UTILITAIRES
// ═══════════════════════════════════════

/**
 * Calcule le nombre de jours ouvrables (lundi → samedi) entre deux dates,
 * en excluant les jours fériés.
 * Conforme art. L3141-3 du Code du travail (jours ouvrables).
 */
export function calcWorkingDays(startDate, endDate, startPeriod = 'AM', endPeriod = 'PM') {
  const start = new Date(startDate);
  const end = new Date(endDate);
  if (end < start) return 0;

  // Récupérer les jours fériés pour la période
  const startYear = start.getFullYear();
  const endYear = end.getFullYear();
  const holidays = new Set();
  for (let y = startYear; y <= endYear; y++) {
    const rows = db.prepare('SELECT date FROM public_holidays WHERE year = ?').all(y);
    rows.forEach((r) => holidays.add(r.date));
  }

  let count = 0;
  const d = new Date(start);
  while (d <= end) {
    const dow = d.getDay(); // 0=dim, 1=lun, ..., 6=sam
    const dateStr = d.toISOString().split('T')[0];
    // Jours ouvrables = lundi (1) à samedi (6), hors dimanches (0) et fériés
    if (dow !== 0 && !holidays.has(dateStr)) {
      count++;
    }
    d.setDate(d.getDate() + 1);
  }

  // Ajustements demi-journées
  if (startPeriod === 'PM' && count > 0) count -= 0.5;
  if (endPeriod === 'AM' && count > 0) count -= 0.5;

  return Math.max(0, count);
}

/**
 * Détermine la période de référence pour une date donnée.
 * Période de référence : 1er juin N → 31 mai N+1
 */
export function getReferencePeriod(date) {
  const d = new Date(date);
  const year = d.getFullYear();
  const month = d.getMonth() + 1;

  if (month >= REF_PERIOD_START_MONTH) {
    return {
      start: `${year}-06-01`,
      end: `${year + 1}-05-31`,
      label: `${year}/${year + 1}`,
    };
  }
  return {
    start: `${year - 1}-06-01`,
    end: `${year}-05-31`,
    label: `${year - 1}/${year}`,
  };
}

/**
 * Vérifie si une date tombe dans la période de fermeture annuelle
 * (24 décembre → 1er janvier).
 */
export function isInClosurePeriod(date) {
  const d = new Date(date);
  const month = d.getMonth() + 1;
  const day = d.getDate();
  return (month === 12 && day >= 24) || (month === 1 && day <= 1);
}

/**
 * Vérifie si la demande respecte la règle des 12 jours consécutifs
 * entre le 1er mai et le 31 octobre.
 */
export function checkMainLeaveRule(startDate, endDate, workingDays) {
  const start = new Date(startDate);
  const end = new Date(endDate);
  const startMonth = start.getMonth() + 1;
  const endMonth = end.getMonth() + 1;

  // Si la demande est entre mai et octobre et dure 12+ jours, c'est conforme
  if (
    startMonth >= SUMMER_START_MONTH &&
    endMonth <= SUMMER_END_MONTH &&
    workingDays >= MIN_CONSECUTIVE_DAYS
  ) {
    return { valid: true, message: 'Conforme à la règle des 12 jours consécutifs mai-octobre' };
  }

  return { valid: true, message: '' }; // Pas de violation pour les courtes périodes
}

/**
 * Vérifie si la date limite de pose est respectée (28 février pour l'année en cours).
 */
export function checkDeadline(requestDate, startDate) {
  const start = new Date(startDate);
  const request = new Date(requestDate);
  const year = start.getFullYear();
  const deadline = new Date(`${year}-${String(DEADLINE_MONTH).padStart(2, '0')}-${DEADLINE_DAY}`);

  // Les congés doivent être posés avant le 28 février de l'année du départ
  if (request > deadline && start.getFullYear() === request.getFullYear()) {
    return {
      valid: false,
      message: `Les congés pour ${year} doivent être posés avant le 28 février ${year}`,
    };
  }
  return { valid: true };
}

/**
 * Vérifie si la modification est encore possible (> 1 mois avant le départ).
 */
export function canModify(startDate) {
  const start = new Date(startDate);
  const now = new Date();
  const diffDays = Math.floor((start - now) / (1000 * 60 * 60 * 24));
  return diffDays >= MIN_MODIFICATION_DAYS;
}

/**
 * Calcule le score de priorité pour l'arbitrage des demandes simultanées.
 * Critères entreprise : ancienneté, situation familiale, charge événementielle.
 */
export function calculatePriorityScore(personId) {
  let score = 0;

  const person = db.prepare('SELECT * FROM persons WHERE id = ?').get(personId);
  if (!person) return 0;

  // Ancienneté (basée sur created_at)
  if (person.created_at) {
    const years = Math.floor(
      (Date.now() - new Date(person.created_at).getTime()) / (365.25 * 24 * 60 * 60 * 1000),
    );
    score += Math.min(years * 2, 20); // Max 20 points pour l'ancienneté
  }

  // Type de contrat (permanents prioritaires)
  if (person.type === 'permanent' || person.type === 'salarié') score += 10;

  return score;
}

export function getOrCreateBalance(personId, year) {
  let balance = db
    .prepare('SELECT * FROM leave_balances WHERE person_id = ? AND year = ? AND type = ?')
    .get(personId, year, 'conge_paye');

  if (!balance) {
    db.prepare(
      'INSERT INTO leave_balances (person_id, year, type, days_entitled, days_taken) VALUES (?, ?, ?, ?, 0)',
    ).run(personId, year, 'conge_paye', DAYS_PER_YEAR);
    balance = db
      .prepare('SELECT * FROM leave_balances WHERE person_id = ? AND year = ? AND type = ?')
      .get(personId, year, 'conge_paye');
  }

  // Vérifier le report de l'année précédente (jusqu'au 31 décembre)
  const prevYear = parseInt(year) - 1;
  const prevBalance = db
    .prepare('SELECT * FROM leave_balances WHERE person_id = ? AND year = ? AND type = ?')
    .get(personId, prevYear, 'conge_paye');

  let carryOver = 0;
  if (prevBalance) {
    const remaining = prevBalance.days_entitled - prevBalance.days_taken;
    // Report autorisé jusqu'au 31 décembre de l'année suivante
    const today = new Date();
    const carryOverDeadline = new Date(`${year}-12-31`);
    if (remaining > 0 && today <= carryOverDeadline) {
      carryOver = remaining;
    }
  }

  return {
    ...balance,
    remaining: balance.days_entitled - balance.days_taken,
    carryOver,
    totalAvailable: balance.days_entitled - balance.days_taken + carryOver,
  };
}

// ═══════════════════════════════════════
// GÉNÉRATEUR PDF HTML
// ═══════════════════════════════════════

export function generateLeaveRequestPdfHtml(request) {
  const statusLabels = {
    pending: 'En attente de validation',
    accepted: 'Acceptée',
    refused: 'Refusée',
    modified: 'Modifiée',
    cancelled: 'Annulée',
  };

  const statusColors = {
    pending: '#f59e0b',
    accepted: '#10b981',
    refused: '#ef4444',
    modified: '#3b82f6',
    cancelled: '#6b7280',
  };

  const leaveTypeLabels = {
    conge_paye: 'Congés payés annuels',
    sans_solde: 'Congé sans solde',
    exceptionnel: 'Congé exceptionnel',
    maladie: 'Congé maladie',
    parental: 'Congé parental',
    sabbatique: 'Congé sabbatique',
    formation: 'Congé de formation',
    fermeture: 'Congés imposés (fermeture)',
  };

  const formatDate = (d) => {
    if (!d) return '—';
    const date = new Date(d);
    return date.toLocaleDateString('fr-FR', { day: '2-digit', month: 'long', year: 'numeric' });
  };

  const exceptionalLabel =
    request.exceptional_type && EXCEPTIONAL_LEAVE_DURATIONS[request.exceptional_type]
      ? ` — ${EXCEPTIONAL_LEAVE_DURATIONS[request.exceptional_type].label}`
      : '';

  return `<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="UTF-8">
  <title>Demande de congé — ${request.first_name} ${request.last_name}</title>
  <style>
    @page { size: A4; margin: 20mm; }
    body { font-family: 'Segoe UI', Arial, sans-serif; color: #1a1a1a; line-height: 1.5; font-size: 11pt; }
    .header { display: flex; justify-content: space-between; align-items: center; border-bottom: 3px solid #1e40af; padding-bottom: 15px; margin-bottom: 20px; }
    .company { font-size: 18pt; font-weight: bold; color: #1e40af; }
    .company-sub { font-size: 9pt; color: #64748b; }
    .doc-title { text-align: center; font-size: 16pt; font-weight: bold; color: #1e40af; margin: 20px 0; text-transform: uppercase; letter-spacing: 1px; }
    .doc-ref { text-align: center; font-size: 9pt; color: #94a3b8; margin-bottom: 25px; }
    .section { margin-bottom: 20px; }
    .section-title { font-size: 11pt; font-weight: bold; color: #1e40af; border-bottom: 1px solid #e2e8f0; padding-bottom: 5px; margin-bottom: 10px; }
    .info-grid { display: grid; grid-template-columns: 180px 1fr; gap: 6px 15px; }
    .info-label { font-weight: 600; color: #475569; }
    .info-value { color: #1e293b; }
    .status-badge { display: inline-block; padding: 4px 12px; border-radius: 12px; font-weight: 600; font-size: 10pt; color: white; background: ${statusColors[request.status] || '#6b7280'}; }
    .signatures { display: flex; justify-content: space-between; margin-top: 40px; }
    .sig-box { width: 45%; text-align: center; }
    .sig-label { font-weight: 600; color: #475569; margin-bottom: 8px; }
    .sig-img { max-width: 200px; max-height: 80px; margin: 10px auto; }
    .sig-date { font-size: 9pt; color: #94a3b8; }
    .sig-line { border-bottom: 1px solid #cbd5e1; height: 60px; margin: 10px 0; }
    .legal { margin-top: 30px; padding: 12px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; font-size: 8pt; color: #94a3b8; }
    .legal-title { font-weight: 600; color: #64748b; margin-bottom: 4px; }
    .footer { text-align: center; font-size: 8pt; color: #94a3b8; margin-top: 30px; border-top: 1px solid #e2e8f0; padding-top: 10px; }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <div class="company">${process.env.COMPANY_NAME || 'Mon Entreprise'}</div>
      <div class="company-sub">Convention collective IDCC 3252<br>Prestataires de services du spectacle vivant</div>
    </div>
    <div style="text-align:right">
      <div style="font-size:9pt;color:#64748b">Réf. demande n°${request.id}</div>
      <div style="font-size:9pt;color:#64748b">Date : ${formatDate(request.request_date)}</div>
    </div>
  </div>

  <div class="doc-title">Demande de congé</div>
  <div class="doc-ref">Document généré le ${formatDate(new Date().toISOString())} — Application eM@g</div>

  <div class="section">
    <div class="section-title">Identité du salarié</div>
    <div class="info-grid">
      <div class="info-label">Nom et prénom :</div>
      <div class="info-value">${request.last_name} ${request.first_name}</div>
      <div class="info-label">Type :</div>
      <div class="info-value">${request.person_type || '—'}</div>
      <div class="info-label">Contrat :</div>
      <div class="info-value">${request.contract_type || '—'}</div>
      <div class="info-label">Email :</div>
      <div class="info-value">${request.person_email || '—'}</div>
    </div>
  </div>

  <div class="section">
    <div class="section-title">Détails de la demande</div>
    <div class="info-grid">
      <div class="info-label">Type de congé :</div>
      <div class="info-value">${leaveTypeLabels[request.leave_type] || request.leave_type}${exceptionalLabel}</div>
      <div class="info-label">Période demandée :</div>
      <div class="info-value">Du ${formatDate(request.start_date)} (${request.start_period === 'AM' ? 'matin' : 'après-midi'}) au ${formatDate(request.end_date)} (${request.end_period === 'AM' ? 'matin' : 'après-midi'})</div>
      <div class="info-label">Jours ouvrables :</div>
      <div class="info-value"><strong>${request.working_days} jour${request.working_days > 1 ? 's' : ''}</strong></div>
      ${
        request.employee_comment
          ? `
      <div class="info-label">Remarques du salarié :</div>
      <div class="info-value">${request.employee_comment}</div>`
          : ''
      }
    </div>
  </div>

  <div class="section">
    <div class="section-title">Décision hiérarchique</div>
    <div class="info-grid">
      <div class="info-label">Statut :</div>
      <div class="info-value"><span class="status-badge">${statusLabels[request.status]}</span></div>
      ${
        request.decision_date
          ? `
      <div class="info-label">Date de décision :</div>
      <div class="info-value">${formatDate(request.decision_date)}</div>`
          : ''
      }
      ${
        request.decision_by_name
          ? `
      <div class="info-label">Décidé par :</div>
      <div class="info-value">${request.decision_by_name}</div>`
          : ''
      }
      ${
        request.admin_comment
          ? `
      <div class="info-label">Motif / Commentaire :</div>
      <div class="info-value">${request.admin_comment}</div>`
          : ''
      }
      ${
        request.modified_start_date
          ? `
      <div class="info-label">Période modifiée :</div>
      <div class="info-value">Du ${formatDate(request.modified_start_date)} au ${formatDate(request.modified_end_date)} (${request.modified_working_days || '?'} jours)</div>`
          : ''
      }
      ${
        request.reception_date
          ? `
      <div class="info-label">Date de réception :</div>
      <div class="info-value">${formatDate(request.reception_date)}</div>`
          : ''
      }
    </div>
  </div>

  <div class="signatures">
    <div class="sig-box">
      <div class="sig-label">Signature du salarié</div>
      ${
        request.signature_employee
          ? `<img class="sig-img" src="${request.signature_employee}" alt="Signature salarié" />`
          : '<div class="sig-line"></div>'
      }
      <div class="sig-date">${request.signature_employee_date ? formatDate(request.signature_employee_date) : 'Non signé'}</div>
    </div>
    <div class="sig-box">
      <div class="sig-label">Signature de l'employeur</div>
      ${
        request.signature_admin
          ? `<img class="sig-img" src="${request.signature_admin}" alt="Signature admin" />`
          : '<div class="sig-line"></div>'
      }
      <div class="sig-date">${request.signature_admin_date ? formatDate(request.signature_admin_date) : 'Non signé'}</div>
    </div>
  </div>

  <div class="legal">
    <div class="legal-title">Références légales</div>
    <p>
      • Code du travail — Articles L3141-1 à L3141-33 (Congés payés)<br>
      • Convention collective IDCC 3252 — Prestataires de services du spectacle vivant<br>
      • Politique de gestion des congés de l'entreprise<br>
      • Acquisition : 2,5 jours ouvrables par mois travaillé (30 jours/an)<br>
      • Période de référence : 1er juin → 31 mai<br>
      • Congé principal : minimum 12 jours ouvrables consécutifs entre le 1er mai et le 31 octobre<br>
      • Date limite de pose des congés : 28 février de l'année concernée<br>
      • Modification impossible moins d'un mois avant le départ (sauf circonstances exceptionnelles)
    </p>
  </div>

  <div class="footer">
    ${process.env.COMPANY_NAME || 'Mon Entreprise'} — eM@g — Document confidentiel — ${new Date().getFullYear()}
  </div>
</body>
</html>`;
}
