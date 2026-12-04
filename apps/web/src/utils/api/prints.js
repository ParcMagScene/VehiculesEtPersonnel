// API — Journal des impressions (traçabilité qui / quoi / quand)

export function registerPrintJournalMethods(ApiClient) {
  Object.assign(ApiClient.prototype, {
    /**
     * Enregistre une impression. Ne doit jamais bloquer l'impression elle-même.
     * @param {{documentType: string, title?: string, filename?: string, reference?: string}} payload
     */
    async recordPrint(payload) {
      return this.request('/prints', {
        method: 'POST',
        body: JSON.stringify(payload),
        skipCamelCase: true,
      });
    },

    /** Dernières impressions (admin). */
    async getPrintEvents(limit = 100) {
      return this.request(`/prints?limit=${encodeURIComponent(limit)}`, { skipCamelCase: true });
    },
  });
}
