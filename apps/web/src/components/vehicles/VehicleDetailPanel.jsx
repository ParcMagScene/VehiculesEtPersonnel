import './VehicleDetailPanel.css';

import { AlertTriangle, Calendar, ExternalLink, Gauge, User, Wrench, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';

import { Button, Tag } from '@/design-system';

import { STATUS_COLORS } from '../../constants/colors';
import api from '../../utils/api';
import { formatDateSimple } from '../../utils/formatUtils';
import { toThumbUrl } from '../../utils/photoThumb';
import { getVehicleAvatar } from '../../utils/vehicleAvatars';

/* ═══════════════════════════════════════════════
   Contenu partagé : infos véhicule
   ═══════════════════════════════════════════════ */
const VehicleDetailContent = ({
  vehicle,
  maintenances = [],
  reservations = [],
  currentUser,
  onAction,
}) => {
  const [mileageHistory, setMileageHistory] = useState([]);
  const isAdmin = currentUser?.isAdmin === true;

  useEffect(() => {
    if (vehicle?.id) {
      api
        .getHistory('vehicle', vehicle.id)
        .then((history) => {
          const kmEntries = (history || [])
            .filter((h) => h.action === 'mileage_update')
            .map((h) => {
              let parsed = {};
              try {
                parsed = typeof h.changes === 'string' ? JSON.parse(h.changes) : h.changes || {};
              } catch (e) {}
              return { ...h, parsed };
            });
          setMileageHistory(kmEntries);
        })
        .catch(() => {});
    }
  }, [vehicle?.id]);

  const vehicleMaintenances = maintenances
    .filter((m) => m.vehicleId === vehicle.id)
    .sort((a, b) => new Date(b.date) - new Date(a.date));

  // Réservations à venir et en cours du véhicule (5 au plus).
  const todayISO = new Date().toISOString().slice(0, 10);
  const upcomingReservations = reservations
    .filter(
      (r) =>
        r.vehicleId === vehicle.id &&
        r.status !== 'cancelled' &&
        (r.endDate || r.startDate || '') >= todayISO,
    )
    .sort((a, b) => String(a.startDate || '').localeCompare(String(b.startDate || '')))
    .slice(0, 5);
  const isOngoingReservation = (r) => {
    const start = r.startDate || '';
    const end = r.endDate || start;
    return start <= todayISO && todayISO <= end;
  };
  const periodLabel = (period) => (period === 'AM' ? 'Matin' : period === 'PM' ? 'Après-midi' : '');
  const formatReservationRange = (r) => {
    const start = formatDateSimple(r.startDate);
    const startPeriod = periodLabel(r.startPeriod);
    const sameDay = !r.endDate || r.endDate === r.startDate;
    const startText = `${start}${startPeriod ? ` · ${startPeriod}` : ''}`;
    if (sameDay) return startText;
    const end = formatDateSimple(r.endDate);
    const endPeriod = periodLabel(r.endPeriod);
    return `${startText} → ${end}${endPeriod ? ` · ${endPeriod}` : ''}`;
  };

  const controlesTechniques = vehicle.controlesTechniques
    ? typeof vehicle.controlesTechniques === 'string'
      ? JSON.parse(vehicle.controlesTechniques)
      : vehicle.controlesTechniques
    : [];

  const getDeadlineStatus = (deadline) => {
    if (!deadline) return null;
    const now = new Date();
    const deadlineDate = new Date(deadline);
    const diffDays = Math.ceil((deadlineDate - now) / (1000 * 60 * 60 * 24));
    if (diffDays < 0)
      return {
        status: 'expired',
        label: `Expiré depuis ${Math.abs(diffDays)}j`,
        className: 'deadline-expired',
      };
    if (diffDays <= 30)
      return { status: 'warning', label: `Dans ${diffDays}j`, className: 'deadline-warning' };
    return { status: 'ok', label: `Dans ${diffDays}j`, className: 'deadline-ok' };
  };

  const getControleTypeLabel = (type) => {
    const types = {
      VL: 'CT VL',
      PL: 'CT PL',
      SEMI: 'CT Semi',
      SCENE: 'CT Scène',
      POLLUTION: 'Pollution',
      HAYON: 'Hayon (VGP)',
    };
    return types[type] || type;
  };

  const getStatusBadge = (status) => {
    const cfg = {
      planned: { label: 'Planifiée', cls: 'status-planned' },
      scheduled: { label: 'Programmée', cls: 'status-planned' },
      'in-progress': { label: 'En cours', cls: 'status-in-progress' },
      in_progress: { label: 'En cours', cls: 'status-in-progress' },
      IN_PROGRESS: { label: 'En cours', cls: 'status-in-progress' },
      completed: { label: 'Terminée', cls: 'status-completed' },
      COMPLETED: { label: 'Terminée', cls: 'status-completed' },
      cancelled: { label: 'Annulée', cls: 'status-cancelled' },
      pending: { label: 'En attente', cls: 'status-pending' },
      PENDING: { label: 'En attente', cls: 'status-pending' },
      reported: { label: 'Signalée', cls: 'status-reported' },
      rescheduled: { label: 'Reportée', cls: 'status-rescheduled' },
    };
    const c = cfg[status] || { label: status, cls: '' };
    return <span className={`vdp-status-badge ${c.cls}`}>{c.label}</span>;
  };

  const getTypeLabel = (type) => {
    const types = {
      maintenance: 'Maintenance',
      repair: 'Réparation',
      inspection: 'CT',
      technical_inspection: 'CT',
      breakdown: 'Panne',
      revision: 'Révision',
      internal: 'Interne',
      external: 'Externe',
      other: 'Panne',
    };
    return types[type] || type;
  };

  const lastMaintenanceWithKm = vehicleMaintenances.find(
    (m) => m.mileage && parseInt(m.mileage) > 0,
  );
  const vehicleKm = vehicle.kilometrage || 0;
  const maintenanceKm = lastMaintenanceWithKm ? parseInt(lastMaintenanceWithKm.mileage) : 0;
  const lastKm = Math.max(vehicleKm, maintenanceKm);
  const lastMileageEntry = mileageHistory.length > 0 ? mileageHistory[0] : null;

  return (
    <>
      {/* Photo + Infos */}
      <section className="vdp-section">
        <div className="vdp-photo-block">
          {vehicle.photo ? (
            <img
              src={toThumbUrl(`/Photos/${vehicle.photo}`, 720)}
              alt={vehicle.name}
              loading="lazy"
              className="vdp-photo"
            />
          ) : (
            <img
              src={getVehicleAvatar(vehicle.type)}
              alt={vehicle.name}
              loading="lazy"
              className="vdp-photo vdp-avatar"
            />
          )}
        </div>
        <div className="vdp-info-grid">
          {(vehicle.immatriculation || vehicle.registration) && (
            <div className="vdp-info-item">
              <span className="vdp-info-label">Immatriculation</span>
              <span className="vdp-info-value">
                {vehicle.immatriculation || vehicle.registration}
              </span>
            </div>
          )}
          {(vehicle.marque || vehicle.brand) && (
            <div className="vdp-info-item">
              <span className="vdp-info-label">Marque</span>
              <span className="vdp-info-value">{vehicle.marque || vehicle.brand}</span>
            </div>
          )}
          {vehicle.model && (
            <div className="vdp-info-item">
              <span className="vdp-info-label">Modèle</span>
              <span className="vdp-info-value">{vehicle.model}</span>
            </div>
          )}
          {(() => {
            const realColor = vehicle.couleurVehicule || vehicle.color;
            return realColor && !realColor.startsWith('#') ? (
              <div className="vdp-info-item">
                <span className="vdp-info-label">Couleur</span>
                <span className="vdp-info-value">{realColor}</span>
              </div>
            ) : null;
          })()}
          {vehicle.owner && (
            <div className="vdp-info-item">
              <span className="vdp-info-label">Propriétaire</span>
              <span className="vdp-info-value">{vehicle.owner}</span>
            </div>
          )}
          {vehicle.comment && (
            <div className="vdp-info-item vdp-full-width">
              <span className="vdp-info-label">Commentaire</span>
              <span className="vdp-info-value">{vehicle.comment}</span>
            </div>
          )}
        </div>
        {lastKm > 0 && (
          <div className="vdp-km-card">
            <div className="vdp-km-label">
              <Gauge size={13} /> Kilométrage
            </div>
            <div className="vdp-km-value">{lastKm.toLocaleString('fr-FR')} km</div>
            <div className="vdp-km-meta">
              {lastMileageEntry?.timestamp && (
                <span>
                  <Calendar size={11} /> {formatDateSimple(lastMileageEntry.timestamp)}
                </span>
              )}
              {(lastMileageEntry?.userName || lastMileageEntry?.user_name) && (
                <span>
                  <User size={11} /> {lastMileageEntry.userName || lastMileageEntry.user_name}
                </span>
              )}
            </div>
          </div>
        )}
      </section>

      {/* Boutons d'action rapide */}
      <section className="vdp-section">
        <div className="vdp-actions">
          {isAdmin && (
            <>
              <Button
                variant="ghost"
                className="vdp-action-btn vdp-schedule"
                onClick={() => onAction?.('schedule')}
              >
                <Calendar size={14} /> Programmer
              </Button>
              <Button
                variant="ghost"
                className="vdp-action-btn vdp-request"
                onClick={() => onAction?.('request')}
              >
                <Wrench size={14} /> Demander
              </Button>
              <Button
                variant="ghost"
                className="vdp-action-btn vdp-km-ctrl"
                onClick={() => onAction?.('km')}
              >
                <Gauge size={14} /> KM & CT
              </Button>
            </>
          )}
          <Button
            variant="ghost"
            className="vdp-action-btn vdp-breakdown"
            onClick={() => onAction?.('breakdown')}
          >
            <AlertTriangle size={14} /> Panne
          </Button>
        </div>
      </section>

      {/* Réservations / disponibilités */}
      <section className="vdp-section">
        <h4 className="vdp-section-title">
          <Calendar size={14} /> Réservations ({upcomingReservations.length})
        </h4>
        {upcomingReservations.length === 0 ? (
          <p className="vdp-empty">Aucune réservation à venir — véhicule disponible</p>
        ) : (
          <div className="vdp-intervention-list">
            {upcomingReservations.map((r) => (
              <div
                key={r.id}
                className={`vdp-intervention-item ${
                  isOngoingReservation(r) ? 'status-in-progress' : 'status-planned'
                }`}
              >
                <div className="vdp-intervention-header">
                  <span className="vdp-intervention-type">{formatReservationRange(r)}</span>
                  {isOngoingReservation(r) && getStatusBadge('in_progress')}
                </div>
                {(r.clientName || r.affaire) && (
                  <div className="vdp-intervention-desc">
                    {[r.clientName, r.affaire].filter(Boolean).join(' · ')}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Contrôles techniques */}
      {controlesTechniques.length > 0 && (
        <section className="vdp-section">
          <h4 className="vdp-section-title">
            <Calendar size={14} /> Contrôles techniques
          </h4>
          <div className="vdp-ct-list">
            {controlesTechniques.map((ct, i) => {
              const deadline = getDeadlineStatus(ct.deadline);
              return (
                <div key={i} className="vdp-ct-item">
                  <div className="vdp-ct-header">
                    <span className="vdp-ct-type">{getControleTypeLabel(ct.type)}</span>
                    {deadline && (
                      <span className={`vdp-ct-badge ${deadline.className}`}>{deadline.label}</span>
                    )}
                  </div>
                  <div className="vdp-ct-dates">
                    <span>Dernier : {formatDateSimple(ct.date)}</span>
                    {ct.deadline && <span>Échéance : {formatDateSimple(ct.deadline)}</span>}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Historique des interventions */}
      <section className="vdp-section">
        <h4 className="vdp-section-title">
          <Wrench size={14} /> Interventions ({vehicleMaintenances.length})
        </h4>
        {vehicleMaintenances.length === 0 ? (
          <p className="vdp-empty">Aucune intervention enregistrée</p>
        ) : (
          <div className="vdp-intervention-list">
            {vehicleMaintenances.map((m) => (
              <div key={m.id} className={`vdp-intervention-item status-${m.status}`}>
                <div className="vdp-intervention-header">
                  <span className="vdp-intervention-type">{getTypeLabel(m.type)}</span>
                  {getStatusBadge(m.status)}
                </div>
                <div className="vdp-intervention-date">{formatDateSimple(m.date)}</div>
                {m.description && <div className="vdp-intervention-desc">{m.description}</div>}
                <div className="vdp-intervention-tags">
                  {m.mileage && parseInt(m.mileage) > 0 && (
                    <Tag color="info" size="sm">
                      <Gauge size={11} /> {parseInt(m.mileage).toLocaleString('fr-FR')} km
                    </Tag>
                  )}
                  {m.cost && (
                    <Tag color="amber" size="sm">
                      💰 {parseFloat(m.cost).toFixed(0)} €
                    </Tag>
                  )}
                  {m.garage && (
                    <Tag color="neutral" size="sm">
                      📍 {m.garage}
                    </Tag>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </>
  );
};

/* ═══════════════════════════════════════════════
   Volet glissant (slide panel) véhicule
   ═══════════════════════════════════════════════ */
const VehicleSlidePanel = ({
  vehicle,
  maintenances,
  reservations = [],
  currentUser,
  onClose,
  onOpenDialog,
  onAction,
}) => {
  const [isVisible, setIsVisible] = useState(false);
  const [isOpen, setIsOpen] = useState(false);
  const [isClosing, setIsClosing] = useState(false);
  const panelRef = useRef(null);

  useEffect(() => {
    if (vehicle) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setIsVisible(true);
      setIsClosing(false);
      const raf = requestAnimationFrame(() => {
        requestAnimationFrame(() => setIsOpen(true));
      });
      return () => cancelAnimationFrame(raf);
    } else {
      setIsOpen(false);
      setIsClosing(true);
      const timer = setTimeout(() => {
        setIsVisible(false);
        setIsClosing(false);
      }, 220);
      return () => clearTimeout(timer);
    }
  }, [vehicle]);

  const handleClose = useCallback(() => {
    setIsOpen(false);
    setIsClosing(true);
    setTimeout(() => onClose(), 220);
  }, [onClose]);

  // Clic extérieur
  useEffect(() => {
    if (!isOpen) return;
    const handler = (e) => {
      if (panelRef.current && !panelRef.current.contains(e.target)) handleClose();
    };
    // Utiliser 'click' au lieu de 'mousedown' pour éviter les conflits
    document.addEventListener('click', handler);
    return () => document.removeEventListener('click', handler);
  }, [isOpen, handleClose]);

  if (!isVisible && !vehicle) return null;

  const currentVehicle = vehicle || {};

  return (
    <div
      className={`vehicle-slide-panel ${isClosing ? 'closing' : isOpen ? 'open' : ''}`}
      ref={panelRef}
    >
      {/* Header */}
      <div className="vdp-slide-header">
        <div className="vdp-slide-title-row">
          <div
            className="vdp-slide-color"
            style={{
              '--vdp-slide-color':
                currentVehicle.displayColor || currentVehicle.color || STATUS_COLORS.info,
            }}
          />
          <div className="vdp-slide-title-info">
            <span className="vdp-slide-name">{currentVehicle.name}</span>
            <div className="vdp-slide-badges">
              {currentVehicle.type && (
                <span className="vdp-slide-badge">{currentVehicle.type}</span>
              )}
              {(currentVehicle.immatriculation || currentVehicle.registration) && (
                <span className="vdp-slide-badge vdp-slide-reg">
                  {currentVehicle.immatriculation || currentVehicle.registration}
                </span>
              )}
            </div>
          </div>
        </div>
        <Button variant="ghost" className="slide-panel-close" onClick={handleClose}>
          <X size={18} />
        </Button>
      </div>

      {/* Body */}
      <div className="vdp-slide-body">
        <VehicleDetailContent
          vehicle={currentVehicle}
          maintenances={maintenances}
          reservations={reservations}
          currentUser={currentUser}
          onAction={onAction}
        />
      </div>

      {/* Footer */}
      <div className="vdp-slide-footer">
        <Button
          variant="ghost"
          className="vdp-slide-open-btn"
          onClick={() => onOpenDialog?.(currentVehicle)}
        >
          <ExternalLink size={14} /> Ouvrir la fiche complète
        </Button>
      </div>
    </div>
  );
};

/* ═══════════════════════════════════════════════
   Dialog plein écran (fiche complète)
   Conserve le modal existant VehicleDetailsModal
   ═══════════════════════════════════════════════ */

export { VehicleSlidePanel };
export default VehicleSlidePanel;
