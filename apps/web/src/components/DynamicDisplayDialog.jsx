import './DynamicDisplayDialog.css';

import {
  Briefcase,
  Calendar,
  Clock,
  ExternalLink,
  MapPin,
  MessageSquare,
  Monitor,
  Save,
  User,
} from 'lucide-react';
import { useEffect, useState } from 'react';

import {
  AffaireSelect,
  Button,
  DateField,
  FormField,
  Input,
  LocationSelect,
  ModalLayout,
  Textarea,
} from '@/design-system';

import { ACCENT_COLORS, STATUS_COLORS } from '../constants/colors';
import { useConfirmDialog } from '../hooks/useConfirmDialog';
import { useDirtyForm } from '../hooks/useDirtyForm';
import useLocations from '../hooks/useLocations';
import { useToast } from '../hooks/useToast';
import api from '../utils/api';

// ═══ Constantes ═══
const EVENT_TYPES = {
  preparation: { label: 'Préparation', color: ACCENT_COLORS.indigo, emoji: '🔧' },
  enlevement: { label: 'Enlèvement', color: STATUS_COLORS.warning, emoji: '📦' },
  livraison: { label: 'Livraison', color: STATUS_COLORS.success, emoji: '🚚' },
  depart: { label: 'Départ', color: STATUS_COLORS.info, emoji: '🚀' },
  retour: { label: 'Retour', color: ACCENT_COLORS.violet, emoji: '↩️' },
  recuperation: { label: 'Récupération', color: STATUS_COLORS.danger, emoji: '📥' },
};

const EVENT_CATEGORIES = {
  vente: { label: 'Vente', color: ACCENT_COLORS.violet },
  location: { label: 'Location', color: STATUS_COLORS.warning },
  prestation: { label: 'Prestation', color: STATUS_COLORS.info },
  installation: { label: 'Installation', color: STATUS_COLORS.success },
};

