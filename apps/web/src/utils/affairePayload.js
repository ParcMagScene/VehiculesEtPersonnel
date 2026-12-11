/**
 * Charge utile complète attendue par PUT /api/affaires/:id.
 * Le serveur réécrit tous les champs : un envoi partiel effacerait les autres.
 */
export const buildAffairePayload = (a) => ({
  numero_affaire: a.numeroAffaire || a.numero_affaire || '',
  nom: a.nom || '',
  type: a.type || 'Prestation',
  client: a.client || '',
  interlocuteur: a.interlocuteur || '',
  tel: a.tel || '',
  fax: a.fax || '',
  date_debut: a.dateDebut || a.date_debut || '',
  date_fin: a.dateFin || a.date_fin || '',
  devis: a.devis || '',
  adresse_livraison: a.adresseLivraison ?? a.adresse_livraison ?? '',
  titre: a.titre || '',
  description: a.description || '',
  google_event_id: a.googleEventId || a.google_event_id || '',
  event_name: a.eventName || a.event_name || '',
});
