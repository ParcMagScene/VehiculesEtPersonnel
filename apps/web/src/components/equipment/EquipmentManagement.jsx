// ═══════════════════════════════════════════════════════════════
// EquipmentManagement.jsx — Gestion du matériel
// Rendu dans l'onglet Paramètres → Équipements (même fenêtre).
// Réutilise `useEquipment` (mêmes données et handlers que le module).
// ═══════════════════════════════════════════════════════════════

import { Download, Hash, Image as ImageIcon, Layers, Printer, Tag, Upload } from 'lucide-react';
import { lazy, Suspense, useState } from 'react';

import { Button, Select, Spinner } from '@/design-system';

import { STATUS } from '../../constants';
import { ACCENT_COLORS, STATUS_COLORS } from '../../constants/colors';
import { useEquipment } from './useEquipment';

const EquipmentBatchLabels = lazy(() => import('./EquipmentBatchLabels'));
const EquipmentCategoriesTree = lazy(() => import('./EquipmentCategoriesTree'));
const EquipmentFlightCaseLabels = lazy(() => import('./EquipmentFlightCaseLabels'));
const EquipmentLabelPrint = lazy(() => import('./EquipmentLabelPrint'));
const EquipmentMediaManager = lazy(() => import('./EquipmentMediaManager'));
const LocmatImportModal = lazy(() => import('./import/LocmatImportModal'));

const MANAGEMENT_TABS = [
  { id: 'imports', label: 'Imports', icon: Upload, color: STATUS_COLORS.info },
  {
    id: 'categories',
    label: 'Familles et catégories',
    icon: Tag,
    color: ACCENT_COLORS.violet,
  },
  { id: 'labels', label: 'Étiquettes', icon: Printer, color: ACCENT_COLORS.orange },
  {
    id: 'flightcase',
    label: 'Plaques flight-case',
    icon: Layers,
    color: ACCENT_COLORS.cyan || ACCENT_COLORS.violet,
  },
  { id: 'stats', label: 'Statistiques', icon: Hash, color: STATUS_COLORS.success },
  { id: 'media', label: 'Médias', icon: ImageIcon, color: ACCENT_COLORS.pink },
];

