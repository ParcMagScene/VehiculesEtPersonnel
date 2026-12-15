// API — Messages d'alerte diffusés aux utilisateurs
export function registerBroadcastAlertsMethods(ApiClient) {
  Object.assign(ApiClient.prototype, {
    async getActiveBroadcastAlerts() {
      return this.request('/broadcast-alerts/active');
    },
    async getBroadcastAlerts() {
      return this.request('/broadcast-alerts');
    },
    async createBroadcastAlert(payload) {
      return this.request('/broadcast-alerts', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },
    async cancelBroadcastAlert(id) {
      return this.request(`/broadcast-alerts/${id}`, { method: 'DELETE' });
    },
  });
}
