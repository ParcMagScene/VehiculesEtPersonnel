import './MobileListSkeleton.css';
import './MobileLeaves.css';
import './MobileModuleWrapper.css';

import {
  Calendar,
  CheckCircle,
  ChevronLeft,
  Clock,
  Plus,
  RefreshCw,
  Send,
  Trash2,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';

import { Button, DateField, DetailRow, InlineAlert, Textarea } from '@/design-system';

import { ROLES, STATUS } from '../../constants';
import { STATUS_COLORS } from '../../constants/colors';
import usePullToRefresh from '../../hooks/usePullToRefresh';
import useSwipeAction from '../../hooks/useSwipeAction';
import api from '../../utils/api';
import { LEAVE_TYPE_LABELS, STATUS_CONFIG } from '../leaves/leaveConstants';
import MobileListSkeleton from './MobileListSkeleton';
import PullToRefreshIndicator from './PullToRefreshIndicator';
import SwipeableRow from './SwipeableRow';

// ─── Composant principal ────────────────────────────────
function MobileLeaves({ currentUser, onBack }) {
  const [view, setView] = useState('list'); // list | form | detail | admin
  const [leaves, setLeaves] = useState([]);
  const [balances, setBalances] = useState([]);
  const [pendingLeaves, setPendingLeaves] = useState([]);
  const [pendingCount, setPendingCount] = useState(0);
  const [selectedLeave, setSelectedLeave] = useState(null);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('all'); // all | pending | accepted | refused
  const [personId, setPersonId] = useState(null);
  const isAdmin = currentUser?.role === ROLES.ADMIN || currentUser?.role === ROLES.MANAGER;

  // Fiche personnel du compte, et non l'id utilisateur (sinon la demande part sur un collègue).
  useEffect(() => {
    if (!currentUser) return;
    (async () => {
      try {
        const persons = await api.getPersons();
        const me = persons.find((p) => p.userId === currentUser.id || p.user_id === currentUser.id);
        if (me) setPersonId(me.id);
      } catch (e) {
        console.error('Erreur résolution personne:', e);
      }
    })();
  }, [currentUser]);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [myLeaves, bal] = await Promise.all([
        api.getMyLeaves().catch(() => []),
        personId ? api.getLeaveBalances({ personId }).catch(() => []) : [],
      ]);
      setLeaves(Array.isArray(myLeaves) ? myLeaves : []);
      setBalances(Array.isArray(bal) ? bal : []);

      if (isAdmin) {
        const [pending, count] = await Promise.all([
          api.getPendingLeaves().catch(() => []),
          api.getPendingLeavesCount().catch(() => ({ count: 0 })),
        ]);
        setPendingLeaves(Array.isArray(pending) ? pending : []);
        setPendingCount(count?.count || 0);
      }
    } catch (e) {
      console.error('Erreur chargement congés:', e);
    }
    setLoading(false);
  }, [personId, isAdmin]);

  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => {
    loadData();
  }, [loadData]);

  const { containerProps: ptrProps, indicatorNode: ptrIndicator } = usePullToRefresh(loadData);
  const { getSwipeProps, swipeState, resetSwipe } = useSwipeAction();

  const handleCancelLeave = async (leaveId) => {
    try {
      await api.cancelLeave(leaveId);
      loadData();
    } catch (e) {
      alert('Erreur annulation: ' + (e.message || ''));
    }
  };

  const handleLeaveCreated = () => {
    setView('list');
    loadData();
  };

  const handleDecision = async (leaveId, decision, reason = '') => {
    try {
      await api.makeLeaveDecision(leaveId, {
        status: decision,
        adminComment: reason || undefined,
      });
      loadData();
      if (view === 'detail') setView(isAdmin ? 'admin' : 'list');
    } catch (e) {
      alert('Erreur: ' + (e.message || 'Décision impossible'));
    }
  };

  const filteredLeaves = leaves
    .filter((l) => {
      if (filter === 'all') return true;
      return l.status === filter;
    })
    .sort(
      (a, b) => new Date(b.created_at || b.start_date) - new Date(a.created_at || a.start_date),
    );

  if (loading && view === 'list') {
    return (
      <div className="mobile-leaves">
        <div className="mobile-module-header">
          <Button variant="ghost" className="mobile-back-btn" onClick={onBack} aria-label="Retour">
            <ChevronLeft size={20} />
          </Button>
          <h2>🏖️ Congés</h2>
        </div>
        <MobileListSkeleton rows={5} variant="list" />
      </div>
    );
  }

  // ─── Vue détail ───
  if (view === 'detail' && selectedLeave) {
    return (
      <div className="mobile-leaves">
        <div className="mobile-module-header">
          <Button
            variant="ghost"
            className="mobile-back-btn"
            onClick={() => setView('list')}
            aria-label="Retour"
          >
            <ChevronLeft size={20} />
          </Button>
          <h2>Détail demande</h2>
        </div>
        <LeaveDetail
          leave={selectedLeave}
          isAdmin={isAdmin}
          onDecision={handleDecision}
          onCancel={async () => {
            try {
              await api.cancelLeave(selectedLeave.id);
              loadData();
              setView('list');
            } catch (e) {
              alert('Erreur annulation');
            }
          }}
        />
      </div>
    );
  }

  // ─── Vue formulaire ───
  if (view === 'form') {
    return (
      <div className="mobile-leaves">
        <div className="mobile-module-header">
          <Button
            variant="ghost"
            className="mobile-back-btn"
            onClick={() => setView('list')}
            aria-label="Retour"
          >
            <ChevronLeft size={20} />
          </Button>
          <h2>Nouvelle demande</h2>
        </div>
        <LeaveForm
          personId={personId}
          onCreated={handleLeaveCreated}
          onCancel={() => setView('list')}
        />
      </div>
    );
  }

  // ─── Vue admin (validation) ───
  if (view === ROLES.ADMIN && isAdmin) {
    return (
      <div className="mobile-leaves">
        <div className="mobile-module-header">
          <Button
            variant="ghost"
            className="mobile-back-btn"
            onClick={() => setView('list')}
            aria-label="Retour"
          >
            <ChevronLeft size={20} />
          </Button>
          <h2>Validations ({pendingCount})</h2>
        </div>
        <LeaveAdminList
          pendingLeaves={pendingLeaves}
          onDecision={handleDecision}
          onSelect={(l) => {
            setSelectedLeave(l);
            setView('detail');
          }}
          onRefresh={loadData}
        />
      </div>
    );
  }

  // ─── Vue liste principale ───
  return (
    <div className="mobile-leaves" {...ptrProps}>
      <PullToRefreshIndicator indicator={ptrIndicator} />
      <div className="mobile-module-header">
        <Button variant="ghost" className="mobile-back-btn" onClick={onBack} aria-label="Retour">
          <ChevronLeft size={20} />
        </Button>
        <h2>🏖️ Congés</h2>
        <div className="ml-header-actions">
          {isAdmin && pendingCount > 0 && (
            <Button
              variant="ghost"
              className="ml-admin-btn"
              onClick={() => setView('admin')}
              aria-label={`Validations en attente (${pendingCount})`}
            >
              <Clock size={16} />
              <span className="ml-admin-badge">{pendingCount}</span>
            </Button>
          )}
          <Button
            variant="ghost"
            className="ml-refresh-btn"
            onClick={loadData}
            aria-label="Actualiser"
          >
            <RefreshCw size={16} />
          </Button>
        </div>
      </div>

      <div className="ml-content">
        {/* Soldes */}
        <div className="ml-balances">
          <h3>Soldes</h3>
          <div className="ml-balances-grid">
            {balances.length > 0 ? (
              balances.map((b, i) => {
                const typeInfo = LEAVE_TYPE_LABELS[b.leave_type || b.leaveType] || {
                  label: b.leave_type || b.leaveType,
                  icon: '📋',
                  color: STATUS_COLORS.neutralSoft,
                };
                return (
                  <div
                    key={i}
                    className="ml-balance-chip"
                    style={{ borderLeftColor: typeInfo.color }}
                  >
                    <span className="ml-balance-icon">{typeInfo.icon}</span>
                    <div className="ml-balance-info">
                      <span className="ml-balance-label">{typeInfo.label}</span>
                      <span className="ml-balance-value">{b.remaining ?? b.balance ?? '—'} j</span>
                    </div>
                  </div>
                );
              })
            ) : (
              <p className="ml-empty-text">Aucun solde configuré</p>
            )}
          </div>
        </div>

        {/* Filtres */}
        <div className="ml-filters">
          {['all', 'pending', 'accepted', 'refused'].map((f) => (
            <Button
              variant="ghost"
              key={f}
              className={`ml-filter-btn ${filter === f ? 'active' : ''}`}
              onClick={() => setFilter(f)}
            >
              {f === 'all' ? 'Toutes' : STATUS_CONFIG[f]?.label || f}
              {f !== 'all' && (
                <span className="ml-filter-count">
                  {leaves.filter((l) => l.status === f).length}
                </span>
              )}
            </Button>
          ))}
        </div>

        {/* Liste des demandes */}
        <div className="ml-leaves-list">
          {filteredLeaves.length === 0 ? (
            <div className="ml-empty">
              <Calendar size={40} />
              <p>Aucune demande de congé</p>
            </div>
          ) : (
            filteredLeaves.map((leave) => (
              <SwipeableRow
                key={leave.id}
                itemId={leave.id}
                swipeState={swipeState}
                getSwipeProps={getSwipeProps}
                onReset={resetSwipe}
                rightAction={
                  leave.status === 'pending'
                    ? {
                        label: 'Annuler',
                        icon: '✕',
                        color: STATUS_COLORS.danger || '#e74c3c',
                        onClick: () => handleCancelLeave(leave.id),
                      }
                    : null
                }
              >
                <LeaveCard
                  leave={leave}
                  onClick={() => {
                    setSelectedLeave(leave);
                    setView('detail');
                  }}
                />
              </SwipeableRow>
            ))
          )}
        </div>
      </div>

      {/* FAB pour nouvelle demande */}
      <Button
        variant="ghost"
        className="ml-fab"
        onClick={() => setView('form')}
        aria-label="Nouvelle demande de congé"
      >
        <Plus size={24} />
      </Button>
    </div>
  );
}