const EquipmentManagement = ({ currentUser }) => {
  const [exportFamilyId, setExportFamilyId] = useState('');
  const {
    equipment,
    categories,
    families,
    subfamilies,
    leafCategories,
    photosList,
    logosList,
    loadData,
    showImportModal,
    setShowImportModal,
    exportingEquipmentInventoryPdf,
    labelPrintEquipment,
    setLabelPrintEquipment,
    mgmtTab,
    setMgmtTab,
    handleExportEquipmentInventoryPdf,
  } = useEquipment({ currentUser });

  return (
    <div className="eq-management-embedded">
      {/* Onglets de gestion */}
      <div className="eq-mgmt-tabs">
        {MANAGEMENT_TABS.map((tab) => (
          <Button
            variant="ghost"
            key={tab.id}
            className={`eq-mgmt-tab ${mgmtTab === tab.id ? 'active' : ''}`}
            onClick={() => setMgmtTab(tab.id)}
            style={{ '--tab-color': tab.color }}
          >
            <tab.icon size={16} />
            <span>{tab.label}</span>
          </Button>
        ))}
      </div>

      <div
        className={`eq-management-content ${mgmtTab === 'labels' || mgmtTab === 'flightcase' ? 'eq-mgmt-content-labels' : ''}`}
      >
        {/* Onglet Imports */}
        {mgmtTab === 'imports' && (
          <div className="eq-management-section">
            <h3>
              <Upload size={18} /> Import CSV Locmat (Locations + Sérialisé)
            </h3>
            <p>
              Importez vos deux exports Locmat&nbsp;: <strong>Locations.csv</strong>
              &nbsp;(références &amp; stock) et <strong>Serialise.csv</strong>
              &nbsp;(numéros de série + numéros MAG). Les familles, catégories et marques sont
              créées automatiquement, et les unités sérialisées sont matérialisées en lignes
              individuelles.
            </p>
            <Button
              variant="primary"
              className="eq-mgmt-import-btn"
              onClick={() => setShowImportModal(true)}
            >
              <Upload size={16} /> Importer Locations.csv + Serialise.csv
            </Button>
            <div className="u-mt-2">
              <Select
                size="sm"
                className="eq-filter"
                value={exportFamilyId}
                onChange={(e) => setExportFamilyId(e.target.value)}
                title="Famille à exporter"
              >
                <option value="">Toutes les familles</option>
                {families.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.icon || '📁'} {f.name}
                  </option>
                ))}
              </Select>
            </div>
            <div className="u-mt-2">
              <Button
                variant="secondary"
                className="eq-mgmt-import-btn"
                onClick={() => handleExportEquipmentInventoryPdf(exportFamilyId || null)}
                disabled={exportingEquipmentInventoryPdf}
              >
                <Download size={16} />{' '}
                {exportingEquipmentInventoryPdf
                  ? 'Export PDF en cours...'
                  : 'Exporter PDF inventaire équipements'}
              </Button>
            </div>
          </div>
        )}

        {/* Onglet Catégories */}
        {mgmtTab === 'categories' && (
          <div className="eq-management-section">
            <h3>
              <Tag size={18} /> Familles et catégories ({categories.length})
            </h3>
            <Suspense fallback={<Spinner size="md" />}>
              <EquipmentCategoriesTree
                families={families}
                subfamilies={subfamilies}
                leafCategories={leafCategories}
                categories={categories}
                equipment={equipment}
                onRefresh={loadData}
              />
            </Suspense>
          </div>
        )}

        {/* Onglet Étiquettes */}
        {mgmtTab === 'labels' && (
          <div className="eq-management-section eq-mgmt-labels-section">
            <Suspense fallback={<Spinner size="md" />}>
              <EquipmentBatchLabels
                equipment={equipment}
                onPrintSingle={(eq) => setLabelPrintEquipment(eq)}
              />
            </Suspense>
          </div>
        )}

        {/* Onglet Plaques flight-case */}
        {mgmtTab === 'flightcase' && (
          <div className="eq-management-section eq-mgmt-labels-section">
            <Suspense fallback={<Spinner size="md" />}>
              <EquipmentFlightCaseLabels equipment={equipment} />
            </Suspense>
          </div>
        )}

        {/* Onglet Statistiques */}
        {mgmtTab === 'stats' && (
          <div className="eq-management-section">
            <h3>📊 Statistiques</h3>
            <div className="eq-management-stats">
              <div className="eq-mgmt-stat">
                <strong>{equipment.length}</strong>
                <span>Équipements</span>
              </div>
              <div className="eq-mgmt-stat">
                <strong>{families.length}</strong>
                <span>Familles</span>
              </div>
              <div className="eq-mgmt-stat">
                <strong>{subfamilies.length}</strong>
                <span>Catégories</span>
              </div>
              <div className="eq-mgmt-stat">
                <strong>{leafCategories.length}</strong>
                <span>Types</span>
              </div>
              <div className="eq-mgmt-stat">
                <strong>{equipment.filter((e) => e.status === 'available').length}</strong>
                <span>Disponibles</span>
              </div>
              <div className="eq-mgmt-stat">
                <strong>{equipment.filter((e) => e.status === STATUS.MAINTENANCE).length}</strong>
                <span>En maintenance</span>
              </div>
            </div>
          </div>
        )}

        {/* Onglet Médias */}
        {mgmtTab === 'media' && (
          <Suspense fallback={<Spinner size="md" />}>
            <EquipmentMediaManager
              photosList={photosList}
              logosList={logosList}
              equipment={equipment}
              onRefresh={loadData}
            />
          </Suspense>
        )}
      </div>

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
    </div>
  );
};

export default EquipmentManagement;
