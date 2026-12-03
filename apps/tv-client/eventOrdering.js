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
    section.includes('preparation') ||
    /\b(prepa|preparations?)\b/.test(labelAndTitle)
  ) {
    return 0;
  }
  if (section === 'chargement' || /\bchargement\b/.test(labelAndTitle)) {
    return 1;
  }
  if (
    section === 'livraison' ||
    section === 'courses' ||
    /\b(livraison|courses)\b/.test(labelAndTitle)
  ) {
    return 2;
  }
  return null;
}

export function orderEventsByAffairePhase(events) {
  const orderedEvents = [...events];
  const phaseIndexesByAffaire = new Map();

  events.forEach((event, index) => {
    const affaireNum = String(event.affaire_num || '').trim();
    if (!affaireNum || getAffairePhaseRank(event) === null) return;

    const indexes = phaseIndexesByAffaire.get(affaireNum) || [];
    indexes.push(index);
    phaseIndexesByAffaire.set(affaireNum, indexes);
  });

  for (const indexes of phaseIndexesByAffaire.values()) {
    if (indexes.length < 2) continue;

    const phases = indexes
      .map((index) => ({
        event: events[index],
        rank: getAffairePhaseRank(events[index]),
        index,
      }))
      .sort((a, b) => a.rank - b.rank || a.index - b.index);

    indexes.forEach((index, phaseIndex) => {
      orderedEvents[index] = phases[phaseIndex].event;
    });
  }

  return orderedEvents;
}