// ─── Carte de congé ────────────────────────────────
function LeaveCard({ leave, onClick }) {
  const typeInfo = LEAVE_TYPE_LABELS[leave.leave_type || leave.leaveType] || {
    label: leave.leave_type || 'Congé',
    icon: '📋',
    color: STATUS_COLORS.neutralSoft,
  };
  const statusInfo = STATUS_CONFIG[leave.status] || STATUS_CONFIG.pending;
  const StatusIcon = statusInfo.icon;

  const formatDate = (d) => {
    if (!d) return '—';
    return new Date(d).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
  };

  const days = leave.working_days || leave.workingDays || '?';

  return (
    <div
      className="ml-leave-card"
      role="button"
      tabIndex={0}
      onClick={onClick}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onClick();
        }
      }}
    >
      <div
        className="ml-leave-type"
        style={{ background: typeInfo.color + '20', color: typeInfo.color }}
      >
        <span>{typeInfo.icon}</span>
      </div>
      <div className="ml-leave-info">
        <div className="ml-leave-title">{typeInfo.label}</div>
        <div className="ml-leave-dates">
          {formatDate(leave.start_date || leave.startDate)} →{' '}
          {formatDate(leave.end_date || leave.endDate)}
          <span className="ml-leave-days">{days}j</span>
        </div>
      </div>
      <div
        className="ml-leave-status"
        style={{ background: statusInfo.bg, color: statusInfo.color }}
      >
        <StatusIcon size={14} />
        <span>{statusInfo.label}</span>
      </div>
    </div>
  );
}