// ═══ Composant Principal ═══
function DynamicDisplayDialog({ event, defaultDate, defaultAffaireId, onSave, onClose }) {
  const toast = useToast();
  const { confirm, ConfirmDialogRenderer } = useConfirmDialog();
  const [saving, setSaving] = useState(false);
  const [affaires, setAffaires] = useState([]);
  const [affairesLoading, setAffairesLoading] = useState(true);
  const [affairesError, setAffairesError] = useState('');
  const { locations, loading: locationsLoading, error: locationsError } = useLocations();

  const isEdit = !!event;

  // Form state
  const [form, setForm] = useState({
    affaireId: defaultAffaireId || '',
    type: 'preparation',
    category: 'prestation',
    date: defaultDate || new Date().toISOString().slice(0, 10),
    period: 'AM',
    time: '',
    comment: '',
    client: '',
    location: '',
  });
  const [locationCoords, setLocationCoords] = useState(null);

  const { resetDirty, guardClose } = useDirtyForm(form, { confirmer: confirm });
  const handleSafeClose = guardClose(onClose);

  // Init from existing event
  useEffect(() => {
    if (event) {
      setForm({
        affaireId: event.affaireId || '',
        type: event.type || 'preparation',
        category: event.category || 'prestation',
        date: event.date || defaultDate || new Date().toISOString().slice(0, 10),
        period: event.period || 'AM',
        time: event.time || '',
        comment: event.comment || '',
        client: event.client || '',
        location: event.location || '',
      });
    }
  }, [event, defaultDate]);

  // Charger les affaires pour le sélecteur partagé
  useEffect(() => {
    let active = true;
    setAffairesLoading(true);
    api
      .getAffaires()
      .then((data) => {
        if (!active) return;
        setAffaires(Array.isArray(data) ? data : data?.affaires || []);
        setAffairesError('');
      })
      .catch(() => {
        if (active) setAffairesError('Impossible de charger les affaires.');
      })
      .finally(() => {
        if (active) setAffairesLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleSelectLocation = (value, location) => {
    setForm((f) => ({ ...f, location: value || '' }));
    if (location?.lat && location?.lng) {
      setLocationCoords({ lat: location.lat, lng: location.lng });
    } else {
      setLocationCoords(null);
    }
  };

  const handleSelectAffaire = (value, aff) => {
    if (!aff) {
      setForm((f) => ({ ...f, affaireId: '' }));
      return;
    }
    const id =
      aff.affaireNumber || aff.numeroAffaire || aff.numero_affaire || aff.id || value || '';
    setForm((f) => ({
      ...f,
      affaireId: id,
      client: aff.client || aff.clientName || aff.nom || f.client,
      location: aff.location || aff.lieu || f.location,
    }));
  };

  const updateField = (field, value) => {
    setForm((f) => ({ ...f, [field]: value }));
  };

  const handleSave = async () => {
    // Validation
    if (!form.type) {
      toast.warning("Veuillez sélectionner un type d'événement");
      return;
    }
    if (!form.date) {
      toast.warning('Veuillez sélectionner une date');
      return;
    }

    setSaving(true);
    try {
      // Convertir camelCase vers snake_case pour l'API
      const payload = {
        affaire_id: form.affaireId || null,
        type: form.type,
        category: form.category || null,
        date: form.date,
        period: form.period || null,
        time: form.time || null,
        comment: form.comment || null,
        client: form.client || null,
        location: form.location || null,
      };

      if (isEdit) {
        await api.updateDisplayEvent(event.id, payload);
        toast.success('Événement modifié');
      } else {
        await api.createDisplayEvent(payload);
        toast.success('Événement créé');
      }
      resetDirty();
      onSave?.();
      onClose();
    } catch (err) {
      toast.error('Erreur : ' + err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <ModalLayout
        open
        onClose={handleSafeClose}
        size="lg"
        title={isEdit ? "Modifier l'événement" : "Nouvel événement d'affichage"}
        icon={<Monitor size={20} />}
        className="display-dialog"
        footer={
          <>
            <Button variant="ghost" onClick={handleSafeClose}>
              Annuler
            </Button>
            <Button variant="primary" onClick={handleSave} disabled={saving}>
              <Save size={15} />
              {saving ? 'Enregistrement...' : isEdit ? 'Modifier' : 'Créer'}
            </Button>
          </>
        }
      >
        {/* Body */}
        <div className="dialog-body">
          {/* Type */}
          <FormField
            className="form-group"
            label="Type d'événement"
            required
            style={{ marginBottom: 16 }}
          >
            <div className="type-selector">
              {Object.entries(EVENT_TYPES).map(([key, info]) => (
                <span
                  key={key}
                  className={[
                    `type-chip ${form.type === key ? 'selected' : ''}`,
                    form.type === key && info.color ? 'u-dyn-background' : '',
                    form.type === key && info.color ? 'u-dyn-border-color' : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  style={
                    form.type === key
                      ? { '--u-background': info.color, '--u-border-color': info.color }
                      : {}
                  }
                  onClick={() => updateField('type', key)}
                >
                  {info.emoji} {info.label}
                </span>
              ))}
            </div>
          </FormField>

          {/* Catégorie */}
          <FormField className="form-group" label="Catégorie" style={{ marginBottom: 16 }}>
            <div className="category-selector">
              {Object.entries(EVENT_CATEGORIES).map(([key, info]) => (
                <span
                  key={key}
                  className={[
                    `cat-pill ${form.category === key ? 'selected' : ''}`,
                    form.category === key && info.color ? 'u-dyn-background' : '',
                    form.category === key && info.color ? 'u-dyn-border-color' : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  style={
                    form.category === key
                      ? { '--u-background': info.color, '--u-border-color': info.color }
                      : {}
                  }
                  onClick={() => updateField('category', key)}
                >
                  {info.label}
                </span>
              ))}
            </div>
          </FormField>

          {/* Affaire + Client */}
          <div className="form-row">
            <FormField
              className="form-group"
              label={
                <>
                  <Briefcase size={12} /> Affaire
                </>
              }
            >
              <AffaireSelect
                value={form.affaireId}
                onChange={handleSelectAffaire}
                affaires={affaires}
                loading={affairesLoading}
                error={affairesError}
                placeholder="Sélectionner une affaire…"
              />
            </FormField>
            <FormField
              className="form-group"
              label={
                <>
                  <User size={12} /> Client
                </>
              }
            >
              <Input
                type="text"
                value={form.client}
                onChange={(e) => updateField('client', e.target.value)}
                placeholder="Nom du client"
              />
            </FormField>
          </div>

          {/* Date + Période */}
          <div className="form-row">
            <FormField
              className="form-group"
              label={
                <>
                  <Calendar size={12} /> Date
                </>
              }
              required
            >
              <DateField value={form.date} onChange={(value) => updateField('date', value)} />
            </FormField>
            <FormField
              className="form-group"
              label={
                <>
                  <Clock size={12} /> Heure (optionnel)
                </>
              }
            >
              <Input
                type="time"
                value={form.time}
                onChange={(e) => updateField('time', e.target.value)}
              />
            </FormField>
          </div>

          {/* Période Matin/Après-midi */}
          <FormField className="form-group" label="Période" style={{ marginBottom: 16 }}>
            <div className="period-toggle">
              <Button
                variant="ghost"
                type="button"
                className={`period-btn ${form.period === 'AM' ? 'selected' : ''}`}
                onClick={() => updateField('period', 'AM')}
              >
                🌅 Matin
              </Button>
              <Button
                variant="ghost"
                type="button"
                className={`period-btn ${form.period === 'PM' ? 'selected' : ''}`}
                onClick={() => updateField('period', 'PM')}
              >
                ☀️ Après-midi
              </Button>
            </div>
          </FormField>

          {/* Lieu */}
          <FormField
            className="form-group"
            label={
              <>
                <MapPin size={12} /> Lieu
              </>
            }
            style={{ marginBottom: 16 }}
          >
            <div
              className="u-dyn-gap"
              style={{ display: 'flex', '--u-gap': '6px', alignItems: 'center' }}
            >
              <LocationSelect
                aria-label="Lieu"
                value={form.location}
                onChange={handleSelectLocation}
                locations={locations}
                loading={locationsLoading}
                error={locationsError}
                placeholder="Dépôt Locmat, salle des fêtes..."
                valueKey="address"
              />
              {(locationCoords || form.location) && (
                <a
                  className="u-dyn-color"
                  href={
                    locationCoords
                      ? `https://www.google.com/maps/search/?api=1&query=${locationCoords.lat},${locationCoords.lng}`
                      : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(form.location)}`
                  }
                  target="_blank"
                  rel="noopener noreferrer"
                  title="Ouvrir dans Google Maps"
                  style={{ '--u-color': 'var(--theme-primary)', flexShrink: 0 }}
                >
                  <ExternalLink size={16} />
                </a>
              )}
            </div>
          </FormField>

          {/* Commentaire */}
          <FormField
            className="form-group"
            label={
              <>
                <MessageSquare size={12} /> Commentaire
              </>
            }
          >
            <Textarea
              value={form.comment}
              onChange={(e) => updateField('comment', e.target.value)}
              placeholder="Détails supplémentaires..."
              rows={3}
            />
          </FormField>
        </div>
      </ModalLayout>
      {ConfirmDialogRenderer}
    </>
  );
}

export default DynamicDisplayDialog;
