import './AnnuaireDetailPanel.css';
import 'leaflet/dist/leaflet.css';

import { ExternalLink, Mail, MapPin, Maximize2, Phone, Star } from 'lucide-react';
import { MapContainer, Marker, Popup, TileLayer } from 'react-leaflet';

import { Drawer } from '@/design-system';

import { TILE_LIGHT } from '../locations/map-utils';
import { createLocationIcon } from '../locations/MapMarkers';

/**
 * AnnuaireDetailPanel — volet latéral de consultation, ouvert au clic sur une
 * ligne des tableaux de l'Annuaire (clients, fournisseurs, prestataires,
 * contacts, lieux). Il ne masque pas la liste (pas d'overlay) : on peut passer
 * d'une ligne à l'autre en gardant le volet ouvert.
 */
export default function AnnuaireDetailPanel({
  open,
  onClose,
  title,
  subtitle,
  color,
  footer,
  inline = false,
  width = 460,
  children,
}) {
  return (
    <Drawer
      open={open}
      onClose={onClose}
      side="right"
      width={width}
      inline={inline}
      overlay={false}
      className="annuaire-detail-panel"
      title={
        <span className="annuaire-detail-head" style={{ '--panel-color': color }}>
          <span className="annuaire-detail-head-dot" />
          <span className="annuaire-detail-head-text">{title}</span>
          {subtitle ? <em className="annuaire-detail-head-sub">{subtitle}</em> : null}
        </span>
      }
      footer={footer}
    >
      <div className="annuaire-detail-content">{children}</div>
    </Drawer>
  );
}

function Field({ label, icon, children }) {
  return (
    <div className="annuaire-detail-field">
      <span className="annuaire-detail-field-label">
        {icon} {label}
      </span>
      <span className="annuaire-detail-field-value">{children}</span>
    </div>
  );
}

/** Fiche complète d'un contact (données de la liste + entités de rattachement). */
export function ContactDetailContent({ item }) {
  const fullName = [item.first_name, item.last_name].filter(Boolean).join(' ');
  const entities = [
    item.client_name && { label: 'Client', name: item.client_name },
    item.supplier_name && { label: 'Fournisseur', name: item.supplier_name },
    item.prestataire_name && { label: 'Prestataire', name: item.prestataire_name },
  ].filter(Boolean);

  return (
    <div className="annuaire-detail-sheet">
      <div className="annuaire-detail-name">
        {item.is_primary ? <Star size={14} className="primary-star" /> : null}
        {fullName || 'Contact sans nom'}
      </div>

      <div className="annuaire-detail-fields">
        <Field label="Fonction">{item.job_title || '—'}</Field>
        {item.phone ? (
          <Field label="Téléphone" icon={<Phone size={13} />}>
            <a href={`tel:${item.phone}`}>{item.phone}</a>
          </Field>
        ) : null}
        {item.phone2 ? (
          <Field label="Téléphone 2" icon={<Phone size={13} />}>
            <a href={`tel:${item.phone2}`}>{item.phone2}</a>
          </Field>
        ) : null}
        {item.email ? (
          <Field label="Email" icon={<Mail size={13} />}>
            <a href={`mailto:${item.email}`}>{item.email}</a>
          </Field>
        ) : null}
        <Field label="Contact principal">{item.is_primary ? 'Oui' : 'Non'}</Field>
        {item.created_at ? (
          <Field label="Créé le">{String(item.created_at).slice(0, 10)}</Field>
        ) : null}
      </div>

      <div className="annuaire-detail-block">
        <h4>Entités de rattachement</h4>
        {entities.length > 0 ? (
          <ul className="annuaire-detail-entities">
            {entities.map((entity) => (
              <li key={entity.label}>
                <span className={`entity-tag ${entity.label.toLowerCase()}`}>{entity.label}</span>
                {entity.name}
              </li>
            ))}
          </ul>
        ) : (
          <p className="annuaire-detail-muted">Aucune entité rattachée.</p>
        )}
      </div>

      {item.notes ? (
        <div className="annuaire-detail-block">
          <h4>Notes</h4>
          <p className="annuaire-detail-notes">{item.notes}</p>
        </div>
      ) : null}
    </div>
  );
}

/** Petite carte de localisation d'un lieu (OpenStreetMap + marqueur du type). */
function LocationMapPreview({ lat, lng, name, type, onOpen }) {
  const latitude = Number(lat);
  const longitude = Number(lng);
  const hasCoords =
    lat !== null &&
    lat !== '' &&
    lng !== null &&
    lng !== '' &&
    Number.isFinite(latitude) &&
    Number.isFinite(longitude);

  if (!hasCoords) {
    return (
      <p className="annuaire-detail-muted">
        Coordonnées non renseignées : la carte n’est pas disponible pour ce lieu.
      </p>
    );
  }

  const position = [latitude, longitude];

  return (
    <div className="annuaire-detail-map">
      <MapContainer
        center={position}
        zoom={15}
        scrollWheelZoom={false}
        dragging
        attributionControl={false}
      >
        <TileLayer url={TILE_LIGHT.url} attribution={TILE_LIGHT.attribution} />
        <Marker
          position={position}
          icon={createLocationIcon(type || 'Autre', { size: 9, selected: true })}
        >
          <Popup>{name}</Popup>
        </Marker>
      </MapContainer>
      {onOpen ? (
        // eslint-disable-next-line react/forbid-elements -- Calque plein écran superposé à la carte Leaflet
        <button
          type="button"
          className="annuaire-detail-map-open"
          onClick={onOpen}
          aria-label={`Ouvrir la carte complète pour ${name || 'ce lieu'}`}
        >
          <span className="annuaire-detail-map-chip">
            <Maximize2 size={13} /> Ouvrir la carte
          </span>
        </button>
      ) : null}
    </div>
  );
}

/** Fiche complète d'un lieu, avec carte de localisation. */
export function LocationDetailContent({ item, onOpenMap }) {
  const hasCoords = item.lat !== null && item.lat !== '' && item.lng !== null && item.lng !== '';

  return (
    <div className="annuaire-detail-sheet">
      <div className="annuaire-detail-name">
        <MapPin size={14} /> {item.name || 'Lieu sans nom'}
        {item.isCompanyLocation ? <span className="company-badge">Siège</span> : null}
      </div>

      <div className="annuaire-detail-fields">
        <Field label="Type">{item.type || '—'}</Field>
        <Field label="Adresse">{item.address || '—'}</Field>
        {hasCoords ? (
          <Field label="Coordonnées">
            {Number(item.lat).toFixed(5)}, {Number(item.lng).toFixed(5)}{' '}
            <a
              href={`https://www.google.com/maps/search/?api=1&query=${item.lat},${item.lng}`}
              target="_blank"
              rel="noopener noreferrer"
              className="coords-link"
            >
              <ExternalLink size={12} /> Ouvrir
            </a>
          </Field>
        ) : null}
        {item.place_id ? <Field label="Identifiant de lieu">{item.place_id}</Field> : null}
      </div>

      <div className="annuaire-detail-block">
        <h4>Localisation</h4>
        <LocationMapPreview
          lat={item.lat}
          lng={item.lng}
          name={item.name}
          type={item.type}
          onOpen={onOpenMap}
        />
      </div>
    </div>
  );
}