// ─── Formulaire de demande ────────────────────────────────
function LeaveForm({ personId, onCreated, onCancel }) {
  const [leaveType, setLeaveType] = useState('conge_paye');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [startHalf, setStartHalf] = useState('full'); // full | morning | afternoon
  const [endHalf, setEndHalf] = useState('full');
  const [reason, setReason] = useState('');
  const [workingDays, setWorkingDays] = useState(null);
  const [calculating, setCalculating] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  // Calculer les jours ouvrés
  useEffect(() => {
    if (!startDate || !endDate) {
      setWorkingDays(null);
      return;
    } // eslint-disable-line react-hooks/set-state-in-effect
    if (new Date(endDate) < new Date(startDate)) {
      setWorkingDays(null);
      return;
    }

    const timer = setTimeout(async () => {
      setCalculating(true);
      try {
        const result = await api.calculateLeaveWorkingDays({
          startDate,
          endDate,
          startHalf,
          endHalf,
        });
        setWorkingDays(result.workingDays ?? result.working_days ?? null);
      } catch (e) {
        setWorkingDays(null);
      }
      setCalculating(false);
    }, 300);
    return () => clearTimeout(timer);
  }, [startDate, endDate, startHalf, endHalf]);

  const handleSubmit = async () => {
    if (!personId) {
      setError('Aucune fiche personnel liée à votre compte. Contactez un administrateur.');
      return;
    }
    if (!startDate || !endDate) {
      setError('Dates obligatoires');
      return;
    }
    if (new Date(endDate) < new Date(startDate)) {
      setError('Date de fin invalide');
      return;
    }

    setSubmitting(true);
    setError('');
    try {
      await api.createLeaveRequest({
        personId,
        leaveType,
        startDate,
        endDate,
        startHalf,
        endHalf,
        reason,
        workingDays,
      });
      onCreated();
    } catch (e) {
      setError(e.message || 'Erreur lors de la création');
    }
    setSubmitting(false);
  };

  return (
    <div className="ml-form">
      {error && <InlineAlert>{error}</InlineAlert>}

      {/* Type de congé */}
      <div className="ml-form-group">
        <label>Type de congé</label>
        <div className="ml-type-grid">
          {Object.entries(LEAVE_TYPE_LABELS).map(([key, info]) => (
            <Button
              variant="ghost"
              key={key}
              className={`ml-type-btn ${leaveType === key ? 'active' : ''}`}
              style={
                leaveType === key ? { borderColor: info.color, background: info.color + '15' } : {}
              }
              onClick={() => setLeaveType(key)}
            >
              <span>{info.icon}</span>
              <span>{info.label}</span>
            </Button>
          ))}
        </div>
      </div>

      {/* Dates */}
      <div className="ml-form-group">
        <label htmlFor="leave-start-date">Date de début</label>
        <DateField id="leave-start-date" value={startDate} onChange={(v) => setStartDate(v)} />
        <div className="ml-half-day">
          {['full', 'morning', 'afternoon'].map((h) => (
            <Button
              variant="ghost"
              key={h}
              className={`ml-half-btn ${startHalf === h ? 'active' : ''}`}
              onClick={() => setStartHalf(h)}
            >
              {h === 'full' ? 'Journée' : h === 'morning' ? 'Matin' : 'Après-midi'}
            </Button>
          ))}
        </div>
      </div>

      <div className="ml-form-group">
        <label htmlFor="leave-end-date">Date de fin</label>
        <DateField id="leave-end-date" value={endDate} onChange={(v) => setEndDate(v)} />
        <div className="ml-half-day">
          {['full', 'morning', 'afternoon'].map((h) => (
            <Button
              variant="ghost"
              key={h}
              className={`ml-half-btn ${endHalf === h ? 'active' : ''}`}
              onClick={() => setEndHalf(h)}
            >
              {h === 'full' ? 'Journée' : h === 'morning' ? 'Matin' : 'Après-midi'}
            </Button>
          ))}
        </div>
      </div>

      {/* Jours ouvrés calculés */}
      {(workingDays !== null || calculating) && (
        <div className="ml-working-days">
          <Calendar size={16} />
          {calculating
            ? 'Calcul...'
            : `${workingDays} jour${workingDays > 1 ? 's' : ''} ouvré${workingDays > 1 ? 's' : ''}`}
        </div>
      )}

      {/* Motif */}
      <div className="ml-form-group">
        <label>Motif (optionnel)</label>
        <Textarea
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="Précisez le motif de votre demande..."
          className="ml-textarea"
          rows={3}
        />
      </div>

      {/* Actions */}
      <div className="ml-form-actions">
        <Button variant="ghost" onClick={onCancel}>
          Annuler
        </Button>
        <Button
          variant="primary"
          onClick={handleSubmit}
          disabled={submitting || !startDate || !endDate}
        >
          {submitting ? (
            'Envoi...'
          ) : (
            <>
              <Send size={16} /> Envoyer
            </>
          )}
        </Button>
      </div>
    </div>
  );
}

