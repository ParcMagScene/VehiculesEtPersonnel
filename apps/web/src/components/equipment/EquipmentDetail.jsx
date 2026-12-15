import {
  Calendar,
  CheckCircle,
  ChevronRight,
  Clipboard,
  DollarSign,
  Edit2,
  ExternalLink,
  Eye,
  FileText,
  Hash,
  Map,
  MapPin,
  Package,
  Printer,
  QrCode,
  ShieldCheck,
  Star,
  Tag,
  Timer,
  Trash2,
  Wrench,
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { useEffect, useState } from 'react';

import {
  Button,
  DateField,
  Drawer,
  FormField,
  InlineAlert,
  Input,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  Tooltip,
} from '@/design-system';

import { ACCENT_COLORS, STATUS_COLORS } from '../../constants/colors';
import { useRetainedValue } from '../../hooks/useRetainedValue';
import api from '../../utils/api';
import { safeDate } from '../../utils/formatUtils';
import { resolveGenericImage } from '../../utils/genericImages';
import {
  formatDateFR,
  formatRelativeDays,
  STATUS_COLORS as CONTROL_STATUS_COLORS,
  STATUS_LABELS as CONTROL_STATUS_LABELS,
} from '../controles/utils';
import PvDocumentsSection from '../pv-import/PvDocumentsSection';
import {
  APP_BASE_URL,
  cleanName,
  EQUIPMENT_STATUS,
  SAV_PRIORITY,
  SAV_STATUS,
  SAV_TYPES,
} from './equipmentConstants';
import {
  getCategoryHierarchy,
  matchLogoToBrand,
  matchPhotoToEquipment,
  toThumbUrl,
} from './equipmentUtils';

// ───────────────────────────────────────────────────────────────
// Section "Contrôles périodiques" affichée dans le détail équipement.
// Fetch dédié via /api/controls/equipment/equipment/:id (les contrôles
// ne sont pas embarqués dans le payload equipment).
// ───────────────────────────────────────────────────────────────
function EquipmentControlsSection({ equipmentId }) {
  const [items, setItems] = useState(null); // null = loading, [] = vide
  useEffect(() => {
    let cancelled = false;
    if (!equipmentId) return;
    api
      .getControlsForEntity('equipment', equipmentId)
      .then((r) => {
        if (!cancelled) setItems(r?.success ? r.data || [] : []);
      })
      .catch(() => {
        if (!cancelled) setItems([]);
      });
    return () => {
      cancelled = true;
    };
  }, [equipmentId]);

  if (items === null) return null; // loading silencieux (pas de spinner intrusif)

  return (
    <div className={`eq-detail-section${items.length === 0 ? ' is-empty' : ''}`}>
      <h3>
        <ShieldCheck size={16} /> Contrôles périodiques ({items.length})
      </h3>
      {items.length === 0 ? (
        <p className="eq-detail-empty">Aucun contrôle planifié</p>
      ) : (
        <div className="eq-detail-list">
          {items.map((c) => {
            const colors = CONTROL_STATUS_COLORS[c.status] || CONTROL_STATUS_COLORS.A_FAIRE;
            const isLate = c.status === 'EN_RETARD' || c.status === 'MANQUE';
            return (
              <div
                key={c.id}
                className="eq-ticket-item"
                style={{ borderLeft: `3px solid ${colors.border}` }}
              >
                <div className="eq-ticket-header">
                  <span className="eq-ticket-type">{c.type_code}</span>
                  <span
                    className={[
                      'eq-ticket-status',
                      colors.bg ? 'u-dyn-background' : '',
                      colors.fg ? 'u-dyn-color' : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                    style={{ '--u-background': colors.bg, '--u-color': colors.fg }}
                  >
                    {CONTROL_STATUS_LABELS[c.status] || c.status}
                  </span>
                </div>
                <strong>{c.type_name}</strong>
                <div className="eq-ticket-meta">
                  <span
                    className={(isLate ? '#991b1b' : undefined) ? 'u-dyn-color' : undefined}
                    style={{ '--u-color': isLate ? '#991b1b' : undefined }}
                  >
                    Échéance : {formatDateFR(c.next_due_date)}
                    {c.next_due_date ? ` · ${formatRelativeDays(c.next_due_date)}` : ''}
                  </span>
                  {c.last_done_date && <span>Dernier : {formatDateFR(c.last_done_date)}</span>}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function localTodayIso() {
  const today = new Date();
  const offset = today.getTimezoneOffset();
  return new Date(today.getTime() - offset * 60_000).toISOString().slice(0, 10);
}

function EquipmentUsageSection({ equipmentId }) {
  const [items, setItems] = useState(null);
  const [showForm, setShowForm] = useState(false);
  const [date, setDate] = useState(localTodayIso);
  const [hours, setHours] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const loadHistory = async () => {
    const response = await api.getEquipmentUsageHistory(equipmentId);
    setItems(response?.data || []);
  };

  useEffect(() => {
    let cancelled = false;
    api
      .getEquipmentUsageHistory(equipmentId)
      .then((response) => {
        if (!cancelled) setItems(response?.data || []);
      })
      .catch((requestError) => {
        if (!cancelled) setError(requestError.message);
      });
    return () => {
      cancelled = true;
    };
  }, [equipmentId]);

  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.addEquipmentUsageRecord(equipmentId, {
        usage_date: date,
        hours: Number(hours),
      });
      await loadHistory();
      setShowForm(false);
      setDate(localTodayIso());
      setHours('');
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={`eq-detail-section${items?.length ? '' : ' is-empty'}`}>
      <h3>
        <Timer size={16} /> Temps d'utilisation ({items?.length || 0})
      </h3>
      {error && <InlineAlert variant="error">{error}</InlineAlert>}
      <Button
        variant="secondary"
        onClick={() => {
          setError(null);
          setShowForm(true);
        }}
      >
        <Timer size={14} /> Ajouter un relevé
      </Button>
      {items === null ? (
        <p className="eq-detail-empty">Chargement de l'historique…</p>
      ) : items.length === 0 ? (
        <p className="eq-detail-empty">Aucun relevé enregistré</p>
      ) : (
        <div className="eq-detail-list">
          {items.map((item) => (
            <div className="eq-ticket-item" key={item.id}>
              <div className="eq-ticket-header">
                <strong>{item.hours} h</strong>
                <span>{formatDateFR(item.usageDate || item.usage_date)}</span>
              </div>
              {item.recordedByName && (
                <div className="eq-ticket-meta">Saisi par {item.recordedByName}</div>
              )}
            </div>
          ))}
        </div>
      )}
      <Modal open={showForm} onClose={() => !busy && setShowForm(false)} size="sm">
        <ModalHeader onClose={() => !busy && setShowForm(false)}>
          Temps d'utilisation — relevé
        </ModalHeader>
        <ModalBody>
          <form id={`equipment-usage-form-${equipmentId}`} onSubmit={submit}>
            <FormField label="Temps d'utilisation (heures)" required>
              <Input
                type="number"
                min="0"
                step="any"
                required
                value={hours}
                onChange={(event) => setHours(event.target.value)}
                autoFocus
              />
            </FormField>
            <FormField label="Date du relevé" required>
              <DateField required value={date} onChange={(value) => setDate(value)} />
            </FormField>
            {error && <InlineAlert variant="error">{error}</InlineAlert>}
          </form>
        </ModalBody>
        <ModalFooter>
          <Button variant="ghost" onClick={() => setShowForm(false)} disabled={busy}>
            Annuler
          </Button>
          <Button
            variant="primary"
            type="submit"
            form={`equipment-usage-form-${equipmentId}`}
            disabled={busy || !date || hours === ''}
          >
            {busy ? 'Enregistrement…' : 'Enregistrer'}
          </Button>
        </ModalFooter>
      </Modal>
    </div>
  );
}

const EquipmentDetailContent = ({
  eq,
  _isAdmin,
  compact = false,
  _onEdit,
  _onCreateTicket,
  _onDelete,
  _onSerialize,
  _onPrintLabel,
  _onPrintSheet,
  photosList,
  logosList,
  favoriteIds,
  watchIds,
  onToggleList,
  onOpenTicketDialog,
  onOpenDepotMap,
  categories: catList,
}) => {
  const st = EQUIPMENT_STATUS[eq.status] || EQUIPMENT_STATUS.available;
  const isReferenceGroup = Boolean(eq.isReferenceGroup);
  const [showQR, setShowQR] = useState(false);
  const photo = matchPhotoToEquipment(photosList || [], eq);
  const logo = matchLogoToBrand(logosList || [], eq.brand_canonical || eq.brand);
  const qrUrl = eq.uid ? `${APP_BASE_URL}/#/mobile/equipment/${eq.uid}` : null;
  const isFav = favoriteIds?.has(eq.id);
  const isWatch = watchIds?.has(eq.id);
  const hierarchy = getCategoryHierarchy(eq, catList || []);
  const genericImg = !photo ? resolveGenericImage(eq, hierarchy) : null;
  const detailPhotoSrc = photo ? toThumbUrl(photo, compact ? 160 : 240) : genericImg;

  return (
    <div className="eq-detail-body">
      {/* Hero: Photo + Identité */}
      <div className="eq-detail-hero">
        {detailPhotoSrc && (
          <div className={`eq-detail-photo${!photo && genericImg ? ' eq-generic' : ''}`}>
            <img src={detailPhotoSrc} alt={cleanName(eq.name)} loading="lazy" />
          </div>
        )}
        <div className="eq-detail-identity">
          <h2 className="eq-detail-name">
            {eq.categoryIcon || eq.category_icon || '📦'} {cleanName(eq.name)}
          </h2>
          <div className="eq-detail-meta-row">
            <span
              className={['eq-detail-status', st.color ? 'u-dyn-background' : '']
                .filter(Boolean)
                .join(' ')}
              style={{ '--u-background': st.color }}
            >
              {st.icon} {st.label}
            </span>
            {logo && (
              <img
                className="eq-detail-brand-img"
                src={logo}
                alt={eq.brand_canonical || eq.brand}
                loading="lazy"
                title={eq.brand_canonical || eq.brand}
              />
            )}
          </div>
          {eq.uid && !isReferenceGroup && (
            <div className="eq-detail-uid-row">
              <Hash size={14} />
              <code className="eq-uid-code">{eq.uid}</code>
              <Tooltip content="Afficher QR Code">
                <Button variant="ghost" className="eq-btn-qr" onClick={() => setShowQR(!showQR)}>
                  <QrCode size={16} />
                </Button>
              </Tooltip>
              {onToggleList && (
                <>
                  <Tooltip content={isFav ? 'Retirer des favoris' : 'Ajouter aux favoris'}>
                    <Button
                      variant="ghost"
                      className={`eq-btn-list-star ${isFav ? 'active' : ''}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleList(eq.id, 'favorite');
                      }}
                    >
                      <Star size={16} fill={isFav ? STATUS_COLORS.warning : 'none'} />
                    </Button>
                  </Tooltip>
                  <Tooltip
                    content={isWatch ? 'Retirer de la surveillance' : 'Mettre en surveillance'}
                  >
                    <Button
                      variant="ghost"
                      className={`eq-btn-list-eye ${isWatch ? 'active' : ''}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleList(eq.id, 'watch');
                      }}
                    >
                      <Eye size={16} />
                    </Button>
                  </Tooltip>
                </>
              )}
            </div>
          )}
          {showQR && qrUrl && (
            <div className="eq-qr-block">
              {eq.qrcode ? (
                <img
                  src={eq.qrcode}
                  alt={`QR ${eq.uid}`}
                  width={compact ? 120 : 180}
                  height={compact ? 120 : 180}
                />
              ) : (
                <QRCodeSVG value={qrUrl} size={compact ? 120 : 180} level="M" includeMargin />
              )}
              <span className="eq-qr-url">{qrUrl}</span>
            </div>
          )}
        </div>
      </div>

      {/* Hiérarchie catégorie */}
      {hierarchy && (
        <div className="eq-detail-hierarchy">
          {hierarchy.family && (
            <span
              className={[
                'eq-hier-badge eq-hier-family',
                hierarchy.family.color || ACCENT_COLORS.indigo ? 'u-dyn-background' : '',
              ]
                .filter(Boolean)
                .join(' ')}
              style={{ '--u-background': hierarchy.family.color || ACCENT_COLORS.indigo }}
            >
              {hierarchy.family.icon || '📦'} {hierarchy.family.name}
            </span>
          )}
          {hierarchy.subfamily && (
            <>
              <ChevronRight size={12} className="eq-hier-sep" />
              <span className="eq-hier-badge eq-hier-sub">{hierarchy.subfamily.name}</span>
            </>
          )}
          {hierarchy.category && (
            <>
              <ChevronRight size={12} className="eq-hier-sep" />
              <span className="eq-hier-badge eq-hier-cat">{hierarchy.category.name}</span>
            </>
          )}
        </div>
      )}

      {/* Informations */}
      <div className="eq-detail-grid eq-detail-info-grid">
        {eq.reference && (
          <div className="eq-detail-field">
            <span className="eq-field-label">
              <Tag size={14} /> Référence
            </span>
            <span className="eq-field-value">{eq.reference}</span>
          </div>
        )}
        {(eq.serialNumber || eq.serial_number) && !isReferenceGroup && (
          <div className="eq-detail-field">
            <span className="eq-field-label">
              <Clipboard size={14} /> N° série
            </span>
            <span className="eq-field-value">{eq.serialNumber || eq.serial_number}</span>
          </div>
        )}
        {(eq.numeroMag || eq.numero_mag) && !isReferenceGroup && (
          <div className="eq-detail-field">
            <span className="eq-field-label">
              <Hash size={14} /> N° MAG
            </span>
            <span className="eq-field-value">{eq.numeroMag || eq.numero_mag}</span>
          </div>
        )}
        {eq.brand && (
          <div className="eq-detail-field">
            <span className="eq-field-label">🏭 Marque</span>
            <span className="eq-field-value">{eq.brand_canonical || eq.brand}</span>
          </div>
        )}
        {(eq.stockQuantity || eq.stock_quantity) > 1 && (
          <div className="eq-detail-field">
            <span className="eq-field-label">
              <Package size={14} /> Quantité
            </span>
            <span className="eq-field-value">{eq.stockQuantity || eq.stock_quantity}</span>
          </div>
        )}
        {(eq.location_zone || eq.locationZone || eq.location) && (
          <div className="eq-detail-field eq-field-wide">
            <span className="eq-field-label">
              <MapPin size={14} /> Zone dépôt
            </span>
            <span className="eq-field-value">
              {eq.location_zone || eq.locationZone
                ? `${eq.location_depot || eq.locationDepot ? `D${eq.location_depot || eq.locationDepot} — ` : ''}${eq.location_zone || eq.locationZone}${eq.location_code || eq.locationCode ? ` — ${eq.location_code || eq.locationCode}` : ''}${eq.location_floor || eq.locationFloor ? ` (${eq.location_floor || eq.locationFloor})` : ''}`
                : eq.location}
              {(eq.location_zone || eq.locationZone) && onOpenDepotMap && (
                <Tooltip content="Voir sur le plan" position="bottom">
                  <Button
                    variant="ghost"
                    className="eq-zone-map-btn"
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenDepotMap(eq.location_zone || eq.locationZone, eq.name);
                    }}
                  >
                    <Map size={13} /> Plan
                  </Button>
                </Tooltip>
              )}
            </span>
          </div>
        )}
        {(eq.purchaseDate || eq.purchase_date) && (
          <div className="eq-detail-field">
            <span className="eq-field-label">
              <Calendar size={14} /> Achat
            </span>
            <span className="eq-field-value">{safeDate(eq.purchaseDate || eq.purchase_date)}</span>
          </div>
        )}
        {(eq.purchasePrice || eq.purchase_price) && (
          <div className="eq-detail-field">
            <span className="eq-field-label">
              <DollarSign size={14} /> Prix
            </span>
            <span className="eq-field-value">
              {parseFloat(eq.purchasePrice || eq.purchase_price).toFixed(2)} €
            </span>
          </div>
        )}
        {(eq.warrantyEnd || eq.warranty_end) && (
          <div className="eq-detail-field">
            <span className="eq-field-label">
              <CheckCircle size={14} /> Garantie
            </span>
            <span className="eq-field-value">
              jusqu'au {safeDate(eq.warrantyEnd || eq.warranty_end)}
            </span>
          </div>
        )}
      </div>

      {/* Notes */}
      {eq.notes && (
        <div className="eq-detail-notes">
          <h4>📝 Notes</h4>
          <p>{eq.notes}</p>
        </div>
      )}

      {/* Contrôles périodiques (VGP levage, EPI, Q18 électrique, etc.) */}
      {!isReferenceGroup && <EquipmentControlsSection equipmentId={eq.id} />}

      {/* Relevés manuels réservés aux équipements sérialisés */}
      {!isReferenceGroup &&
        (eq.isSerialized ||
          eq.is_serialized ||
          eq.serialNumber?.trim() ||
          eq.serial_number?.trim()) && <EquipmentUsageSection equipmentId={eq.id} />}

      {/* PV de contrôle importés (rapports DEKRA / Apave / Socotec…) */}
      {!isReferenceGroup && <PvDocumentsSection entityType="equipment" entityId={eq.id} />}

      {/* Interventions SAV */}
      {!isReferenceGroup &&
        (() => {
          const tickets = eq.savTickets || [];
          const activeTickets = tickets.filter(
            (t) =>
              t.status === 'open' || t.status === 'in_progress' || t.status === 'waiting_parts',
          );
          const historyTickets = tickets.filter(
            (t) => t.status === 'closed' || t.status === 'resolved',
          );

          if (tickets.length === 0)
            return (
              <div className="eq-detail-section is-empty">
                <h3>
                  <Wrench size={16} /> Interventions SAV
                </h3>
                <p className="eq-detail-empty">Aucune intervention</p>
              </div>
            );

          const renderTicket = (t) => {
            const tst = SAV_STATUS[t.status] || SAV_STATUS.open;
            const pri = SAV_PRIORITY[t.priority] || SAV_PRIORITY.medium;
            return (
              <div
                key={t.id}
                className={`eq-ticket-item ${onOpenTicketDialog ? 'eq-clickable-ticket' : ''}`}
                role="button"
                tabIndex={0}
                onClick={() => onOpenTicketDialog && onOpenTicketDialog(t)}
                style={onOpenTicketDialog ? { cursor: 'pointer' } : {}}
              >
                <div className="eq-ticket-header">
                  <span className="eq-ticket-type">{SAV_TYPES[t.type] || t.type}</span>
                  <span
                    className={['eq-ticket-priority', pri.color ? 'u-dyn-color' : '']
                      .filter(Boolean)
                      .join(' ')}
                    style={{ '--u-color': pri.color }}
                  >
                    {pri.label}
                  </span>
                  <span
                    className={['eq-ticket-status', tst.color ? 'u-dyn-background' : '']
                      .filter(Boolean)
                      .join(' ')}
                    style={{ '--u-background': tst.color }}
                  >
                    {tst.label}
                  </span>
                </div>
                <strong>{t.title}</strong>
                {!compact && t.description && <p>{t.description}</p>}
                {!compact && t.resolution && (
                  <p className="eq-ticket-resolution">✅ {t.resolution}</p>
                )}
                <div className="eq-ticket-meta">
                  <span>
                    {safeDate(t.createdAt)} → {safeDate(t.resolvedAt)}
                  </span>
                  {t.cost != null && t.cost > 0 && <span>{parseFloat(t.cost).toFixed(2)} €</span>}
                </div>
              </div>
            );
          };

          return (
            <>
              {activeTickets.length > 0 && (
                <div className="eq-detail-section">
                  <h3 className="eq-interventions-title">
                    <Wrench size={16} /> Interventions en cours ({activeTickets.length})
                  </h3>
                  <div className="eq-detail-list">{activeTickets.map(renderTicket)}</div>
                </div>
              )}
              <div className={`eq-detail-section${historyTickets.length === 0 ? ' is-empty' : ''}`}>
                <h3>
                  <Wrench size={16} /> Historique interventions ({historyTickets.length})
                </h3>
                {historyTickets.length === 0 ? (
                  <p className="eq-detail-empty">Aucun historique</p>
                ) : (
                  <div className="eq-detail-list">
                    {(compact ? historyTickets.slice(0, 5) : historyTickets).map(renderTicket)}
                    {compact && historyTickets.length > 5 && (
                      <p className="eq-detail-empty eq-detail-empty-more">
                        + {historyTickets.length - 5} autre(s)… Double-cliquez pour tout voir
                      </p>
                    )}
                  </div>
                )}
              </div>
            </>
          );
        })()}
    </div>
  );
};

const EquipmentSlidePanel = ({
  equipment: eq,
  categories,
  _persons,
  photosList,
  logosList,
  favoriteIds,
  watchIds,
  onToggleList,
  onClose,
  onOpenDialog,
  _onEdit,
  onPrintLabel,
  onPrintSheet,
  isAdmin,
  onOpenDepotMap,
}) => {
  // Garde le dernier équipement pendant l'animation de fermeture.
  const currentEq = useRetainedValue(eq);
  if (!currentEq) return null;

  const _st = EQUIPMENT_STATUS[currentEq.status] || EQUIPMENT_STATUS.available;

  return (
    <Drawer
      open={!!eq}
      onClose={onClose}
      side="right"
      width={420}
      inline
      overlay={false}
      className="eq-slide-panel"
      title={
        <span className="eq-slide-title-row">
          <span className="eq-slide-name">{currentEq.reference || cleanName(currentEq.name)}</span>
          <span className="eq-slide-type">
            {currentEq.categoryIcon || currentEq.category_icon || '📦'}{' '}
            {currentEq.categoryName || currentEq.category_name || ''}
          </span>
        </span>
      }
      footer={
        <>
          {onPrintLabel && (
            <Tooltip content="Imprimer étiquette">
              <Button
                variant="secondary"
                className="eq-footer-icon-btn"
                iconOnly
                aria-label="Imprimer étiquette"
                onClick={() => onPrintLabel(currentEq)}
              >
                <Printer size={14} />
              </Button>
            </Tooltip>
          )}
          {onPrintSheet && (
            <Tooltip content="Imprimer la fiche">
              <Button
                variant="secondary"
                className="eq-footer-icon-btn"
                iconOnly
                aria-label="Imprimer la fiche"
                onClick={() => onPrintSheet(currentEq)}
              >
                <FileText size={14} />
              </Button>
            </Tooltip>
          )}
          <Button
            variant="ghost"
            className="eq-slide-open-btn"
            onClick={() => {
              if (onOpenDialog) onOpenDialog(currentEq);
            }}
          >
            <ExternalLink size={14} /> Ouvrir la fiche complète
          </Button>
        </>
      }
    >
      <EquipmentDetailContent
        eq={currentEq}
        isAdmin={isAdmin}
        compact={true}
        photosList={photosList}
        logosList={logosList}
        favoriteIds={favoriteIds}
        watchIds={watchIds}
        onToggleList={onToggleList}
        onOpenDepotMap={onOpenDepotMap}
        categories={categories}
      />
    </Drawer>
  );
};

const EquipmentDetailDialog = ({
  equipment: eq,
  categories,
  _persons,
  isAdmin,
  photosList,
  logosList,
  favoriteIds,
  watchIds,
  onToggleList,
  onClose,
  onEdit,
  onDelete,
  onCreateTicket,
  onOpenTicketDialog,
  _onPrintLabel,
  _onPrintSheet,
  onSerialize,
  onOpenDepotMap,
}) => {
  if (!eq) return null;

  const _st = EQUIPMENT_STATUS[eq.status] || EQUIPMENT_STATUS.available;

  return (
    <Modal open={!!eq} onClose={onClose} size="lg" className="eq-dialog">
      <ModalHeader
        onClose={onClose}
        className="eq-dialog-header"
        rightContent={
          <span
            className={[
              'eq-dialog-cat',
              eq.categoryColor || eq.category_color || ACCENT_COLORS.indigo
                ? 'u-dyn-background'
                : '',
            ]
              .filter(Boolean)
              .join(' ')}
            style={{
              '--u-background': eq.categoryColor || eq.category_color || ACCENT_COLORS.indigo,
            }}
          >
            {eq.categoryIcon || eq.category_icon || '📦'}{' '}
            {eq.categoryName || eq.category_name || ''}
          </span>
        }
      >
        <span className="eq-dialog-name">{eq.reference || cleanName(eq.name)}</span>
      </ModalHeader>
      <ModalBody className="eq-dialog-body">
        <EquipmentDetailContent
          eq={eq}
          isAdmin={isAdmin}
          compact={false}
          photosList={photosList}
          logosList={logosList}
          favoriteIds={favoriteIds}
          watchIds={watchIds}
          onToggleList={onToggleList}
          onOpenTicketDialog={onOpenTicketDialog}
          onOpenDepotMap={onOpenDepotMap}
          categories={categories}
        />
      </ModalBody>
      <ModalFooter className="eq-dialog-footer" align="between">
        <div className="eq-actions-group">
          {onEdit && (
            <Button variant="primary" onClick={() => onEdit(eq)}>
              <Edit2 size={14} /> Modifier
            </Button>
          )}
          {onCreateTicket && (
            <Button variant="secondary" onClick={() => onCreateTicket(eq)}>
              <Wrench size={14} /> Ticket SAV
            </Button>
          )}
          {onOpenDepotMap && (
            <Button
              variant="secondary"
              onClick={() => onOpenDepotMap(eq.location_zone || eq.locationZone || '', eq.name)}
            >
              <MapPin size={14} /> Localisation
            </Button>
          )}
          {isAdmin &&
            onSerialize &&
            ((eq.stockQuantity || eq.stock_quantity || 1) > 1 || !eq.uid) && (
              <Button
                variant="secondary"
                onClick={() => onSerialize(eq)}
                title={
                  (eq.stockQuantity || eq.stock_quantity || 1) > 1
                    ? `Scinder en ${eq.stockQuantity || eq.stock_quantity} entités individuelles avec UID`
                    : 'Attribuer un UID unique à cet équipement'
                }
              >
                <Package size={14} /> Sérialiser
                {(eq.stockQuantity || eq.stock_quantity || 1) > 1
                  ? ` (${eq.stockQuantity || eq.stock_quantity})`
                  : ''}
              </Button>
            )}
        </div>
        {isAdmin && onDelete && (
          <Button variant="danger" onClick={() => onDelete(eq.id)}>
            <Trash2 size={14} /> Supprimer
          </Button>
        )}
      </ModalFooter>
    </Modal>
  );
};

export { EquipmentDetailContent, EquipmentDetailDialog, EquipmentSlidePanel };
