import './EquipmentPanel.css';

import {
  AlertTriangle,
  CheckCircle,
  Clock,
  Download,
  Eye,
  FileText,
  Map,
  MapPin,
  Package,
  Plus,
  Star,
  Wrench,
} from 'lucide-react';
import React, { lazy, Suspense } from 'react';

import {
  Button,
  Checkbox,
  ModalLayout,
  SearchBar,
  Select,
  Spinner,
  Toolbar,
  ToolbarGroup,
  Tooltip,
} from '@/design-system';

import { STATUS } from '../../constants';
import { useToast } from '../../hooks/useToast';
import api from '../../utils/api';
import { usePrintPreview } from '../ui/PrintPreviewProvider';
import CategoryCascadeFilter from './CategoryCascadeFilter';
import { SAV_STATUS } from './equipmentConstants';
import EquipmentGrid from './EquipmentGrid';
import {
  MobileSavRequestForm,
  SavDetailDialog,
  SavSlidePanel,
  SavTicketFormModal,
  SavTicketsList,
} from './EquipmentSAV';
import { buildEquipmentSheetHtml } from './EquipmentSheetPrint';
import { useEquipment } from './useEquipment';

const DepotMap = lazy(() => import('../vehicles/DepotMap'));
const MaintenanceReportModal = lazy(() => import('../vehicles/MaintenanceReportModal'));
const EquipmentDetailDialog = lazy(() =>
  import('./EquipmentDetail').then((m) => ({ default: m.EquipmentDetailDialog })),
);
const EquipmentSlidePanel = lazy(() =>
  import('./EquipmentDetail').then((m) => ({ default: m.EquipmentSlidePanel })),
);
const EquipmentFormModal = lazy(() => import('./EquipmentFormModal'));
const EquipmentLabelPrint = lazy(() => import('./EquipmentLabelPrint'));
const EquipmentReports = lazy(() => import('./EquipmentReports'));
const LocmatImportModal = lazy(() => import('./import/LocmatImportModal'));