// ─── Détail d'une demande ────────────────────────────────
function LeaveDetail({ leave, isAdmin, onDecision, onCancel }) {
  const typeInfo = LEAVE_TYPE_LABELS[leave.leave_type || leave.leaveType] || {
    label: 'Congé',
    icon: '📋',
    color: STATUS_COLORS.neutralSoft,
  };
  const statusInfo = STATUS_CONFIG[leave.status] || STATUS_CONFIG.pending;
  const StatusIcon = statusInfo.icon;
  const [rejectReason, setRejectReason] = useState('');
  const [showReject, setShowReject] = useState(false);

  const formatDate = (d) => {
    if (!d) return '—';
    return new Date(d).toLocaleDateString('fr-FR', {
      weekday: 'short',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });
  };

  return (
    <div className="ml-detail">
      <div
        className="ml-detail-header"
        style={{ background: typeInfo.color + '15', borderLeftColor: typeInfo.color }}
      >
        <span className="ml-detail-icon">{typeInfo.icon}</span>
        <div>
          <div className="ml-detail-type">{typeInfo.label}</div>
          <div
            className="ml-detail-status"
            style={{ background: statusInfo.bg, color: statusInfo.color }}
          >
            <StatusIcon size={14} /> {statusInfo.label}
          </div>
        </div>
      </div>

      <div className="ml-detail-body">
        <DetailRow
          className="ml-detail-row"
          label="Demandeur"
          value={leave.person_name || leave.personName || '—'}
        />
        <DetailRow
          className="ml-detail-row"
          label="Du"
          value={formatDate(leave.start_date || leave.startDate)}
        />
        <DetailRow
          className="ml-detail-row"
          label="Au"
          value={formatDate(leave.end_date || leave.endDate)}
        />
        <DetailRow className="ml-detail-row" label="Jours ouvrés">
          {leave.working_days || leave.workingDays || '—'} jour(s)
        </DetailRow>
        {(leave.reason || leave.comment) && (
          <DetailRow
            className="ml-detail-row"
            label="Motif"
            value={leave.reason || leave.comment}
          />
        )}
        {leave.decision_comment && (
          <DetailRow
            className="ml-detail-row"
            label="Commentaire décision"
            value={leave.decision_comment}
          />
        )}
      </div>

      {/* Actions admin */}
      {isAdmin && leave.status === STATUS.PENDING && (
        <div className="ml-detail-actions">
          <Button variant="success" onClick={() => onDecision(leave.id, 'accepted')}>
            <CheckCircle size={16} /> Accepter
          </Button>
          <Button variant="danger" onClick={() => setShowReject(!showReject)}>
            <XCircle size={16} /> Refuser
          </Button>
        </div>
      )}

      {showReject && (
        <div className="ml-reject-form">
          <Textarea
            value={rejectReason}
            onChange={(e) => setRejectReason(e.target.value)}
            placeholder="Motif du refus..."
            className="ml-textarea"
            rows={2}
          />
          <Button variant="danger" onClick={() => onDecision(leave.id, 'refused', rejectReason)}>
            Confirmer le refus
          </Button>
        </div>
      )}

      {/* Actions salarié */}
      {leave.status === STATUS.PENDING && !isAdmin && (
        <div className="ml-detail-actions">
          <Button variant="success" onClick={() => onDecision(leave.id, 'accepted')}>
            <CheckCircle size={16} /> Valider ma demande
          </Button>
          <Button variant="danger" onClick={onCancel}>
            <Trash2 size={16} /> Annuler ma demande
          </Button>
        </div>
      )}
    </div>
  );
}

