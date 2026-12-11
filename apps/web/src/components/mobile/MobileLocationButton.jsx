/**
 * MobileLocationButton — adresse cliquable dans l'UI mobile.
 *
 * Un appui ouvre une feuille avec les applications de navigation du téléphone
 * (Plans, Google Maps, Waze, et le choix système sur Android). Le bouton
 * « Me localiser » demande l'autorisation de géolocalisation et affiche la
 * distance jusqu'au lieu.
 */
import './MobileLocationButton.css';

import { ChevronRight, Loader, MapPin, Navigation } from 'lucide-react';
import { useMemo, useState } from 'react';

import { BottomSheet } from '@/design-system';

const isIOS =
  /iPad|iPhone|iPod/.test(navigator.userAgent) ||
  (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const isAndroid = /Android/i.test(navigator.userAgent);

const toNumber = (value) => {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

// Distance à vol d'oiseau, en km.
const distanceKm = (lat1, lng1, lat2, lng2) => {
  const rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(lat2 - lat1);
  const dLng = rad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
};

const formatDistance = (km) =>
  km < 1 ? `${Math.round(km * 1000)} m` : `${km < 10 ? km.toFixed(1) : Math.round(km)} km`;

// Cibles : adresse ou coordonnées.
const buildApps = ({ address, lat, lng }) => {
  // Une adresse sur plusieurs lignes devient « rue, code postal ville ».
  const oneLine = address.replace(/\s*\n+\s*/g, ', ');
  const target = lat != null && lng != null ? `${lat},${lng}` : oneLine;
  const q = encodeURIComponent(target);
  const apps = [
    {
      key: 'google',
      label: 'Google Maps',
      href: `https://www.google.com/maps/dir/?api=1&destination=${q}&travelmode=driving`,
    },
    {
      key: 'waze',
      label: 'Waze',
      href:
        lat != null && lng != null
          ? `https://waze.com/ul?ll=${lat}%2C${lng}&navigate=yes`
          : `https://waze.com/ul?q=${q}&navigate=yes`,
    },
  ];
  if (isIOS) {
    apps.unshift({
      key: 'plans',
      label: 'Plans',
      href: `https://maps.apple.com/?daddr=${q}&dirflg=d`,
    });
  }
  if (isAndroid) {
    // Choix système : toutes les applications de navigation installées.
    apps.push({ key: 'other', label: 'Autres applications', href: `geo:0,0?q=${q}` });
  }
  return apps;
};

export default function MobileLocationButton({ address, lat, lng, className = '' }) {
  const [open, setOpen] = useState(false);
  const [geo, setGeo] = useState({ state: 'idle' });

  const fullAddress = String(address || '').trim();
  const label = fullAddress.split('\n')[0].trim();
  // Les coordonnées vides arrivent à 0 : on les ignore.
  const rawLat = toNumber(lat);
  const rawLng = toNumber(lng);
  const hasCoords = rawLat != null && rawLng != null && !(rawLat === 0 && rawLng === 0);
  const destLat = hasCoords ? rawLat : null;
  const destLng = hasCoords ? rawLng : null;

  const apps = useMemo(
    () => buildApps({ address: fullAddress, lat: destLat, lng: destLng }),
    [fullAddress, destLat, destLng],
  );

  if (!label) return null;

  const handleLocate = () => {
    if (!navigator.geolocation) {
      setGeo({ state: 'unsupported' });
      return;
    }
    setGeo({ state: 'loading' });
    navigator.geolocation.getCurrentPosition(
      (pos) =>
        setGeo({
          state: 'ok',
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
        }),
      (err) => setGeo({ state: err?.code === 1 ? 'denied' : 'error' }),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 },
    );
  };

  let geoMessage = 'Autorisez la géolocalisation pour connaître la distance jusqu’au lieu.';
  if (geo.state === 'ok' && destLat != null && destLng != null) {
    geoMessage = `Vous êtes à ${formatDistance(distanceKm(geo.lat, geo.lng, destLat, destLng))} de ce lieu.`;
  } else if (geo.state === 'ok') {
    geoMessage = 'Position connue. Le lieu n’a pas de coordonnées : la distance est inconnue.';
  } else if (geo.state === 'denied') {
    geoMessage = 'Autorisation refusée. Vous pouvez l’accorder dans les réglages du navigateur.';
  } else if (geo.state === 'error') {
    geoMessage = 'Position introuvable. Réessayez dans un lieu dégagé.';
  } else if (geo.state === 'unsupported') {
    geoMessage = 'Ce navigateur ne donne pas la position.';
  }

  return (
    <span className={`mloc ${className}`}>
      <button
        type="button"
        className="mloc-btn"
        title="Ouvrir dans une application de navigation"
        onClick={(event) => {
          event.stopPropagation();
          setOpen(true);
        }}
      >
        <MapPin size={11} />
        <span className="mloc-text">{label}</span>
        <ChevronRight size={11} className="mloc-chevron" />
      </button>

      <BottomSheet open={open} onClose={() => setOpen(false)} title="Ouvrir dans une application">
        <div className="mloc-sheet">
          <p className="mloc-sheet-address">
            <MapPin size={14} />
            <span>{fullAddress}</span>
          </p>

          <button
            type="button"
            className="mloc-locate"
            onClick={handleLocate}
            disabled={geo.state === 'loading'}
          >
            {geo.state === 'loading' ? (
              <Loader size={16} className="spin" />
            ) : (
              <Navigation size={16} />
            )}
            {geo.state === 'loading' ? 'Localisation…' : 'Me localiser'}
          </button>
          <p className={`mloc-geo ${geo.state === 'denied' ? 'is-warn' : ''}`}>{geoMessage}</p>

          <div className="mloc-apps">
            {apps.map((app) => (
              <a
                key={app.key}
                className="mloc-app"
                href={app.href}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => setOpen(false)}
              >
                {app.label}
              </a>
            ))}
          </div>
        </div>
      </BottomSheet>
    </span>
  );
}