// ═══ COMPOSANT PRINCIPAL ═══
const EquipmentPanel = ({ currentUser, initialTab, isMobile }) => {
  const toast = useToast();
  const printPreview = usePrintPreview();
  const {
    // Data
    equipment,
    categories,
    savTickets: _savTickets,
    persons,
    brandsList,
    loading,
    photosList,
    logosList,
    depotZones,
    allDepotZones,
    locationStats,
    // Category hierarchy
    families,
    subfamilies,
    leafCategories,
    // Filtered
    filteredEquipment,
    filteredTickets,
    stats,
    favoriteIds,
    watchIds,
    // Tabs
    subTab,
    setSubTab,
    // Filters
    search,
    setSearch,
    filterStatus,
    setFilterStatus,
    filterCatTree,
    setFilterCatTree,
    savFilterStatus,
    setSavFilterStatus,
    savSearch,
    setSavSearch,
    filterZone,
    setFilterZone,
    filterSerialized,
    setFilterSerialized,
    listFilter,
    setListFilter,
    // Equipment modals
    showEquipmentModal,
    setShowEquipmentModal,
    editingEquipment,
    setEditingEquipment,
    selectedEquipment,
    setSelectedEquipment,
    dialogEquipment,
    setDialogEquipment,
    clickTimerRef,
    // SAV modals
    showSavModal,
    setShowSavModal,
    editingSavTicket,
    setEditingSavTicket,
    savTicketEquipment,
    setSavTicketEquipment,
    selectedTicket,
    setSelectedTicket,
    dialogTicket,
    setDialogTicket,
    ticketClickTimerRef,
    // Other modals
    showImportModal,
    setShowImportModal,
    showReportModal,
    setShowReportModal,
    exportingSavPdf,
    showMobileSavRequest,
    setShowMobileSavRequest,
    labelPrintEquipment,
    setLabelPrintEquipment,
    // Depot map
    showDepotMap,
    setShowDepotMap,
    depotMapModalZone,
    setDepotMapModalZone,
    modalDepotData,
    // Permissions
    isAdmin,
    canManageEquipmentMaintenance,
    // Handlers
    loadData,
    handleSaveEquipment,
    handleDeleteEquipment,
    handleSerializeEquipment,
    handleSaveSavTicket,
    toggleList,
    handleExportSavPdf,
    // Confirm dialog
    confirm,
    ConfirmDialogRenderer,
  } = useEquipment({ currentUser, initialTab });

  const handlePrintSheet = React.useCallback(
    async (eq) => {
      try {
        const result = await buildEquipmentSheetHtml(eq, photosList, logosList);
        if (result) {
          printPreview.showHtml(result.html, {
            title: result.title,
            filename: result.filename,
          });
        }
      } catch (err) {
        toast.error('Erreur impression fiche : ' + err.message);
      }
    },
    [printPreview, toast, photosList, logosList],
  );

  // ═══ RENDU ═══
  if (loading && equipment.length === 0) {
    return (
      <div className="eq-loading">
        <Spinner size="lg" /> Chargement du parc matériel...
      </div>
    );
  }

  return (
    <div className="equipment-panel">
      {/* Toolbar unifiée : onglets + filtres + actions */}
      <Toolbar className="eq-toolbar" variant="stacked" label="Navigation du parc matériel">
        <ToolbarGroup className="eq-toolbar-top" grow>
          <div className="eq-tabs">
            <Button
              variant="ghost"
              className={`eq-tab ${subTab === 'inventory' ? 'active' : ''}`}
              onClick={() => setSubTab('inventory')}
            >
              <Package size={14} /> Équipements
            </Button>
            <Button
              variant="ghost"
              className={`eq-tab ${subTab === 'sav' ? 'active' : ''}`}
              onClick={() => setSubTab('sav')}
            >
              <Wrench size={14} /> SAV
              {stats.openTickets > 0 && <span className="eq-tab-badge">{stats.openTickets}</span>}
            </Button>
            <Button
              variant="ghost"
              className={`eq-tab ${subTab === 'reports' ? 'active' : ''}`}
              onClick={() => setSubTab('reports')}
            >
              <FileText size={14} /> Rapports
            </Button>
          </div>
        </ToolbarGroup>

        <ToolbarGroup className="eq-toolbar-actions" grow wrap>
          {subTab === 'inventory' && (
            <div className="eq-toolbar-primary-actions">
              <SearchBar
                value={search}
                onChange={setSearch}
                placeholder="Rechercher..."
                size="sm"
              />
              <CategoryCascadeFilter
                families={families}
                subfamilies={subfamilies}
                leafCategories={leafCategories}
                value={filterCatTree}
                onChange={setFilterCatTree}
                isMobile={isMobile}
              />
              <Tooltip content="Afficher uniquement les matériels sérialisés" position="bottom">
                <label className="eq-filter-check">
                  <Checkbox
                    checked={filterSerialized}
                    onChange={(e) => setFilterSerialized(e.target.checked)}
                  />
                  <span>Sérialisés</span>
                </label>
              </Tooltip>
              {depotZones && (
                <Select
                  size="sm"
                  className="eq-filter eq-zone-filter"
                  value={filterZone}
                  onChange={(e) => setFilterZone(e.target.value)}
                  title="Filtrer par zone dépôt"
                >
                  <option value="">Toutes zones</option>
                  <option value="_none">📍 Sans zone</option>
                  {allDepotZones?.depots
                    ? allDepotZones.depots.map((d) => (
                        <optgroup key={d.id} label={d.name || `Dépôt ${d.id}`}>
                          {d.zones.map((z) => (
                            <option key={`${d.id}-${z.id}`} value={z.id}>
                              📍 {z.label}
                            </option>
                          ))}
                        </optgroup>
                      ))
                    : depotZones.zones.map((z) => (
                        <option key={z.id} value={z.id}>
                          📍 {z.label}
                        </option>
                      ))}
                </Select>
              )}
              {depotZones && (
                <Tooltip content="Plan du dépôt" position="bottom">
                  <Button
                    variant="secondary"
                    className={showDepotMap ? 'active' : ''}
                    onClick={() => setShowDepotMap(!showDepotMap)}
                  >
                    <Map size={14} />
                  </Button>
                </Tooltip>
              )}
              <Button
                variant="primary"
                onClick={() => {
                  setEditingEquipment(null);
                  setShowEquipmentModal(true);
                }}
              >
                <Plus size={14} /> Équipement
              </Button>
            </div>
          )}
          {subTab === 'sav' && (
            <div className="eq-toolbar-primary-actions">
              <SearchBar
                value={savSearch}
                onChange={setSavSearch}
                placeholder="Rechercher ticket, matériel..."
                size="sm"
              />
              {canManageEquipmentMaintenance && (
                <Tooltip
                  content="Rapport maintenance matériel"
                  position="bottom"
                  className="eq-sav-action"
                >
                  <Button variant="secondary" onClick={() => setShowReportModal(true)}>
                    <FileText size={14} /> Rapport
                  </Button>
                </Tooltip>
              )}
              {canManageEquipmentMaintenance && (
                <Tooltip
                  content="Exporter PDF du matériel en SAV"
                  position="bottom"
                  className="eq-sav-action"
                >
                  <Button
                    variant="secondary"
                    onClick={handleExportSavPdf}
                    disabled={exportingSavPdf}
                  >
                    <Download size={14} /> {exportingSavPdf ? 'Export...' : 'PDF SAV'}
                  </Button>
                </Tooltip>
              )}
              <Select
                size="sm"
                className="eq-filter"
                value={savFilterStatus}
                onChange={(e) => setSavFilterStatus(e.target.value)}
              >
                <option value="_active">En cours (actifs)</option>
                <option value="">Tous statuts</option>
                {Object.entries(SAV_STATUS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v.label}
                  </option>
                ))}
              </Select>
              {canManageEquipmentMaintenance && !isMobile && (
                <Button
                  variant="primary"
                  onClick={() => {
                    setSavTicketEquipment(null);
                    setEditingSavTicket(null);
                    setShowSavModal(true);
                  }}
                >
                  <Plus size={14} /> Ticket SAV
                </Button>
              )}
              {isMobile && canManageEquipmentMaintenance && (
                <Button
                  variant="primary"
                  className="eq-mobile-sav-request"
                  onClick={() => {
                    setSavTicketEquipment(null);
                    setEditingSavTicket(null);
                    setShowSavModal(true);
                  }}
                >
                  <Plus size={14} /> Ticket SAV
                </Button>
              )}
              {isMobile && !canManageEquipmentMaintenance && (
                <Button
                  variant="primary"
                  className="eq-mobile-sav-request"
                  onClick={() => setShowMobileSavRequest(true)}
                >
                  <Plus size={14} /> Demande SAV
                </Button>
              )}
            </div>
          )}
          <div className="eq-stats-row">
            <Tooltip content="Tous" position="bottom">
              <Button
                variant="ghost"
                className={`eq-stat-btn ${filterStatus === '' && subTab === 'inventory' && listFilter === '' ? 'active' : ''}`}
                onClick={() => {
                  setFilterStatus('');
                  setListFilter('');
                  setSubTab('inventory');
                }}
              >
                <Package size={13} />
                <span className="eq-stat-value">{stats.total}</span>
              </Button>
            </Tooltip>
            <Tooltip content="Disponibles" position="bottom">
              <Button
                variant="ghost"
                className={`eq-stat-btn eq-stat-available ${filterStatus === 'available' ? 'active' : ''}`}
                onClick={() => {
                  setFilterStatus('available');
                  setListFilter('');
                  setSubTab('inventory');
                }}
              >
                <CheckCircle size={13} />
                <span className="eq-stat-value">{stats.available}</span>
              </Button>
            </Tooltip>
            <Tooltip content="En service" position="bottom">
              <Button
                variant="ghost"
                className={`eq-stat-btn eq-stat-inuse ${filterStatus === 'in_use' ? 'active' : ''}`}
                onClick={() => {
                  setFilterStatus('in_use');
                  setListFilter('');
                  setSubTab('inventory');
                }}
              >
                <Clock size={13} />
                <span className="eq-stat-value">{stats.in_use}</span>
              </Button>
            </Tooltip>
            <Tooltip content="Maintenance" position="bottom">
              <Button
                variant="ghost"
                className={`eq-stat-btn eq-stat-maint ${filterStatus === STATUS.MAINTENANCE ? 'active' : ''}`}
                onClick={() => {
                  setFilterStatus('maintenance');
                  setListFilter('');
                  setSubTab('inventory');
                }}
              >
                <Wrench size={13} />
                <span className="eq-stat-value">{stats.maintenance}</span>
              </Button>
            </Tooltip>
            {stats.openTickets > 0 && (
              <Tooltip content="Tickets SAV" position="bottom">
                <Button
                  variant="ghost"
                  className={`eq-stat-btn eq-stat-tickets ${subTab === 'sav' ? 'active' : ''}`}
                  onClick={() => {
                    setSavFilterStatus('_active');
                    setSubTab('sav');
                  }}
                >
                  <AlertTriangle size={13} />
                  <span className="eq-stat-value">{stats.openTickets}</span>
                </Button>
              </Tooltip>
            )}
            {favoriteIds.size > 0 && (
              <Tooltip content="Favoris" position="bottom">
                <Button
                  variant="ghost"
                  className={`eq-stat-btn eq-stat-fav ${listFilter === 'favorite' ? 'active' : ''}`}
                  onClick={() => {
                    setListFilter(listFilter === 'favorite' ? '' : 'favorite');
                    setSubTab('inventory');
                  }}
                >
                  <Star size={13} />
                  <span className="eq-stat-value">{favoriteIds.size}</span>
                </Button>
              </Tooltip>
            )}
            {watchIds.size > 0 && (
              <Tooltip content="Surveillance" position="bottom">
                <Button
                  variant="ghost"
                  className={`eq-stat-btn eq-stat-watch ${listFilter === 'watch' ? 'active' : ''}`}
                  onClick={() => {
                    setListFilter(listFilter === 'watch' ? '' : 'watch');
                    setSubTab('inventory');
                  }}
                >
                  <Eye size={13} />
                  <span className="eq-stat-value">{watchIds.size}</span>
                </Button>
              </Tooltip>
            )}
          </div>
        </ToolbarGroup>
      </Toolbar>

      {/* Contenu */}
      <div className="eq-content-wrapper">
        <div className="eq-content-inner">
          {/* Plan du dépôt */}
          {showDepotMap && depotZones && subTab === 'inventory' && (
            <div className="eq-depot-map-wrapper">
              <Suspense fallback={<Spinner size="md" />}>
                <DepotMap
                  zones={depotZones}
                  stats={locationStats}
                  selectedZone={filterZone && filterZone !== '_none' ? filterZone : null}
                  onZoneSelect={(zoneId) => setFilterZone(filterZone === zoneId ? '' : zoneId)}
                  onZoneFilter={(zoneId) => setFilterZone(zoneId || '')}
                  onZonesUpdated={loadData}
                />
              </Suspense>
            </div>
          )}
          <div className="eq-content">
            {subTab === 'inventory' && (
              <EquipmentGrid
                equipment={filteredEquipment}
                depotZones={depotZones}
                allDepotZones={allDepotZones}
                selectedId={selectedEquipment?.id}
                photosList={photosList}
                logosList={logosList}
                favoriteIds={favoriteIds}
                watchIds={watchIds}
                onToggleList={toggleList}
                categories={categories}
                onOpenDepotMap={(zoneId, eqName) =>
                  setDepotMapModalZone({ zoneId, equipmentName: eqName })
                }
                onSelect={(eq) => {
                  clearTimeout(clickTimerRef.current);
                  if (isMobile) {
                    setDialogEquipment(eq);
                    if (!eq.isReferenceGroup) {
                      api
                        .getEquipmentById(eq.id)
                        .then((detail) => setDialogEquipment(detail))
                        .catch(() => {});
                    }
                  } else {
                    clickTimerRef.current = setTimeout(() => {
                      if (selectedEquipment?.id === eq.id) {
                        setSelectedEquipment(null);
                      } else {
                        setSelectedEquipment(eq);
                        if (!eq.isReferenceGroup) {
                          api
                            .getEquipmentById(eq.id)
                            .then((detail) => setSelectedEquipment(detail))
                            .catch(() => {});
                        }
                      }
                    }, 200);
                  }
                }}
                onKeyboardSelect={(eq) => {
                  // Flèches haut/bas : sélection immédiate, sans le délai du clic.
                  clearTimeout(clickTimerRef.current);
                  setSelectedEquipment(eq);
                  if (!eq.isReferenceGroup) {
                    api
                      .getEquipmentById(eq.id)
                      .then((detail) => setSelectedEquipment(detail))
                      .catch(() => {});
                  }
                }}
                onDoubleClick={(eq) => {
                  clearTimeout(clickTimerRef.current);
                  setSelectedEquipment(null);
                  setDialogEquipment(eq);
                  if (!eq.isReferenceGroup) {
                    api
                      .getEquipmentById(eq.id)
                      .then((detail) => setDialogEquipment(detail))
                      .catch(() => {});
                  }
                }}
              />
            )}

            {subTab === 'sav' && (
              <Suspense fallback={<Spinner size="md" />}>
                <SavTicketsList
                  tickets={filteredTickets}
                  equipment={equipment}
                  persons={persons}
                  selectedId={selectedTicket?.id}
                  onSelect={(t) => {
                    clearTimeout(ticketClickTimerRef.current);
                    if (isMobile) {
                      setDialogTicket(t);
                    } else {
                      ticketClickTimerRef.current = setTimeout(() => {
                        setSelectedTicket(selectedTicket?.id === t.id ? null : t);
                      }, 200);
                    }
                  }}
                  onDoubleClick={(t) => {
                    clearTimeout(ticketClickTimerRef.current);
                    setSelectedTicket(null);
                    setDialogTicket(t);
                  }}
                  onEdit={(t) => {
                    setEditingSavTicket(t);
                    setShowSavModal(true);
                  }}
                  onDelete={(id) => {
                    confirm({
                      title: 'Supprimer le ticket',
                      message: 'Supprimer ce ticket ?',
                      variant: 'danger',
                      confirmLabel: 'Supprimer',
                      onConfirm: async () => {
                        try {
                          await api.deleteSavTicket(id);
                          loadData();
                        } catch (err) {
                          toast.error('Erreur: ' + err.message);
                        }
                      },
                    });
                  }}
                />
              </Suspense>
            )}

            {subTab === 'reports' && (
              <Suspense fallback={<Spinner size="md" />}>
                <EquipmentReports equipment={equipment} />
              </Suspense>
            )}
          </div>
        </div>

        {/* Volet de détail rapide – Matériel (clic simple) */}
        {subTab === 'inventory' && !dialogEquipment && (
          <Suspense fallback={null}>
            <EquipmentSlidePanel
              equipment={selectedEquipment}
              categories={categories}
              persons={persons}
              photosList={photosList}
              logosList={logosList}
              favoriteIds={favoriteIds}
              watchIds={watchIds}
              onToggleList={toggleList}
              onClose={() => setSelectedEquipment(null)}
              onOpenDialog={(eq) => {
                setSelectedEquipment(null);
                setDialogEquipment(eq);
              }}
              onEdit={(eq) => {
                setEditingEquipment(eq);
                setShowEquipmentModal(true);
              }}
              onPrintLabel={(eq) => setLabelPrintEquipment(eq)}
              onPrintSheet={handlePrintSheet}
              isAdmin={isAdmin}
              onOpenDepotMap={(zoneId, eqName) =>
                setDepotMapModalZone({ zoneId, equipmentName: eqName })
              }
            />
          </Suspense>
        )}

        {/* Volet de détail rapide – SAV (clic simple) */}
        {subTab === 'sav' && !dialogTicket && !dialogEquipment && (
          <Suspense fallback={null}>
            <SavSlidePanel
              ticket={selectedTicket}
              equipment={equipment}
              persons={persons}
              onClose={() => setSelectedTicket(null)}
              onEdit={(t) => {
                setEditingSavTicket(t);
                setShowSavModal(true);
              }}
              onDelete={(id) => {
                confirm({
                  title: 'Supprimer le ticket',
                  message: 'Supprimer ce ticket ?',
                  variant: 'danger',
                  confirmLabel: 'Supprimer',
                  onConfirm: async () => {
                    try {
                      await api.deleteSavTicket(id);
                      setSelectedTicket(null);
                      loadData();
                    } catch (err) {
                      toast.error('Erreur: ' + err.message);
                    }
                  },
                });
              }}
              onOpenDialog={(t) => {
                setSelectedTicket(null);
                setDialogTicket(t);
              }}
              onOpenEquipmentDialog={(eq) => {
                setSelectedTicket(null);
                setDialogEquipment(eq);
              }}
            />
          </Suspense>
        )}
      </div>

      {/* Dialog détail complet (double-clic) */}
      <Suspense fallback={null}>
        <EquipmentDetailDialog
          equipment={dialogEquipment}
          categories={categories}
          persons={persons}
          photosList={photosList}
          logosList={logosList}
          favoriteIds={favoriteIds}
          watchIds={watchIds}
          onToggleList={toggleList}
          isAdmin={isAdmin}
          onClose={() => setDialogEquipment(null)}
          onEdit={(eq) => {
            setEditingEquipment(eq);
            setShowEquipmentModal(true);
          }}
          onDelete={handleDeleteEquipment}
          onCreateTicket={(eq) => {
            setSavTicketEquipment(eq);
            setEditingSavTicket(null);
            setShowSavModal(true);
          }}
          onRefresh={loadData}
          onOpenTicketDialog={(t) => {
            setDialogEquipment(null);
            setDialogTicket(t);
          }}
          onPrintLabel={isMobile ? undefined : (eq) => setLabelPrintEquipment(eq)}
          onPrintSheet={isMobile ? undefined : handlePrintSheet}
          onSerialize={handleSerializeEquipment}
          onOpenDepotMap={(zoneId, eqName) =>
            setDepotMapModalZone({ zoneId, equipmentName: eqName })
          }
        />
      </Suspense>

      {/* Dialog SAV (double-clic) */}
      <Suspense fallback={null}>
        <SavDetailDialog
          ticket={dialogTicket}
          equipment={equipment}
          persons={persons}
          isAdmin={isAdmin}
          onClose={() => setDialogTicket(null)}
          onEdit={(t) => {
            setEditingSavTicket(t);
            setShowSavModal(true);
          }}
          onDelete={(id) => {
            confirm({
              title: 'Supprimer le ticket',
              message: 'Supprimer ce ticket ?',
              variant: 'danger',
              confirmLabel: 'Supprimer',
              onConfirm: async () => {
                try {
                  await api.deleteSavTicket(id);
                  setDialogTicket(null);
                  loadData();
                } catch (err) {
                  toast.error('Erreur: ' + err.message);
                }
              },
            });
          }}
          onOpenEquipmentDialog={(eq) => {
            setDialogTicket(null);
            setDialogEquipment(eq);
          }}
        />
      </Suspense>

      {/* Modals */}
      {showEquipmentModal && (
        <Suspense fallback={<Spinner size="md" />}>
          <EquipmentFormModal
            equipment={editingEquipment}
            categories={categories}
            brandsList={brandsList}
            depotZones={depotZones}
            allDepotZones={allDepotZones}
            photosList={photosList}
            onSave={handleSaveEquipment}
            onClose={() => {
              setShowEquipmentModal(false);
              setEditingEquipment(null);
            }}
          />
        </Suspense>
      )}

      {showSavModal && (
        <Suspense fallback={<Spinner size="md" />}>
          <SavTicketFormModal
            ticket={editingSavTicket}
            equipment={equipment}
            categories={categories}
            persons={persons}
            preselectedEquipment={savTicketEquipment || selectedEquipment}
            onSave={handleSaveSavTicket}
            onClose={() => {
              setShowSavModal(false);
              setEditingSavTicket(null);
              setSavTicketEquipment(null);
            }}
          />
        </Suspense>
      )}

      {showMobileSavRequest && (
        <Suspense fallback={<Spinner size="md" />}>
          <MobileSavRequestForm
            equipment={equipment}
            onSubmit={async (data) => {
              if (canManageEquipmentMaintenance) {
                await api.createSavTicket(data);
              } else {
                await api.createSavRequest(data);
              }
              setShowMobileSavRequest(false);
              loadData();
            }}
            onClose={() => setShowMobileSavRequest(false)}
          />
        </Suspense>
      )}

      {showImportModal && (
        <Suspense fallback={<Spinner size="md" />}>
          <LocmatImportModal
            onClose={() => setShowImportModal(false)}
            onDone={() => {
              setShowImportModal(false);
              loadData();
            }}
          />
        </Suspense>
      )}

      {labelPrintEquipment && (
        <Suspense fallback={<Spinner size="md" />}>
          <EquipmentLabelPrint
            equipment={labelPrintEquipment}
            onClose={() => setLabelPrintEquipment(null)}
          />
        </Suspense>
      )}

      <Suspense fallback={null}>
        <MaintenanceReportModal
          isOpen={showReportModal}
          onClose={() => setShowReportModal(false)}
        />
      </Suspense>

      {/* Modal Plan dépôt (ouvert depuis un clic sur une zone) */}
      {depotMapModalZone && modalDepotData && (
        <ModalLayout
          open
          onClose={() => setDepotMapModalZone(null)}
          title={
            <>
              <MapPin size={18} /> Plan {modalDepotData.name || 'du dépôt'} — Zone{' '}
              {depotMapModalZone.zoneId}
              {depotMapModalZone.equipmentName ? ` · ${depotMapModalZone.equipmentName}` : ''}
            </>
          }
          size="xl"
          className="eq-depot-map-modal"
        >
          <div className="eq-depot-map-modal-body">
            <Suspense fallback={<Spinner size="md" />}>
              <DepotMap
                zones={modalDepotData}
                stats={locationStats}
                selectedZone={depotMapModalZone.zoneId}
                focusZoneId={depotMapModalZone.zoneId}
                focusEquipmentName={depotMapModalZone.equipmentName}
                onZoneSelect={(_zoneId) => {}}
                onZoneFilter={() => {}}
                compact={true}
              />
            </Suspense>
          </div>
        </ModalLayout>
      )}

      {ConfirmDialogRenderer}
    </div>
  );
};

export default React.memo(EquipmentPanel);
