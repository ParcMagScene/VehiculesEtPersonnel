/**
 * Mise en forme des résultats de /api/annuaire/global-search.
 *
 * Les groupes sont ordonnés par type (Clients, Fournisseurs, Prestataires,
 * Contacts, Lieux) et chaque résultat reçoit la liste de ses liens avec les
 * autres résultats affichés.
 */

const GROUP_ORDER = ['client', 'supplier', 'prestataire', 'contact', 'location'];

const GROUP_META = {
  client: { label: 'Clients', color: '#3b82f6' },
  supplier: { label: 'Fournisseurs', color: '#10b981' },
  prestataire: { label: 'Prestataires', color: '#8b5cf6' },
  contact: { label: 'Contacts', color: '#f59e0b' },
  location: { label: 'Lieux', color: '#0ea5e9' },
};

/**
 * Libellés directionnels : `from` décrit la source du lien (le contact
 * « rattaché à » son client), `to` décrit la cible vue depuis la fiche
 * courante (le lieu « accueille » l'entité). Sans cette distinction, le
 * libellé se lit à l'envers sur la fiche de la cible.
 */
export const RELATION_LABELS = {
  parent: { from: 'rattaché à', to: 'contact' },
  contact_link: { from: 'rattaché à', to: 'contact' },
  entity_link: { from: 'lié à', to: 'lié à' },
  location: { from: 'situé à', to: 'accueille' },
};

const DEFAULT_RELATION_LABELS = { from: 'lié à', to: 'lié à' };

/** Supporte encore un libellé simple (chaîne) pour les anciennes charges. */
const relationLabel = (labels, side) =>
  typeof labels === 'string' ? labels : (labels?.[side] ?? DEFAULT_RELATION_LABELS[side]);

export const resultKey = (type, id) => `${type}:${id}`;

const contactName = (contact) =>
  [contact.first_name, contact.last_name].filter(Boolean).join(' ') ||
  contact.name ||
  'Contact sans nom';

/** Lignes secondaires d'un résultat (contexte utile sans surcharger la carte). */
export function itemDetails(item) {
  const details =
    item.entity_type === 'contact'
      ? [item.job_title, item.email, item.phone, item.parent_name && `Chez ${item.parent_name}`]
      : item.entity_type === 'location'
        ? [item.type, item.address]
        : [item.code_libre, item.city, item.email, item.phone];
  return details.filter(Boolean);
}

export function itemTitle(item) {
  return item.entity_type === 'contact' ? contactName(item) : item.name || `#${item.id}`;
}

/**
 * @param {{groups?: Array, links?: Array, total?: number, truncated?: boolean}} payload
 * @returns {{groups: Array<{type: string, label: string, color: string, items: Array}>, links: Array, total: number, truncated: boolean, linksByKey: Map}}
 */
export function buildSearchView(payload = {}) {
  const groups = [];

  // Regroupe les résultats par type, en respectant GROUP_ORDER.
  const byType = new Map();
  for (const group of payload.groups || []) {
    if (!group?.type || !Array.isArray(group.items)) continue;
    if (!byType.has(group.type)) byType.set(group.type, []);
    byType.get(group.type).push(...group.items);
  }

  for (const type of GROUP_ORDER) {
    const items = byType.get(type) || [];
    if (items.length === 0) continue;
    const meta = GROUP_META[type] || { label: type, color: '#64748b' };
    groups.push({
      type,
      label: meta.label,
      color: meta.color,
      items: items.map((item) => {
        const key = resultKey(type, item.id);
        return {
          ...item,
          key,
          anchorId: `annuaire-gs-${key.replace(':', '-')}`,
          title: itemTitle(item),
          details: itemDetails(item),
        };
      }),
    });
  }

  // Index des liens par résultat, dans les deux sens.
  const linksByKey = new Map();
  const push = (key, link) => {
    if (!linksByKey.has(key)) linksByKey.set(key, []);
    linksByKey.get(key).push(link);
  };

  for (const link of payload.links || []) {
    if (!link?.from || !link?.to) continue;
    const fromKey = resultKey(link.from.type, link.from.id);
    const toKey = resultKey(link.to.type, link.to.id);
    // `from` = source du lien côté API : chaque extrémité reçoit donc son
    // propre libellé, et non le même vu des deux côtés.
    const labels = RELATION_LABELS[link.relation] || DEFAULT_RELATION_LABELS;
    push(fromKey, {
      key: toKey,
      name: link.to.name,
      relation: relationLabel(labels, 'from'),
    });
    push(toKey, {
      key: fromKey,
      name: link.from.name,
      relation: relationLabel(labels, 'to'),
    });
  }

  return {
    groups,
    links: payload.links || [],
    total: payload.total ?? groups.reduce((sum, group) => sum + group.items.length, 0),
    truncated: Boolean(payload.truncated),
    linksByKey,
  };
}
