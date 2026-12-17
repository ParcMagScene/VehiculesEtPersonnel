/* eslint-disable no-misleading-character-class */
import { Briefcase, Check, Clock, MapPin, Truck } from 'lucide-react';
import React from 'react';

import { Button, Checkbox, Tooltip } from '@/design-system';

import { STATUS } from '../../constants';
import { formatDateSimple, formatRolledBadgeDate } from '../../utils/formatUtils';
import { normalizeTaskTitle } from '../../utils/normalizeTaskTitle';
import AffaireBadge from '../AffaireBadge';
import { EVENT_TYPES, extractAffaireNum, normalizeSection, SECTIONS } from './planningConstants';

/**
 * PlanningTaskRow — renders a single task row in the planning panel.
 * Extracted from TaskPlanningPanel.renderTaskRow.
 */
export const PlanningTaskRow = React.memo(
  ({
    task,
    affaireByNum,
    // Dans un groupe d'affaire : la pastille affaire, le lieu et les
    // véhicules sont dans l'en-tête du groupe. La ligne les masque.
    inAffaireGroup = false,
    onNavigateToEntity,
    onCycleStatus,
    onEdit,
    onOpenTrip,
    renderMultiAssign,
    canAssociate = true,
    selectable = false,
    selected = false,
    onToggleSelect,
    onAssociateAffaire,
  }) => {
    const sourceType = task.sourceType || task.source_type || '';
    const googleEventTitle = task.googleEventTitle || task.google_event_title || '';
    const taskEventType = task.eventType || task.event_type || '';
    const isDone = task.status === STATUS.DONE;
    const isProgress = task.status === 'in_progress';
    // Badge « G » : seulement pour un événement de calendrier.
    const isCalendarTask = sourceType === 'google_event' || sourceType === 'ical_event';
    const isGoogle =
      isCalendarTask || (!sourceType && !!googleEventTitle && !!(task.sourceId || task.source_id));
    // Liseré gauche : indépendant du badge. Toute ligne qui porte le nom d'un
    // événement le garde, y compris une tâche liée à une affaire.
    const hasEventLink = isCalendarTask || !!googleEventTitle;
    const isHidden = task.visible === 0;
    const reportMarker = /\[report(?:e|ée)(?:\s+depuis\s+\d{4}-\d{2}-\d{2})?\]/i;
    const hasReportMarker = reportMarker.test(task.notes || '');
    const rolledTask =
      task.isRolled === 1 ||
      task.isRolled === true ||
      task.is_rolled === 1 ||
      task.is_rolled === true ||
      !!task.rolledFromDate ||
      !!task.rolled_from_date ||
      hasReportMarker;
    const rolledFromMatch = String(task.notes || '').match(
      /\[report(?:e|ée)\s+depuis\s+(\d{4}-\d{2}-\d{2})\]/i,
    );
    const rolledFrom = task.rolledFromDate || task.rolled_from_date || rolledFromMatch?.[1] || '';
    const rolledFromDisplay = formatRolledBadgeDate(rolledFrom);
    const rolledFromShort = rolledFrom
      ? rolledFrom instanceof Date
        ? rolledFrom.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' })
        : formatDateSimple(rolledFrom, '').slice(0, 5)
      : '';
    const affaireNum =
      task.affaireNum ||
      task.affaire_num ||
      extractAffaireNum(task.title) ||
      extractAffaireNum(googleEventTitle);
    const hasLinkedAffaire = !!affaireNum;
    const canQuickAssociate =
      !inAffaireGroup && !hasLinkedAffaire && canAssociate && !!onAssociateAffaire && !selectable;
    const taskSection = normalizeSection(task.section || 'manual');
    const sectionInfo = SECTIONS[taskSection];

    // --- Nettoyage du titre pour éviter les doublons ---
    let displayTitle = task.title;
    if (googleEventTitle) {
      const dashIdx = displayTitle.indexOf(' — ');
      if (dashIdx >= 0) {
        const suffix = displayTitle.slice(dashIdx + 3).trim();
        if (suffix.toLowerCase() === googleEventTitle.trim().toLowerCase()) {
          displayTitle = displayTitle.slice(0, dashIdx).trim();
        }
      }
    }

    if (sectionInfo?.affaireOnly) {
      displayTitle = displayTitle
        .replace(
          /^[\p{Emoji}\p{Emoji_Presentation}\p{Emoji_Modifier_Base}\p{Emoji_Component}\u200d\ufe0f]+\s*/u,
          '',
        )
        .replace(
          /^(Pr(?:e|é)paration|Chargement|D(?:e|é)part|Enl(?:e|è)vement|Retour|R(?:e|é)cup(?:e|é)ration|Installation)\s*—?\s*/i,
          '',
        )
        .trim();
      if (!displayTitle) {
        displayTitle = googleEventTitle || task.notes || '';
      }
    }

    let courseType = null;
    if (taskSection === 'courses') {
      const SECTION_COURSE_TYPE = {
        enlevement: 'enlevement',
        retour: 'retour',
        recuperation: 'recuperation',
        retrait_client: 'retrait_client',
        retour_client: 'retour_client',
      };
      const EVENT_COURSE_TYPE = {
        livraison: 'livraison',
        enlevement: 'enlevement',
        retour: 'retour',
        recuperation: 'recuperation',
        retrait_client: 'retrait_client',
        retour_client: 'retour_client',
      };
      if (SECTION_COURSE_TYPE[task.section]) {
        courseType = SECTION_COURSE_TYPE[task.section];
      } else if (taskEventType && EVENT_COURSE_TYPE[taskEventType]) {
        courseType = EVENT_COURSE_TYPE[taskEventType];
      } else {
        const courseMatch = displayTitle.match(
          /^[\p{Emoji}\p{Emoji_Presentation}\p{Emoji_Modifier_Base}\p{Emoji_Component}\u200d\ufe0f]*\s*(Livraison|R(?:e|é)cup(?:e|é)ration|Recuperation|Enl(?:e|è)vement|Enlevement|Retrait Client|Retour Client|Retour)\b/iu,
        );
        if (courseMatch) {
          const rawType = courseMatch[1]
            .toLowerCase()
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '');
          const TYPE_MAP = {
            livraison: 'livraison',
            recuperation: 'recuperation',
            enlevement: 'enlevement',
            retour: 'retour',
            'retrait client': 'retrait_client',
            'retour client': 'retour_client',
          };
          courseType = TYPE_MAP[rawType] || null;
        }
      }
      if (courseType) {
        displayTitle = displayTitle
          .replace(
            /^[\p{Emoji}\p{Emoji_Presentation}\p{Emoji_Modifier_Base}\p{Emoji_Component}\u200d\ufe0f]+\s*/u,
            '',
          )
          .replace(
            /^(Livraison|R(?:e|é)cup(?:e|é)ration|Recuperation|Enl(?:e|è)vement|Enlevement|Retrait Client|Retour Client|Retour)\s*—?\s*/i,
            '',
          )
          .trim();
        if (!displayTitle) {
          displayTitle = googleEventTitle || task.notes || '';
        }
      }
    }

    const stripAffaireNum = (text) => {
      if (!text || !affaireNum) return text;
      const digits = affaireNum.replace(/^AF/i, '');
      const flexDigits = digits.split('').join('\\s*');
      const pattern = new RegExp('\\bAF\\s*' + flexDigits + '\\b', 'gi');
      return text
        .replace(pattern, '')
        .replace(/\s*[—–-]\s*(?=[—–-]|$)/g, '')
        .replace(/\s{2,}/g, ' ')
        .trim();
    };
    displayTitle = stripAffaireNum(displayTitle);

    const linkedAffaire = affaireNum ? affaireByNum.get(affaireNum.toUpperCase()) : null;
    const taskLocation =
      task.locationAddress ||
      task.location_address ||
      task.eventLocation ||
      task.event_location ||
      linkedAffaire?.adresseLivraison ||
      linkedAffaire?.adresse_livraison ||
      linkedAffaire?.location ||
      '';
    const vehicleReg = task.reservationVehicleReg || task.reservation_vehicle_reg || '';
    const vehicleName = task.reservationVehicleName || task.reservation_vehicle_name || '';
    const vehicleId = task.reservationVehicleId || task.reservation_vehicle_id || null;
    const vehicleTooltip = [vehicleName, vehicleReg].filter(Boolean).join(' · ');
    // Pastilles véhicule : un clic ouvre la fiche du véhicule (infos,
    // interventions, planning de disponibilités).
    const canOpenVehicle = !!(vehicleId || vehicleReg) && !!onNavigateToEntity;
    const openVehicle = (event) => {
      event.stopPropagation();
      onNavigateToEntity('vehicle', { id: vehicleId, registration: vehicleReg });
    };
    const vehicleChipProps = canOpenVehicle
      ? {
          role: 'button',
          tabIndex: 0,
          onClick: openVehicle,
          onKeyDown: (event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              openVehicle(event);
            }
          },
        }
      : {};
    // Le trajet s'ouvre si la tâche a un véhicule réservé ; l'action reste
    // proposée dès qu'une affaire est présente (message clair sinon).
    const hasVehicleLink = !!(
      task.reservation_id ||
      task.reservationId ||
      vehicleName ||
      vehicleReg
    );
    const isGenericTitle =
      !displayTitle ||
      /^(Location|Prestation|Vente|Installation|Livraison)\s*$/i.test(displayTitle);
    if (isGenericTitle && linkedAffaire) {
      const titre = linkedAffaire.titre || linkedAffaire.eventName || '';
      displayTitle = titre || displayTitle || '-';
    }

    let cleanEventTitle = stripAffaireNum(googleEventTitle || '');
    if (isGenericTitle && linkedAffaire) {
      const affaireTitre = linkedAffaire.titre || linkedAffaire.eventName || '';
      if (affaireTitre && affaireTitre.toLowerCase() !== displayTitle.toLowerCase()) {
        cleanEventTitle = affaireTitre;
      }
    }
    const cleanEventNorm = cleanEventTitle.toLowerCase().replace(/\s+/g, '');
    const displayTitleNorm = displayTitle.toLowerCase().replace(/\s+/g, '');
    const showSubtitle = googleEventTitle
      ? false
      : cleanEventTitle &&
        cleanEventNorm !== displayTitleNorm &&
        !displayTitleNorm.includes(cleanEventNorm);

    const SECTION_EVENT_TYPES = {
      prep_locations: 'preparation',
      prep_prestations: 'preparation',
      prep_ventes: 'preparation',
      prep_installations: 'preparation',
      chargement: 'chargement',
      depart: 'depart',
      courses: 'courses',
      installation: 'installation',
      montage: 'montage',
      demontage: 'demontage',
    };
    const showEventType = taskEventType && SECTION_EVENT_TYPES[taskSection] !== taskEventType;
    const taskTypeInfo =
      (courseType && EVENT_TYPES[courseType]) ||
      (taskEventType && EVENT_TYPES[taskEventType]) ||
      sectionInfo;

    const fullTitle = showSubtitle ? `${displayTitle} — ${cleanEventTitle}` : displayTitle;
    const affaireNom = stripAffaireNum(linkedAffaire?.nom || '');
    const affaireClient = linkedAffaire?.client || '';
    const rawNom = fullTitle || affaireNom || '-';
    const displayNom = normalizeTaskTitle(rawNom) || '-';
    // Priorise le client saisi/modifié sur la tâche (client_name),
    // puis celui du display event (event_client), puis celui de l'affaire liée.
    const displayClient =
      task.clientName || task.client_name || task.eventClient || task.event_client || affaireClient;
    const inlineNotes = String(task.notes || '')
      .replace(/\s*\[report(?:e|ée)(?:\s+depuis\s+\d{4}-\d{2}-\d{2})?\]/gi, '')
      .trim();

    return (
      <>
        <div
          key={task.id}
          className={`task-row event-row-cols task-row-clickable ${hasEventLink ? 'google-task-row' : ''} ${isDone ? 'task-done-row' : ''} ${isHidden ? 'hidden-display' : ''} ${rolledTask ? 'is-rolled' : ''}`}
          role="button"
          tabIndex={0}
          onClick={() => onEdit(task)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onEdit(task);
            }
          }}
        >
          <Button
            variant="ghost"
            className={`ev-col task-status-btn ${isDone ? 'done' : isProgress ? 'in-progress' : ''}`}
            onClick={(e) => {
              e.stopPropagation();
              onCycleStatus(task);
            }}
            title={`Statut: ${task.status} — cliquer pour changer`}
          >
            {isDone && <Check size={14} />}
            {isProgress && <Clock size={12} />}
          </Button>

          <span className="ev-col ev-col-affaire">
            {selectable && !inAffaireGroup && !hasLinkedAffaire ? (
              <label
                className="task-select-wrap"
                onClick={(e) => e.stopPropagation()}
                onKeyDown={(e) => e.stopPropagation()}
              >
                <Checkbox
                  checked={selected}
                  onChange={() => onToggleSelect?.(task.id)}
                  aria-label={`Sélectionner ${displayNom || 'la tâche'}`}
                />
              </label>
            ) : null}
            {!inAffaireGroup && affaireNum ? (
              <AffaireBadge
                numero={affaireNum}
                type={linkedAffaire?.type}
                size="sm"
                onNavigate={
                  onNavigateToEntity
                    ? (num) => onNavigateToEntity('affaire', { numero: num })
                    : undefined
                }
              />
            ) : null}
            {canQuickAssociate ? (
              <Tooltip content="Associer une affaire" position="bottom">
                <Button
                  variant="ghost"
                  className="task-associate-btn"
                  onClick={(e) => {
                    e.stopPropagation();
                    onAssociateAffaire(task);
                  }}
                  title="Associer une affaire"
                  aria-label="Associer une affaire"
                >
                  <Briefcase size={13} />
                </Button>
              </Tooltip>
            ) : null}
          </span>
          <span className="ev-col ev-col-type">
            {taskTypeInfo && (
              <span className="task-type-badge" style={{ '--task-type-color': taskTypeInfo.color }}>
                {taskTypeInfo.emoji} {taskTypeInfo.label}
              </span>
            )}
          </span>

          <span
            className={`ev-col ev-col-nom ${isDone ? 'done' : ''} ${taskLocation ? 'has-location' : ''}`}
            title={[
              fullTitle,
              showEventType && taskEventType,
              taskLocation && '📍 ' + taskLocation,
              task.notes && '📝 ' + task.notes,
              (task.personFirstName || task.personLastName) &&
                '👤 ' + [task.personFirstName, task.personLastName].filter(Boolean).join(' '),
            ]
              .filter(Boolean)
              .join('\n')}
          >
            <span className="task-nom-main">
              <span className="task-nom-title">{displayNom}</span>
              {inlineNotes && <span className="task-notes-inline">({inlineNotes})</span>}
              {rolledTask && (
                <span
                  className="task-rolled-badge"
                  title={
                    rolledFromDisplay ? `Tâche reportée du ${rolledFromDisplay}` : 'Tâche reportée'
                  }
                >
                  Reportée{rolledFromShort ? ` du ${rolledFromShort}` : ''}
                </span>
              )}
              {isGoogle && (
                <Tooltip content="Google Calendar" position="bottom">
                  <span className="google-mini-badge google-mini-badge-end">G</span>
                </Tooltip>
              )}
              {isDone && (task.completedByName || task.completed_by_name) && (
                <span
                  className="task-notes-inline"
                  title={`Validée par ${task.completedByName || task.completed_by_name}`}
                >
                  Validée par {task.completedByName || task.completed_by_name}
                </span>
              )}
            </span>
            {!inAffaireGroup && taskLocation && (
              <a
                href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(taskLocation)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="task-location-badge"
                title={`📍 ${taskLocation}`}
                onClick={(e) => e.stopPropagation()}
              >
                <MapPin size={11} />
                <span className="task-location-label">
                  {taskLocation.length > 30 ? taskLocation.slice(0, 30) + '…' : taskLocation}
                </span>
              </a>
            )}
          </span>

          <span className="ev-col ev-col-client" title={displayClient}>
            {displayClient}
          </span>
          <span className="ev-col ev-col-vehicle" title={vehicleTooltip || undefined}>
            {!inAffaireGroup && vehicleReg && (
              <span
                className="vehicle-registration-badge"
                title={
                  canOpenVehicle
                    ? `Véhicule ${vehicleReg} — voir la fiche`
                    : `Immatriculation : ${vehicleReg}`
                }
                {...vehicleChipProps}
              >
                {vehicleReg}
              </span>
            )}
            {!inAffaireGroup && vehicleName && (
              <span
                className="vehicle-badge"
                title={
                  canOpenVehicle
                    ? `Véhicule ${vehicleName} — voir la fiche`
                    : `Véhicule : ${vehicleName}${vehicleReg ? ` (${vehicleReg})` : ''}`
                }
                {...vehicleChipProps}
              >
                <Truck size={11} /> {vehicleName}
              </span>
            )}
            {onOpenTrip && hasVehicleLink && (
              <Tooltip content="Trajet et étapes de livraison" position="bottom">
                <Button
                  variant="ghost"
                  className="task-trip-btn"
                  title="Trajet et étapes de livraison"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenTrip(task);
                  }}
                >
                  <MapPin size={12} />
                </Button>
              </Tooltip>
            )}
          </span>
          <span className="ev-col ev-col-spacer" />

          <span className="ev-col ev-col-time">
            {task.allDay === 1 || task.all_day === 1 ? (
              <span className="period-badge period-allday">Journée</span>
            ) : task.time ? (
              <>
                <Clock size={11} /> {task.time}
                {task.endTime ? ` → ${task.endTime}` : ''}
              </>
            ) : task.period ? (
              <span className="period-badge">{task.period}</span>
            ) : (
              ''
            )}
          </span>

          <span
            className="ev-col ev-col-personnel"
            onClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => event.stopPropagation()}
          >
            {renderMultiAssign('task', task.id)}
          </span>
        </div>
      </>
    );
  },
);

PlanningTaskRow.displayName = 'PlanningTaskRow';

export default PlanningTaskRow;
