// ═══════════════════════════════════════════════════════════════
// Module Annuaire — Helpers partagés (validation, normalisation,
// recherche paginée). Extrait de annuaireRoutes.js.
// ═══════════════════════════════════════════════════════════════

/** Normalise un numéro de téléphone français (supprime espaces/points/tirets, ajoute 0 initial) */
export function normalizePhone(phone) {
  if (!phone) return phone;
  let cleaned = phone.replace(/[\s.\-()]/g, '');
  // Si 9 chiffres sans le 0 initial (ex: 612345678)
  if (/^\d{9}$/.test(cleaned)) cleaned = '0' + cleaned;
  // Si format international +33
  if (/^\+33\d{9}$/.test(cleaned)) cleaned = '0' + cleaned.slice(3);
  return cleaned;
}

/** Valide un numéro SIRET (14 chiffres, algorithme de Luhn) */
function validateSiret(siret) {
  if (!siret) return { valid: true };
  const cleaned = siret.replace(/\s/g, '');
  if (!/^\d{14}$/.test(cleaned))
    return { valid: false, error: 'Le SIRET doit contenir 14 chiffres' };
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    let digit = parseInt(cleaned[i], 10);
    if (i % 2 === 0) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
  }
  if (sum % 10 !== 0) return { valid: false, error: 'SIRET invalide (clé de contrôle incorrecte)' };
  return { valid: true, cleaned };
}

/** Valide un numéro TVA intracommunautaire français */
function validateTvaIntra(tva) {
  if (!tva) return { valid: true };
  const cleaned = tva.replace(/\s/g, '').toUpperCase();
  if (!/^FR\d{11}$/.test(cleaned))
    return {
      valid: false,
      error: 'TVA intra. doit être au format FRXXXXXXXXXXX (FR + 11 chiffres)',
    };
  return { valid: true, cleaned };
}

/** Applique la normalisation téléphone + validation SIRET/TVA sur un body entité */
export function sanitizeEntityBody(body) {
  const errors = [];
  if (body.phone) body.phone = normalizePhone(body.phone);
  if (body.phone2) body.phone2 = normalizePhone(body.phone2);
  if (body.siret) {
    const v = validateSiret(body.siret);
    if (!v.valid) errors.push(v.error);
    else if (v.cleaned) body.siret = v.cleaned;
  }
  if (body.tva_intra) {
    const v = validateTvaIntra(body.tva_intra);
    if (!v.valid) errors.push(v.error);
    else if (v.cleaned) body.tva_intra = v.cleaned;
  }
  return errors;
}

export function buildSearchQuery(baseTable, searchFields, req) {
  const { search, page = 1, limit = 50, sort = 'name', order = 'ASC', ...filters } = req.query;
  const params = [];
  const conditions = [];

  if (search) {
    const searchConditions = searchFields.map((f) => `${f} LIKE ?`);
    conditions.push(`(${searchConditions.join(' OR ')})`);
    searchFields.forEach(() => params.push(`%${search}%`));
  }

  // Generic filters — whitelist pour éviter l'injection SQL via les clés de query
  const allowedFilters = [
    'type',
    'activity_sector',
    'is_active',
    'client_id',
    'supplier_id',
    'prestataire_id',
    'legal_structure',
    'country',
  ];
  for (const [key, value] of Object.entries(filters)) {
    if (allowedFilters.includes(key) && value !== undefined && value !== '') {
      conditions.push(`${key} = ?`);
      params.push(value);
    }
  }

  const where = conditions.length ? ' WHERE ' + conditions.join(' AND ') : '';
  const allowedSorts = [
    'name',
    'code_libre',
    'city',
    'created_at',
    'modified_at',
    'postal_code',
    'last_name',
  ];
  const sortCol = allowedSorts.includes(sort) ? sort : 'name';
  const sortOrder = order.toUpperCase() === 'DESC' ? 'DESC' : 'ASC';
  const offset = (Math.max(1, parseInt(page)) - 1) * parseInt(limit);

  return { where, params, sortCol, sortOrder, limit: parseInt(limit), offset };
}
