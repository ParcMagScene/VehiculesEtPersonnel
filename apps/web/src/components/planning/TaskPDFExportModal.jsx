/* eslint-disable no-misleading-character-class */
import './TaskPDFExportModal.css';

import {
  Briefcase,
  Calendar,
  Check,
  CheckSquare,
  Clock,
  Eye,
  FileDown,
  Loader2,
  MapPin,
  Minus,
  Printer,
  Square,
  User,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import {
  Button,
  EmptyState,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  Toolbar,
  ToolbarGroup,
} from '@/design-system';

import { STATUS } from '../../constants';
import {
  ACCENT_COLORS,
  EVENT_TYPE_COLORS,
  PLANNING_SECTIONS,
  STATUS_COLORS,
} from '../../constants/colors';
import { AFFAIRE_TYPE_INFO } from '../../utils/affaireConstants';
import api from '../../utils/api';
import { safeParseDate } from '../../utils/dateUtils';
import { formatDateFr, formatRolledBadgeDate } from '../../utils/formatUtils';

// ═══ Sections (depuis colorConstants) ═══
const SECTIONS = {
  ...PLANNING_SECTIONS,
  evenements: { label: 'Autres Événements', emoji: '📌', color: STATUS_COLORS.neutral },
  manual: { ...PLANNING_SECTIONS.manual, color: 'var(--theme-text-secondary)' },
};

const SECTION_ALIASES = {
  enlevement: 'courses',
  retour: 'courses',
  recuperation: 'courses',
  retrait_client: 'courses',
  retour_client: 'courses',
};
const normalizeSection = (sec) => SECTION_ALIASES[sec] || sec;

const EVENT_TYPES = {
  ...EVENT_TYPE_COLORS,
  preparation: { ...EVENT_TYPE_COLORS.preparation, color: ACCENT_COLORS.cyanDark },
};

const STATUS_ICONS = {
  pending: '○',
  in_progress: '◐',
  done: '●',
  cancelled: '✕',
};

const STATUS_LABELS = {
  pending: 'À faire',
  in_progress: 'En cours',
  done: 'Fait',
  cancelled: 'Annulé',
};

const mapEventToSection = (event) => {
  const type = event.type;
  const cat = event.category;
  if (type === 'preparation') {
    if (cat === 'location') return 'prep_locations';
    if (cat === 'prestation') return 'prep_prestations';
    if (cat === 'vente') return 'prep_ventes';
    if (cat === 'installation') return 'prep_installations';
    return 'prep_locations';
  }
  if (type === 'enlevement') return 'courses';
  if (type === 'depart') return 'depart';
  if (type === 'livraison') return 'courses';
  if (type === 'retour') return 'courses';
  if (type === 'recuperation') return 'courses';
  if (type === 'installation') return 'installation';
  if (type === 'montage') return 'montage';
  if (type === 'demontage') return 'demontage';
  return 'evenements';
};

const _mapAffaireToSection = (affaire) => {
  const info = AFFAIRE_TYPE_INFO[affaire.type];
  return info ? info.section : 'manual';
};

function TaskPDFExportModal({
  date,
  dateFrom,
  dateTo,
  tasks,
  affaires = [],
  displayEvents = [],
  googleRdvEvents = [],
  planningAssignments = [],
  _persons = [],
  onClose,
}) {
  const [selectedIds, setSelectedIds] = useState(new Set());
  const initializedRef = useRef(false);
  const [pdfUrl, setPdfUrl] = useState(null);
  const [generating, setGenerating] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const pdfFrameRef = useRef(null);
  const rangeStart = dateFrom || date;
  const rangeEnd = dateTo || date;
  const isDateRange = rangeStart !== rangeEnd;
  const exportOrientation = isDateRange ? 'landscape' : 'portrait';

  const isInExportRange = useCallback(
    (value) => {
      const itemDate = String(value || '').slice(0, 10);
      return itemDate >= rangeStart && itemDate <= rangeEnd;
    },
    [rangeStart, rangeEnd],
  );

  // ── Map multi-affectations : "entityType:entityId" → [{personId, firstName, lastName}] ──
  const assignmentsByEntity = useMemo(() => {
    const map = new Map();
    (planningAssignments || []).forEach((a) => {
      const key = `${a.entityType}:${a.entityId}`;
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(a);
    });
    return map;
  }, [planningAssignments]);

  // Helper: get assigned persons for an entity
  const getAssignments = useCallback(
    (entityType, entityId) => {
      return assignmentsByEntity.get(`${entityType}:${entityId}`) || [];
    },
    [assignmentsByEntity],
  );

  // ── Construire les items par section (identique au planning) ──
  const { allItems, grouped, activeSections } = useMemo(() => {
    const items = [];
    const groups = {};
    Object.keys(SECTIONS).forEach((k) => {
      groups[k] = [];
    });

    // 1) Tâches manuelles (exclure uniquement les tâches terminées)
    (tasks || [])
      .filter((t) => t.status !== STATUS.DONE && isInExportRange(t.date))
      .forEach((t) => {
        const sec = normalizeSection(t.section || 'manual');
        const item = { uid: `task-${t.id}`, type: 'task', section: sec, data: t };
        items.push(item);
        if (!groups[sec]) groups[sec] = [];
        groups[sec].push(item);
      });

    // 2) Affaires — exclues de l'export PDF (les tâches liées suffisent)

    // 3) Événements d'affichage non liés à des tâches (exclure les terminés)
    const linkedEventIds = new Set(
      (tasks || []).filter((t) => t.displayEventId).map((t) => t.displayEventId),
    );
    (displayEvents || [])
      .filter(
        (ev) => !linkedEventIds.has(ev.id) && ev.status !== STATUS.DONE && isInExportRange(ev.date),
      )
      .forEach((ev) => {
        const sec = normalizeSection(mapEventToSection(ev));
        const item = { uid: `event-${ev.id}`, type: 'event', section: sec, data: ev };
        items.push(item);
        if (!groups[sec]) groups[sec] = [];
        groups[sec].push(item);
      });

    // 4) Google Calendar RDV
    (googleRdvEvents || [])
      .filter((ev) => isInExportRange(ev.start?.dateTime || ev.start?.date))
      .forEach((ev) => {
        const item = { uid: `gcal-${ev.id}`, type: 'gcal', section: 'rdv', data: ev };
        items.push(item);
        if (!groups.rdv) groups.rdv = [];
        groups.rdv.push(item);
      });

    // 5) Dédupliquer : retirer les tâches dont l'affaire est déjà affichée dans la même section
    const extractAffNum = (str) => {
      const m = (str || '').match(/\bAF\s*\d{4,}/i);
      return m ? m[0].toUpperCase().replace(/\s+/g, '') : '';
    };
    Object.keys(groups).forEach((sec) => {
      const sectionItems = groups[sec];
      const affaireNums = new Set(
        sectionItems
          .filter((i) => i.type === 'affaire' || i.type === 'affaire-rdv')
          .map((i) => (i.data.numeroAffaire || '').toUpperCase())
          .filter(Boolean),
      );
      if (affaireNums.size === 0) return;
      const toRemove = new Set();
      sectionItems.forEach((i) => {
        if (i.type !== 'task') return;
        const t = i.data;
        const taskAffNum = (t.affaireNum || '').toUpperCase() || extractAffNum(t.title);
        if (taskAffNum && affaireNums.has(taskAffNum)) toRemove.add(i.uid);
      });
      if (toRemove.size > 0) {
        groups[sec] = sectionItems.filter((i) => !toRemove.has(i.uid));
      }
    });
    // Reconstruire items sans les doublons retirés
    const removedUids = new Set();
    Object.values(groups).forEach((arr) => {
      arr.forEach((i) => removedUids.add(i.uid));
    });
    const dedupedItems = items.filter((i) => removedUids.has(i.uid));

    const active = Object.keys(SECTIONS).filter((k) => (groups[k] || []).length > 0);
    return { allItems: dedupedItems, grouped: groups, activeSections: active };
  }, [tasks, displayEvents, googleRdvEvents, isInExportRange]);

  // Initialiser avec tout sélectionné (une seule fois)
  useEffect(() => {
    if (allItems.length > 0 && !initializedRef.current) {
      initializedRef.current = true;
      setSelectedIds(new Set(allItems.map((i) => i.uid)));
    }
  }, [allItems]);

  // Extraire les IDs sélectionnés par type
  const getSelectedPayload = useCallback(() => {
    const taskIds = [],
      affaireIds = new Set(),
      eventIds = [],
      gcalEvents = [];
    allItems.forEach((item) => {
      if (!selectedIds.has(item.uid)) return;
      if (item.type === 'task') taskIds.push(item.data.id);
      else if (item.type === 'affaire' || item.type === 'affaire-rdv') {
        affaireIds.add(item.data.id);
      } else if (item.type === 'event') eventIds.push(item.data.id);
      else if (item.type === 'gcal')
        gcalEvents.push({
          summary: item.data.summary || 'RDV',
          start: item.data.start?.dateTime || item.data.start?.date || '',
          end: item.data.end?.dateTime || item.data.end?.date || '',
          location: item.data.location || '',
          affaire: item.data.affaire || '',
        });
    });
    return { taskIds, affaireIds: [...affaireIds], eventIds, gcalEvents };
  }, [allItems, selectedIds]);

  // Générer l'aperçu PDF
  const generatePreview = useCallback(async () => {
    if (selectedIds.size === 0) {
      setPdfUrl(null);
      return;
    }
    setGenerating(true);
    try {
      const sel = getSelectedPayload();
      const blob = await api.exportTasksPdf(
        date,
        sel.taskIds,
        sel.affaireIds,
        sel.eventIds,
        sel.gcalEvents,
        { dateFrom: rangeStart, dateTo: rangeEnd, orientation: exportOrientation },
      );
      if (pdfUrl) URL.revokeObjectURL(pdfUrl);
      setPdfUrl(URL.createObjectURL(blob));
    } catch (err) {
      console.error('Erreur aperçu PDF:', err);
    } finally {
      setGenerating(false);
    }
  }, [date, rangeStart, rangeEnd, exportOrientation, selectedIds, pdfUrl, getSelectedPayload]);

  useEffect(() => {
    if (selectedIds.size === 0) {
      setPdfUrl(null);
      return;
    }
    const timer = setTimeout(() => generatePreview(), 400);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedIds, date, rangeStart, rangeEnd]);

  useEffect(() => {
    return () => {
      if (pdfUrl) URL.revokeObjectURL(pdfUrl);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const toggleItem = (uid) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(uid)) next.delete(uid);
      else next.add(uid);
      return next;
    });
  };

  const toggleSection = (sectionKey) => {
    const sectionUids = (grouped[sectionKey] || []).map((i) => i.uid);
    const allSelected = sectionUids.every((uid) => selectedIds.has(uid));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      sectionUids.forEach((uid) => {
        if (allSelected) next.delete(uid);
        else next.add(uid);
      });
      return next;
    });
  };

  const toggleAll = () => {
    const allUids = allItems.map((i) => i.uid);
    setSelectedIds(selectedIds.size === allUids.length ? new Set() : new Set(allUids));
  };

  const sectionState = (sectionKey) => {
    const uids = (grouped[sectionKey] || []).map((i) => i.uid);
    if (uids.length === 0) return 'none';
    const sel = uids.filter((uid) => selectedIds.has(uid)).length;
    if (sel === 0) return 'none';
    if (sel === uids.length) return 'all';
    return 'partial';
  };

  const handleDownload = async () => {
    if (selectedIds.size === 0) return;
    setDownloading(true);
    try {
      const sel = getSelectedPayload();
      const blob = await api.exportTasksPdf(
        date,
        sel.taskIds,
        sel.affaireIds,
        sel.eventIds,
        sel.gcalEvents,
        { dateFrom: rangeStart, dateTo: rangeEnd, orientation: exportOrientation },
      );
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = isDateRange ? `fiche-${rangeStart}-${rangeEnd}.pdf` : `fiche-${date}.pdf`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err) {
      console.error('Erreur téléchargement:', err);
    } finally {
      setDownloading(false);
    }
  };

  const handlePrint = () => {
    const frameWindow = pdfFrameRef.current?.contentWindow;
    if (!frameWindow) return;
    frameWindow.focus();
    frameWindow.print();
  };

  const totalItems = allItems.length;
  const dateFr = isDateRange
    ? `${formatDateFr(rangeStart)} au ${formatDateFr(rangeEnd)}`
    : formatDateFr(date);
  const previewSrc = pdfUrl ? `${pdfUrl}#zoom=80` : null;

  // ── Index affaires par numéro pour enrichir les tâches ──
  const affaireByNum = useMemo(() => {
    const map = new Map();
    (affaires || []).forEach((a) => {
      if (a.numeroAffaire) map.set(a.numeroAffaire.toUpperCase(), a);
    });
    return map;
  }, [affaires]);

  // ── Nettoyage titre de tâche (supprimer doublons section/affaire) ──
  const cleanTaskTitle = (task) => {
    let title = task.title || '-';
    const sectionInfo = SECTIONS[task.section];
    const affNum = task.affaireNum || (title.match(/\bAF\s*\d{3,}/i) || [''])[0];
    // 1. Retirer le suffixe " — eventSummary"
    if (task.googleEventTitle) {
      const dashIdx = title.indexOf(' — ');
      if (dashIdx >= 0) {
        const suffix = title.slice(dashIdx + 3).trim();
        if (suffix.toLowerCase() === task.googleEventTitle.trim().toLowerCase()) {
          title = title.slice(0, dashIdx).trim();
        }
      }
    }
    // 2. Retirer label de section (redondant avec le bandeau)
    if (sectionInfo?.affaireOnly) {
      title = title
        .replace(
          /^[\p{Emoji}\p{Emoji_Presentation}\p{Emoji_Modifier_Base}\p{Emoji_Component}\u200d\ufe0f]+\s*/u,
          '',
        )
        .replace(
          /^(Pr(?:e|é)paration|Chargement|D(?:e|é)part|Enl(?:e|è)vement|Retour|R(?:e|é)cup(?:e|é)ration|Installation|Livraison)\s*—?\s*/i,
          '',
        )
        .trim();
      if (!title) title = task.googleEventTitle || task.notes || '-';
    }
    // 3. Retirer N° affaire du titre (pattern souple : "AF30875", "AF 30875", etc.)
    const stripAfNum = (text) => {
      if (!text || !affNum) return text;
      const digits = affNum.replace(/^AF/i, '');
      const flexDigits = digits.split('').join('\\s*');
      const pattern = new RegExp('\\bAF\\s*' + flexDigits + '\\b', 'gi');
      return text
        .replace(pattern, '')
        .replace(/\s*[—–-]\s*(?=[—–-]|$)/g, '')
        .replace(/\s{2,}/g, ' ')
        .trim();
    };
    title = stripAfNum(title);
    // 4. Enrichir avec client/titre affaire si titre trop générique
    const linkedAffaire = affNum ? affaireByNum.get(affNum.toUpperCase()) : null;
    // 4. Enrichir avec client/titre de l'affaire SEULEMENT si titre vide/générique
    if (!title || /^(Location|Prestation|Vente|Installation|Livraison)\s*$/i.test(title)) {
      if (linkedAffaire) {
        title = stripAfNum(
          linkedAffaire.client || linkedAffaire.titre || linkedAffaire.eventName || title || '-',
        );
      }
    }
    // Auto-majuscule
    if (title) title = title.charAt(0).toUpperCase() + title.slice(1);
    return title || '-';
  };

  // ── Rendu d'un item dans la liste de sélection ──
  const renderItemRow = (item) => {
    const checked = selectedIds.has(item.uid);
    const sectionInfo = SECTIONS[item.section];
    const isAffaireOnly = sectionInfo?.affaireOnly;

    if (item.type === 'task') {
      const task = item.data;
      const isDone = task.status === STATUS.DONE;
      const taskSection = normalizeSection(task.section || 'manual');
      const affaireNum = task.affaireNum || '';
      const linkedAffaire = affaireNum ? affaireByNum.get(affaireNum.toUpperCase()) : null;

      // Course type extraction (3-source: section → eventType → title regex)
      let courseType = null;
      if (taskSection === 'courses') {
        const SECTION_COURSE = {
          enlevement: 'enlevement',
          retour: 'retour',
          recuperation: 'recuperation',
          retrait_client: 'retrait_client',
          retour_client: 'retour_client',
        };
        const EVENT_COURSE = {
          livraison: 'livraison',
          enlevement: 'enlevement',
          retour: 'retour',
          recuperation: 'recuperation',
          retrait_client: 'retrait_client',
          retour_client: 'retour_client',
        };
        if (SECTION_COURSE[task.section]) courseType = SECTION_COURSE[task.section];
        else if (task.eventType && EVENT_COURSE[task.eventType])
          courseType = EVENT_COURSE[task.eventType];
        else {
          const m = (task.title || '').match(
            /^[\p{Emoji}\p{Emoji_Presentation}\p{Emoji_Modifier_Base}\p{Emoji_Component}\u200d\ufe0f]*\s*(Livraison|R(?:e|é)cup(?:e|é)ration|Recuperation|Enl(?:e|è)vement|Enlevement|Retrait Client|Retour Client|Retour)\b/iu,
          );
          if (m) {
            const raw = m[1]
              .toLowerCase()
              .normalize('NFD')
              .replace(/[\u0300-\u036f]/g, '');
            courseType =
              {
                livraison: 'livraison',
                recuperation: 'recuperation',
                enlevement: 'enlevement',
                retour: 'retour',
                'retrait client': 'retrait_client',
                'retour client': 'retour_client',
              }[raw] || null;
          }
        }
      }

      // Clean title + strip course prefix
      let displayTitle = cleanTaskTitle(task);
      if (courseType) {
        displayTitle =
          displayTitle
            .replace(
              /^[\p{Emoji}\p{Emoji_Presentation}\p{Emoji_Modifier_Base}\p{Emoji_Component}\u200d\ufe0f]+\s*/u,
              '',
            )
            .replace(
              /^(Livraison|R(?:e|é)cup(?:e|é)ration|Recuperation|Enl(?:e|è)vement|Enlevement|Retrait Client|Retour Client|Retour)\s*—?\s*/i,
              '',
            )
            .trim() ||
          task.googleEventTitle ||
          task.notes ||
          '-';
      }

      // Client & Location
      const displayClient = task.eventClient || linkedAffaire?.client || '';
      const displayLocation =
        task.eventLocation || linkedAffaire?.adresseLivraison?.split('\n')[0] || '';
      const clientLocationStr = [displayClient, displayLocation].filter(Boolean).join(' — ');

      // Time (ou période AM/PM si pas d'heure)
      const timeStr = String(task.time || task.period || '')
        .split(/\s*(?:>|→|-)\s*/)[0]
        .trim();

      const assignments = getAssignments('task', task.id);
      const courseInfo = courseType ? EVENT_TYPES[courseType] : null;
      const rolledFromMatch = String(task.notes || '').match(
        /\[report(?:e|ée)\s+depuis\s+(\d{4}-\d{2}-\d{2})\]/i,
      );
      const rolledFrom = task.rolledFromDate || task.rolled_from_date || rolledFromMatch?.[1] || '';
      const hasRolledFlag =
        task.isRolled === 1 ||
        task.isRolled === true ||
        task.is_rolled === 1 ||
        task.is_rolled === true ||
        /\[report(?:e|ée)/i.test(String(task.notes || ''));
      const rolledFromDisplay = formatRolledBadgeDate(rolledFrom);
      const notesForTooltip = String(task.notes || '')
        .replace(/\s*\[report(?:e|ée)(?:\s+depuis\s+\d{4}-\d{2}-\d{2})?\]/gi, '')
        .trim();
      return (
        <div
          key={item.uid}
          className={`task-checkbox-row ${checked ? 'selected' : ''} ${isDone ? 'done' : ''}`}
          role="checkbox"
          aria-checked={checked}
          tabIndex={0}
          onClick={() => toggleItem(item.uid)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              toggleItem(item.uid);
            }
          }}
        >
          <span className={`task-cb ${checked ? 'checked' : ''}`}>
            {checked && <Check size={10} />}
          </span>
          <span className="task-cb-status" title={STATUS_LABELS[task.status]}>
            {STATUS_ICONS[task.status]}
          </span>
          {affaireNum && (
            <span className="task-cb-affaire" title={affaireNum}>
              {affaireNum}
            </span>
          )}
          {courseInfo && (
            <span
              className={[
                'task-cb-course-badge',
                'u-dyn-background u-dyn-border-color',
                courseInfo.color ? 'u-dyn-color' : '',
              ]
                .filter(Boolean)
                .join(' ')}
              style={{
                '--u-background': `${courseInfo.color}18`,
                '--u-color': courseInfo.color,
                '--u-border-color': `${courseInfo.color}40`,
              }}
            >
              {courseInfo.emoji} {courseInfo.label}
            </span>
          )}
          <span
            className={`task-cb-title ${isDone ? 'done' : ''}`}
            title={[
              displayTitle,
              displayLocation && `📍 ${displayLocation}`,
              notesForTooltip && `📝 ${notesForTooltip}`,
            ]
              .filter(Boolean)
              .join('\n')}
          >
            {displayTitle}
          </span>
          {(rolledFromDisplay || hasRolledFlag) && (
            <span
              className="task-cb-rolled-badge"
              title={rolledFromDisplay ? `Reportée du ${rolledFromDisplay}` : 'Reportée'}
            >
              {rolledFromDisplay ? `Reportée du ${rolledFromDisplay}` : 'Reportée'}
            </span>
          )}
          {timeStr && (
            <span className="task-cb-time">
              <Clock size={10} /> {timeStr}
            </span>
          )}
          {displayClient && (
            <span className="task-cb-client" title={clientLocationStr}>
              {displayClient}
            </span>
          )}
          {!displayClient && displayLocation && (
            <span className="task-cb-client" title={displayLocation}>
              📍 {displayLocation.slice(0, 25)}
            </span>
          )}
          {assignments.length > 0 ? (
            <span className="task-cb-persons">
              {assignments.map((a) => (
                <span
                  key={a.personId}
                  className="task-cb-person-chip"
                  title={`${a.firstName} ${a.lastName || ''}`}
                >
                  {a.firstName?.charAt(0)}
                  {a.lastName?.charAt(0) || ''}
                </span>
              ))}
            </span>
          ) : task.personFirstName || task.personLastName ? (
            <span className="task-cb-person">
              <User size={10} /> {task.personFirstName} {task.personLastName?.charAt(0)}.
            </span>
          ) : null}
        </div>
      );
    }

    if (item.type === 'affaire' || item.type === 'affaire-rdv') {
      const a = item.data;
      const ti = AFFAIRE_TYPE_INFO[a.type] || { label: a.type || 'Affaire', emoji: '📋' };
      const assignments = getAssignments('affaire', a.id);
      return (
        <div
          key={item.uid}
          className={`task-checkbox-row ${checked ? 'selected' : ''}`}
          role="checkbox"
          aria-checked={checked}
          tabIndex={0}
          onClick={() => toggleItem(item.uid)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              toggleItem(item.uid);
            }
          }}
        >
          <span className={`task-cb ${checked ? 'checked' : ''}`}>
            {checked && <Check size={10} />}
          </span>
          <Briefcase
            size={11}
            className="u-flex-shrink-0 u-dyn-color"
            style={{ '--u-color': 'var(--theme-purple-accent)' }}
          />
          <span className="task-cb-title">
            {ti.emoji} {a.numeroAffaire} — {a.client || 'Sans client'}
          </span>
          {assignments.length > 0 ? (
            <span className="task-cb-persons">
              {assignments.map((as) => (
                <span
                  key={as.personId}
                  className="task-cb-person-chip"
                  title={`${as.firstName} ${as.lastName || ''}`}
                >
                  {as.firstName?.charAt(0)}
                  {as.lastName?.charAt(0) || ''}
                </span>
              ))}
            </span>
          ) : a.adresseLivraison ? (
            <span className="task-cb-person">
              <MapPin size={10} /> {a.adresseLivraison.split('\n')[0].slice(0, 25)}
            </span>
          ) : null}
        </div>
      );
    }

    if (item.type === 'event') {
      const ev = item.data;
      const ti = EVENT_TYPES[ev.type] || { label: ev.type || 'Événement', emoji: '📌' };
      const assignments = getAssignments('display_event', ev.id);
      // Dans les sections affaireOnly, ne pas répéter le type
      const displayText = isAffaireOnly
        ? [ev.affaireId, ev.client].filter(Boolean).join(' — ') || ti.label
        : `${ti.label} ${ev.affaireId ? `(${ev.affaireId})` : ''} ${ev.client ? `— ${ev.client}` : ''}`;
      return (
        <div
          key={item.uid}
          className={`task-checkbox-row ${checked ? 'selected' : ''}`}
          role="checkbox"
          aria-checked={checked}
          tabIndex={0}
          onClick={() => toggleItem(item.uid)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              toggleItem(item.uid);
            }
          }}
        >
          <span className={`task-cb ${checked ? 'checked' : ''}`}>
            {checked && <Check size={10} />}
          </span>
          <span className="task-cb-status">{isAffaireOnly ? '' : ti.emoji}</span>
          <span className="task-cb-title">{displayText}</span>
          {assignments.length > 0 ? (
            <span className="task-cb-persons">
              {assignments.map((as) => (
                <span
                  key={as.personId}
                  className="task-cb-person-chip"
                  title={`${as.firstName} ${as.lastName || ''}`}
                >
                  {as.firstName?.charAt(0)}
                  {as.lastName?.charAt(0) || ''}
                </span>
              ))}
            </span>
          ) : ev.location ? (
            <span className="task-cb-person">
              <MapPin size={10} /> {ev.location.slice(0, 20)}
            </span>
          ) : null}
        </div>
      );
    }

    if (item.type === 'gcal') {
      const ev = item.data;
      const startDT = ev.start?.dateTime || ev.start?.date || '';
      const timeStr = startDT.includes('T')
        ? safeParseDate(startDT)?.toLocaleTimeString('fr-FR', {
            hour: '2-digit',
            minute: '2-digit',
          }) || ''
        : '';
      return (
        <div
          key={item.uid}
          className={`task-checkbox-row ${checked ? 'selected' : ''}`}
          role="checkbox"
          aria-checked={checked}
          tabIndex={0}
          onClick={() => toggleItem(item.uid)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              toggleItem(item.uid);
            }
          }}
        >
          <span className={`task-cb ${checked ? 'checked' : ''}`}>
            {checked && <Check size={10} />}
          </span>
          <Calendar
            size={11}
            className="u-flex-shrink-0 u-dyn-color"
            style={{ '--u-color': 'var(--theme-primary)' }}
          />
          <span className="task-cb-title">
            {ev.affaire && (
              <strong className="u-dyn-color" style={{ '--u-color': '#059669' }}>
                {ev.affaire}{' '}
              </strong>
            )}
            {ev.summary || 'RDV'}
          </span>
          {timeStr && (
            <span className="task-cb-person">
              <Clock size={10} /> {timeStr}
            </span>
          )}
        </div>
      );
    }

    return null;
  };

  return (
    <Modal open={true} onClose={onClose} size="xl" className="pdf-export-modal">
      <ModalHeader icon={<FileDown size={20} />} onClose={onClose} className="pdf-export-header">
        <div className="pdf-header-content">
          <span>
            {isDateRange ? 'Export et impression — Semaine' : 'Export PDF — Fiche du jour'}
          </span>
          <span className="pdf-export-date">{dateFr}</span>
        </div>
      </ModalHeader>
      <ModalBody className="pdf-export-body">
        {/* Panneau de sélection (gauche) */}
        <div className="pdf-export-selection">
          <Toolbar label="Sélection des éléments à exporter">
            <ToolbarGroup grow>
              <Button variant="ghost" className="select-all-btn" onClick={toggleAll}>
                {selectedIds.size === totalItems ? (
                  <>
                    <CheckSquare size={15} /> Tout désélectionner
                  </>
                ) : (
                  <>
                    <Square size={15} /> Tout sélectionner
                  </>
                )}
              </Button>
            </ToolbarGroup>
            <ToolbarGroup align="end">
              <span className="selection-count">
                {selectedIds.size}/{totalItems} élément{selectedIds.size > 1 ? 's' : ''}
              </span>
            </ToolbarGroup>
          </Toolbar>

          <div className="selection-sections">
            {activeSections.map((sectionKey) => {
              const info = SECTIONS[sectionKey];
              const sectionItems = grouped[sectionKey] || [];
              const state = sectionState(sectionKey);

              return (
                <div key={sectionKey} className="selection-section">
                  <div
                    className="section-checkbox-row"
                    role="checkbox"
                    aria-checked={
                      state === 'all' ? 'true' : state === 'partial' ? 'mixed' : 'false'
                    }
                    tabIndex={0}
                    onClick={() => toggleSection(sectionKey)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        toggleSection(sectionKey);
                      }
                    }}
                  >
                    <span
                      className={['section-cb', info.color ? 'u-dyn-border-color' : '']
                        .filter(Boolean)
                        .join(' ')}
                      style={{ '--u-border-color': info.color }}
                    >
                      {state === 'all' && (
                        <Check
                          className={info.color ? 'u-dyn-color' : undefined}
                          size={12}
                          style={{ '--u-color': info.color }}
                        />
                      )}
                      {state === 'partial' && (
                        <Minus
                          className={info.color ? 'u-dyn-color' : undefined}
                          size={12}
                          style={{ '--u-color': info.color }}
                        />
                      )}
                    </span>
                    <span className="section-cb-emoji">{info.emoji}</span>
                    <span className="section-cb-label">{info.label}</span>
                    <span
                      className={['section-cb-count', info.color ? 'u-dyn-color' : '']
                        .filter(Boolean)
                        .join(' ')}
                      style={{ '--u-color': info.color }}
                    >
                      {sectionItems.filter((i) => selectedIds.has(i.uid)).length}/
                      {sectionItems.length}
                    </span>
                  </div>

                  <div className="section-tasks-list">{sectionItems.map(renderItemRow)}</div>
                </div>
              );
            })}

            {activeSections.length === 0 && (
              <div className="empty-selection">
                <p>Aucun élément pour cette {isDateRange ? 'période' : 'date'}</p>
              </div>
            )}
          </div>
        </div>

        {/* Aperçu PDF (droite) */}
        <div className="pdf-export-preview">
          {generating ? (
            <div className="preview-loading">
              <Loader2 size={32} className="spin" />
              <p>Génération de l'aperçu…</p>
            </div>
          ) : pdfUrl ? (
            <div className="pdf-preview-frame-wrap">
              <iframe
                ref={pdfFrameRef}
                src={previewSrc}
                className="pdf-preview-frame"
                title="Aperçu PDF"
              />
            </div>
          ) : (
            <EmptyState
              icon={<Eye size={40} />}
              title={
                <>
                  Sélectionnez au moins un élément
                  <br />
                  pour voir l'aperçu
                </>
              }
            />
          )}
        </div>
      </ModalBody>

      <ModalFooter className="pdf-export-footer">
        <Button variant="ghost" onClick={onClose}>
          Fermer
        </Button>
        <Button variant="secondary" onClick={handlePrint} disabled={!pdfUrl || generating}>
          <Printer size={15} /> Imprimer
        </Button>
        <Button
          variant="primary"
          onClick={handleDownload}
          disabled={selectedIds.size === 0 || downloading}
        >
          {downloading ? (
            <>
              <Loader2 size={15} className="spin" /> Téléchargement…
            </>
          ) : (
            <>
              <FileDown size={15} /> Télécharger le PDF ({selectedIds.size} élément
              {selectedIds.size > 1 ? 's' : ''})
            </>
          )}
        </Button>
      </ModalFooter>
    </Modal>
  );
}

export default TaskPDFExportModal;
