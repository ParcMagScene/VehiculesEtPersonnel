import './AnnuairePanel.css';

import { useCallback, useEffect, useState } from 'react';

import { useConfirmDialog } from '../../hooks/useConfirmDialog';
import { useToast } from '../../hooks/useToast';
import api from '../../utils/api';
import { refreshBus } from '../../utils/refresh-bus';
import { ReferentielsView, RefFormModal } from './AnnuaireReferentiels';

// ═══════════════════════════════════════════════════════════════
// Gestion de l'annuaire — Référentiels
// Écran rendu dans Paramètres → Gestion → Annuaire.
// ═══════════════════════════════════════════════════════════════

const DEFAULT_REF_TAB = 'legal-structures';

export default function AnnuaireSettings({ currentUser }) {
  const toast = useToast();
  const { confirm, ConfirmDialogRenderer } = useConfirmDialog();
  const [refTab, setRefTab] = useState(DEFAULT_REF_TAB);
  const [refData, setRefData] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showRefForm, setShowRefForm] = useState(false);
  const [editingRef, setEditingRef] = useState(null);
  const [refVersion, setRefVersion] = useState(0);

  const loadRefData = useCallback(async () => {
    setLoading(true);
    setRefData([]);
    try {
      const data = await api.getAnnuaireRef(refTab);
      setRefData(Array.isArray(data) ? data : []);
    } catch (e) {
      setRefData([]);
      toast.error(e.message || 'Erreur chargement référentiels');
    } finally {
      setLoading(false);
    }
  }, [refTab, toast]);

  useEffect(() => {
    loadRefData();
  }, [loadRefData, refVersion]);

  const handleRefSave = async (formData) => {
    try {
      if (editingRef) {
        await api.updateAnnuaireRef(refTab, editingRef.id, formData);
      } else {
        await api.createAnnuaireRef(refTab, formData);
      }
      toast.success('Référentiel sauvegardé');
      setShowRefForm(false);
      setEditingRef(null);
      setRefVersion((v) => v + 1);
      refreshBus.publish('annuaire');
    } catch (e) {
      toast.error(e.message || 'Erreur');
    }
  };

  const handleRefDelete = (item) => {
    confirm({
      title: 'Supprimer',
      message: `Supprimer « ${item.name} » ?`,
      onConfirm: async () => {
        try {
          await api.deleteAnnuaireRef(refTab, item.id);
          toast.success('Supprimé');
          setRefVersion((v) => v + 1);
          refreshBus.publish('annuaire');
        } catch (e) {
          toast.error(e.message || 'Erreur');
        }
      },
    });
  };

  return (
    <div className="annuaire-settings">
      <ReferentielsView
        refTab={refTab}
        setRefTab={setRefTab}
        refData={refData}
        loading={loading}
        currentUser={currentUser}
        onAdd={() => {
          setEditingRef(null);
          setShowRefForm(true);
        }}
        onEdit={(item) => {
          setEditingRef(item);
          setShowRefForm(true);
        }}
        onDelete={handleRefDelete}
      />

      {showRefForm && (
        <RefFormModal
          item={editingRef}
          onSave={handleRefSave}
          onClose={() => {
            setShowRefForm(false);
            setEditingRef(null);
          }}
        />
      )}
      {ConfirmDialogRenderer}
    </div>
  );
}
