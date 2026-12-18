// API — Notifications Web Push (clé VAPID, abonnements)
export function registerPushMethods(ApiClient) {
  Object.assign(ApiClient.prototype, {
    async getPushPublicKey() {
      return this.request('/push/public-key');
    },
    async subscribePush(subscription) {
      return this.request('/push/subscribe', {
        method: 'POST',
        body: JSON.stringify({ subscription }),
      });
    },
    async unsubscribePush(endpoint) {
      return this.request('/push/unsubscribe', {
        method: 'POST',
        body: JSON.stringify({ endpoint }),
      });
    },
  });
}
