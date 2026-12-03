function normalize(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function getAffairePhaseRank(event) {
  const section = normalize(event.section);
  const labelAndTitle = normalize(`${event.sectionLabel || ''} ${event.title || ''}`);

  if (
    section.startsWith('prep') ||
    /\b(prepa|preparations?)\b/.test(labelAndTitle)
  ) {
    return 0;
  }
  if (section === 'chargement' || /\bchargement\b/.test(labelAndTitle)) {
    return 1;
  }
  if (section === 'depart' || /\bdepart\b/.test(labelAndTitle)) {
    return 2;
  }
  if (section === 'installation' || /\binstallation\b/.test(labelAndTitle)) {
    return 3;
  }
  if (section === 'recuperation' || /\b(recuperation|recup)\b/.test(labelAndTitle)) {
    return 5;
  }
  if (section === 'retour' || /\bretour\b/.test(labelAndTitle)) {
    return 6;
  }
  if (/\b(enlevement|montage|demontage)\b/.test(labelAndTitle)) {
    return 7;
  }
  if (
    section === 'livraison' ||
    section === 'courses' ||
    /\blivraison\b/.test(labelAndTitle)
  ) {
    return 4;
  }
  return 7;
}

export function orderEventsByAffairePhase(events) {
  const groups = [];
  const affaireGroups = new Map();

  events.forEach((event, index) => {
    const affaireNum = String(event.affaire_num || event.affaireNum || '').trim();
    const affaireKey = normalize(affaireNum);
    if (!affaireKey) {
      groups.push([{ event, index }]);
      return;
    }

    let group = affaireGroups.get(affaireKey);
    if (!group) {
      group = [];
      affaireGroups.set(affaireKey, group);
      groups.push(group);
    }
    group.push({ event, index });
  });

  return groups.flatMap((group) =>
    group
      .slice()
      .sort(
        (a, b) =>
          getAffairePhaseRank(a.event) - getAffairePhaseRank(b.event) || a.index - b.index,
      )
      .map(({ event }) => event),
  );
}
