import './AnnuairePanel.css';

import { Check, Edit2, Plus, Trash2, X } from 'lucide-react';
import { useState } from 'react';

import {
  Button,
  Checkbox,
  FormField,
  Input,
  ModalLayout,
  Table,
  Toolbar,
  ToolbarGroup,
  Tooltip,
  useResizableColumns,
  useSortableData,
} from '@/design-system';

import { useConfirmDialog } from '../../hooks/useConfirmDialog';
import { useDirtyForm } from '../../hooks/useDirtyForm';

const REFERENTIEL_TABS = [
  { slug: 'legal-structures', label: 'Structures juridiques', key: 'legal_structures' },
  { slug: 'service-types', label: 'Types de prestation', key: 'service_types' },
  { slug: 'activity-sectors', label: "Secteurs d'activité", key: 'activity_sectors' },
  { slug: 'contact-categories', label: 'Catégories de contact', key: 'contact_categories' },
];

// ═══════════════════════════════════════════════════════════════
// REFERENTIELS VIEW
// ═══════════════════════════════════════════════════════════════
const REF_COLS = { code: 120, name: 280, order: 80, active: 80, actions: 130 };

export function ReferentielsView({
  refTab,
  setRefTab,
  refData,
  _loading,
  currentUser,
  onAdd,
  onEdit,
  onDelete,
}) {
  const { getColProps, getResizerProps } = useResizableColumns(`annuaire-ref-${refTab}`, REF_COLS);
  const { sorted, getThProps, getSortIndicator } = useSortableData(refData, {
    initialCol: 'sort_order',
    getValue: (row, col) => {
      if (col === 'sort_order') return Number(row.sort_order) || 0;
      if (col === 'is_active') return row.is_active ? 1 : 0;
      return row[col];
    },
  });
  return (
    <div className="referentiels-view">
      <Toolbar className="ref-toolbar" label="Navigation des référentiels">
        <ToolbarGroup grow wrap>
          {REFERENTIEL_TABS.map((t) => (
            <Button
              variant="ghost"
              key={t.slug}
              className={`ref-tab ${refTab === t.slug ? 'active' : ''}`}
              onClick={() => setRefTab(t.slug)}
            >
              {t.label}
            </Button>
          ))}
        </ToolbarGroup>
        {currentUser?.isAdmin && (
          <Button variant="primary" onClick={onAdd}>
            <Plus size={15} /> Ajouter
          </Button>
        )}
      </Toolbar>

      <div className="annuaire-table-wrapper">
        <Table className="annuaire-table app-data-table">
          <colgroup>
            <col {...getColProps('code')} />
            <col {...getColProps('name')} />
            <col {...getColProps('order')} />
            <col {...getColProps('active')} />
            {currentUser?.isAdmin && <col {...getColProps('actions')} />}
          </colgroup>
          <thead>
            <tr>
              <th {...getThProps('code')}>
                Code<span className="app-sort-indicator">{getSortIndicator('code')}</span>
                <span {...getResizerProps('code')} />
              </th>
              <th {...getThProps('name')}>
                Libellé<span className="app-sort-indicator">{getSortIndicator('name')}</span>
                <span {...getResizerProps('name')} />
              </th>
              <th {...getThProps('sort_order')} className="app-sortable is-center">
                Ordre<span className="app-sort-indicator">{getSortIndicator('sort_order')}</span>
                <span {...getResizerProps('order')} />
              </th>
              <th {...getThProps('is_active')} className="app-sortable is-center">
                Actif<span className="app-sort-indicator">{getSortIndicator('is_active')}</span>
                <span {...getResizerProps('active')} />
              </th>
              {currentUser?.isAdmin && <th>Actions</th>}
            </tr>
          </thead>
          <tbody>
            {sorted.map((item) => (
              <tr key={item.id} className={!item.is_active ? 'inactive-row' : ''}>
                <td className="code-cell">{item.code}</td>
                <td>{item.name}</td>
                <td>{item.sort_order}</td>
                <td>
                  {item.is_active ? (
                    <Check size={14} className="text-success" />
                  ) : (
                    <X size={14} className="text-muted" />
                  )}
                </td>
                {currentUser?.isAdmin && (
                  <td className="actions-cell">
                    <Tooltip content="Modifier">
                      <Button
                        variant="ghost"
                        aria-label={`Modifier ${item.name}`}
                        onClick={() => onEdit(item)}
                      >
                        <Edit2 size={14} />
                      </Button>
                    </Tooltip>
                    <Tooltip content="Supprimer">
                      <Button
                        variant="danger"
                        iconOnly
                        aria-label={`Supprimer ${item.name}`}
                        onClick={() => onDelete(item)}
                      >
                        <Trash2 size={14} />
                      </Button>
                    </Tooltip>
                  </td>
                )}
              </tr>
            ))}
            {refData.length === 0 && (
              <tr>
                <td colSpan={5} className="empty-cell">
                  Aucune donnée
                </td>
              </tr>
            )}
          </tbody>
        </Table>
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════
// REF FORM MODAL
// ═══════════════════════════════════════════════════════════════
export function RefFormModal({ item, onSave, onClose }) {
  const [form, setForm] = useState({
    code: item?.code || '',
    name: item?.name || '',
    sort_order: item?.sort_order || 0,
    is_active: item?.is_active !== undefined ? item.is_active : 1,
  });
  const { confirm, ConfirmDialogRenderer } = useConfirmDialog();
  const { resetDirty, guardClose } = useDirtyForm(form, { confirmer: confirm });
  const handleSafeClose = guardClose(onClose);

  const handleSubmit = (e) => {
    e.preventDefault();
    resetDirty();
    onSave(form);
  };

  return (
    <>
      <ModalLayout
        open
        onClose={handleSafeClose}
        title={item ? 'Modifier' : 'Ajouter'}
        size="sm"
        className="annuaire-form-modal small"
        footer={
          <>
            <Button variant="ghost" onClick={handleSafeClose}>
              Annuler
            </Button>
            <Button variant="primary" type="submit" form="ref-form">
              <Check size={15} /> Enregistrer
            </Button>
          </>
        }
      >
        <form id="ref-form" onSubmit={handleSubmit} className="annuaire-form">
          <div className="form-row">
            <FormField className="form-group" label="Code" required>
              <Input
                maxLength={50}
                value={form.code}
                onChange={(e) => setForm((p) => ({ ...p, code: e.target.value }))}
                required
              />
            </FormField>
            <FormField className="form-group flex-2" label="Libellé" required>
              <Input
                maxLength={200}
                value={form.name}
                onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
                required
              />
            </FormField>
          </div>
          <div className="form-row">
            <FormField className="form-group" label="Ordre">
              <Input
                type="number"
                value={form.sort_order}
                onChange={(e) =>
                  setForm((p) => ({ ...p, sort_order: parseInt(e.target.value) || 0 }))
                }
              />
            </FormField>
            <div className="form-group">
              <label className="checkbox-label">
                <Checkbox
                  checked={!!form.is_active}
                  onChange={(e) => setForm((p) => ({ ...p, is_active: e.target.checked ? 1 : 0 }))}
                />
                Actif
              </label>
            </div>
          </div>
        </form>
      </ModalLayout>
      {ConfirmDialogRenderer}
    </>
  );
}
