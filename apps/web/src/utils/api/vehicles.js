// API — Véhicules, Réservations, Maintenances, Historique, Clients, Conducteurs, Lieux, Garages
import { toSnakeCase } from './base.js';

function normalizeReservationPayload(reservation) {
  // `start_date`/`start_period` (déjà en snake_case, ex. modale de tâche) sont
  // acceptés : sinon le début disparaissait du POST et l'API répondait 500.
  const {
    date,
    period,
    startDate,
    startPeriod,
    start_date,
    start_period,
    affaire,
    affaires,
    ...fields
  } = reservation;
  const listeAffaires = Array.isArray(affaires) && affaires.length > 0 ? affaires : null;
  const primaryAffaire = listeAffaires ? listeAffaires[0] : affaire || '';
  return {
    ...fields,
    startDate: startDate || start_date || date,
    startPeriod: startPeriod || start_period || period,
    affaire: primaryAffaire || '',
    affaires: listeAffaires || (primaryAffaire ? [primaryAffaire] : []),
  };
}

export function registerVehicleMethods(ApiClient) {
  Object.assign(ApiClient.prototype, {
    // Véhicules
    async getVehicles() {
      return this.request('/vehicles');
    },
    async createVehicle(vehicle) {
      return this.request('/vehicles', {
        method: 'POST',
        body: JSON.stringify(toSnakeCase(vehicle)),
      });
    },
    async updateVehicle(id, vehicle) {
      return this.request(`/vehicles/${id}`, {
        method: 'PUT',
        body: JSON.stringify(toSnakeCase(vehicle)),
      });
    },
    async deleteVehicle(id) {
      return this.request(`/vehicles/${id}`, { method: 'DELETE' });
    },

    // Photos de véhicules (galerie /public/Photos)
    async getVehiclePhotos() {
      return this.request('/vehicle-photos');
    },
    async uploadVehiclePhoto(file) {
      const formData = new FormData();
      formData.append('photo', file);
      return this.requestFormData('/vehicle-photos/upload', formData);
    },

    // Réservations
    async getReservations() {
      return this.request('/reservations');
    },
    async createReservation(reservation) {
      return this.request('/reservations', {
        method: 'POST',
        body: JSON.stringify(toSnakeCase(normalizeReservationPayload(reservation))),
      });
    },
    async updateReservation(id, reservation) {
      return this.request(`/reservations/${id}`, {
        method: 'PUT',
        body: JSON.stringify(toSnakeCase(reservation)),
      });
    },
    async deleteReservation(id) {
      return this.request(`/reservations/${id}`, { method: 'DELETE' });
    },
    async patchReservation(id, data) {
      return this.request(`/reservations/${id}`, { method: 'PATCH', body: JSON.stringify(data) });
    },

    // Demandes de réservation (pour non-admins)
    async getReservationRequests() {
      return this.request('/reservation-requests');
    },
    async createReservationRequest(request) {
      return this.request('/reservation-requests', {
        method: 'POST',
        body: JSON.stringify(toSnakeCase(request)),
      });
    },
    async approveReservationRequest(id) {
      return this.request(`/reservation-requests/${id}/approve`, { method: 'PUT' });
    },
    async rejectReservationRequest(id, reason) {
      return this.request(`/reservation-requests/${id}/reject`, {
        method: 'PUT',
        body: JSON.stringify({ reason }),
      });
    },

    // Maintenances
    async getMaintenances() {
      return this.request('/maintenances');
    },
    async createMaintenance(maintenance) {
      return this.request('/maintenances', {
        method: 'POST',
        body: JSON.stringify(toSnakeCase(maintenance)),
      });
    },
    async updateMaintenance(id, maintenance) {
      return this.request(`/maintenances/${id}`, {
        method: 'PUT',
        body: JSON.stringify(toSnakeCase(maintenance)),
      });
    },
    async deleteMaintenance(id) {
      return this.request(`/maintenances/${id}`, { method: 'DELETE' });
    },

    // Historique
    async getHistory(entityType, entityId) {
      return this.request(`/history/${entityType}/${entityId}`);
    },

    // Clients — unifié vers annuaire, paginé côté serveur (évite un payload de 1,6 Mo)
    async getClients({ page = 1, limit = 500 } = {}) {
      const result = await this.request(`/annuaire/clients?page=${page}&limit=${limit}`);
      return result.data || result;
    },
    /**
     * Récupère l'intégralité des clients en enchaînant les pages (500 par requête).
     * À réserver aux sélecteurs qui ont besoin de la liste complète ; ne plus appeler au boot.
     */
    async getAllClients({ pageSize = 500, maxPages = 20 } = {}) {
      const all = [];
      for (let page = 1; page <= maxPages; page++) {
        const rows = await this.getClients({ page, limit: pageSize });
        if (!Array.isArray(rows) || rows.length === 0) break;
        all.push(...rows);
        if (rows.length < pageSize) break;
      }
      return all;
    },
    async createClient(client) {
      return this.request('/annuaire/clients', { method: 'POST', body: JSON.stringify(client) });
    },
    async updateClient(id, client) {
      return this.request(`/annuaire/clients/${id}`, {
        method: 'PUT',
        body: JSON.stringify(client),
      });
    },
    async deleteClient(id) {
      return this.request(`/annuaire/clients/${id}`, { method: 'DELETE' });
    },

    // Lieux
    async getLocations() {
      return this.request('/locations');
    },
    async createLocation(location) {
      return this.request('/locations', { method: 'POST', body: JSON.stringify(location) });
    },
    async updateLocation(id, location) {
      return this.request(`/locations/${id}`, { method: 'PUT', body: JSON.stringify(location) });
    },
    async deleteLocation(id) {
      return this.request(`/locations/${id}`, { method: 'DELETE' });
    },

    // Garages
    async getGarages() {
      return this.request('/garages');
    },

    // Chauffeurs (route de compatibilité, retourne [] côté API)
    async getDrivers() {
      return this.request('/drivers');
    },

    // Trip Details (détails de trajet)
    async getTripDetails(reservationId) {
      if (!this._tripDetailsCache) this._tripDetailsCache = new Map();
      const cacheKey = String(reservationId);
      const cached = this._tripDetailsCache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now()) {
        return cached.data;
      }

      const data = await this.request(`/trip-details/${reservationId}`, { skipCamelCase: true });
      this._tripDetailsCache.set(cacheKey, {
        data,
        expiresAt: Date.now() + 10_000,
      });
      return data;
    },
    async saveTripDetails(data) {
      const result = await this.request('/trip-details', {
        method: 'POST',
        body: JSON.stringify(data),
        skipCamelCase: true,
      });
      this._tripDetailsCache?.clear();
      return result;
    },
    async linkTrips(data) {
      const result = await this.request('/trip-details/link', {
        method: 'POST',
        body: JSON.stringify(data),
        skipCamelCase: true,
      });
      this._tripDetailsCache?.clear();
      return result;
    },
    async unlinkTrip(data) {
      const result = await this.request('/trip-details/unlink', {
        method: 'POST',
        body: JSON.stringify(data),
        skipCamelCase: true,
      });
      this._tripDetailsCache?.clear();
      return result;
    },

    // Location — calcul de prix et reporting
    async getRentalPrice({ vehicleId, startDate, startPeriod, endDate, endPeriod }) {
      const params = new URLSearchParams({ vehicleId, startDate, startPeriod, endDate, endPeriod });
      return this.request(`/rental/calculate-price?${params}`);
    },
    async getRentalReporting({ startDate, endDate } = {}) {
      const params = new URLSearchParams();
      if (startDate) params.set('startDate', startDate);
      if (endDate) params.set('endDate', endDate);
      const qs = params.toString();
      return this.request(`/rental/reporting${qs ? '?' + qs : ''}`);
    },
  });
}