// ─── Liste admin de validation ────────────────────────────────
function LeaveAdminList({ pendingLeaves, onDecision, onSelect, onRefresh }) {
  if (pendingLeaves.length === 0) {
    return (
      <div className="ml-content">
        <div className="ml-empty">
          <CheckCircle size={40} />
          <p>Aucune demande en attente</p>
          <Button variant="secondary" onClick={onRefresh}>
            <RefreshCw size={16} /> Actualiser
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="ml-content">
      <div className="ml-leaves-list">
        {pendingLeaves.map((leave) => {
          const typeInfo = LEAVE_TYPE_LABELS[leave.leave_type || leave.leaveType] || {
            label: 'Congé',
            icon: '📋',
            color: STATUS_COLORS.neutralSoft,
          };
          const formatDate = (d) =>
            d ? new Date(d).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }) : '—';

          return (
            <div key={leave.id} className="ml-leave-card ml-admin-card">
              <div
                className="ml-leave-card-top"
                role="button"
                tabIndex={0}
                onClick={() => onSelect(leave)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelect(leave);
                  }
                }}
              >
                <div
                  className="ml-leave-type"
                  style={{ background: typeInfo.color + '20', color: typeInfo.color }}
                >
                  <span>{typeInfo.icon}</span>
                </div>
                <div className="ml-leave-info">
                  <div className="ml-leave-title">{leave.person_name || leave.personName}</div>
                  <div className="ml-leave-subtitle">{typeInfo.label}</div>
                  <div className="ml-leave-dates">
                    {formatDate(leave.start_date || leave.startDate)} →{' '}
                    {formatDate(leave.end_date || leave.endDate)}
                    <span className="ml-leave-days">
                      {leave.working_days || leave.workingDays || '?'}j
                    </span>
                  </div>
                </div>
              </div>
              <div className="ml-admin-actions">
                <Button
                  variant="ghost"
                  className="ml-quick-accept"
                  onClick={() => onDecision(leave.id, 'accepted')}
                >
                  <CheckCircle size={18} /> Accepter
                </Button>
                <Button
                  variant="ghost"
                  className="ml-quick-reject"
                  onClick={() => onDecision(leave.id, 'refused')}
                >
                  <XCircle size={18} /> Refuser
                </Button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default MobileLeaves;
