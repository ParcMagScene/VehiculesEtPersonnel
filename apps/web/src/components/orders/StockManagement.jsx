// ═══════════════════════════════════════════════════════════════
// StockManagement.jsx — Gestion des catégories de stock
// Rendu dans l'onglet Paramètres → Stocks (même fenêtre).
// ═══════════════════════════════════════════════════════════════

import { useCallback, useEffect, useState } from 'react';

import { Spinner } from '@/design-system';

import { useConfirmDialog } from '../../hooks/useConfirmDialog';
import { useToast } from '../../hooks/useToast';
import api from '../../utils/api';
import { refreshBus } from '../../utils/refresh-bus';
import { CategoriesView, CategoryFormModal } from './StockPanel';

const StockManagement = () => {
  const toast = useToast();
  const { confirm, ConfirmDialogRenderer } = useConfirmDialog();
  const [categories, setCategories] = useState([]);
  const [loading, setLoading] = useState(true);
  const [editingCategory, setEditingCategory] = useState(null);
  const [showCategoryForm, setShowCategoryForm] = useState(false);

  const loadCategories = useCallback(async () => {
    try {
      const cats = await api.getStockCategories();
      setCategories(Array.isArray(cats) ? cats : []);
    } catch (error) {
      toast.error(
        error?.message
          ? `Impossible de charger les catégories: ${error.message}`
          : 'Impossible de charger les catégories.',
      );
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    loadCategories();
  }, [loadCategories]);

  const handleSaveCategory = async (data) => {
    try {
      if (editingCategory) {
        await api.updateStockCategory(editingCategory.id, data);
      } else {
        await api.createStockCategory(data);
      }
      setShowCategoryForm(false);
      setEditingCategory(null);
      refreshBus.publish('stock');
      loadCategories();
    } catch (error) {
      toast.error(
        error?.message
          ? `Impossible d'enregistrer la catégorie: ${error.message}`
          : "Impossible d'enregistrer la catégorie.",
      );
    }
  };

  const handleDeleteCategory = (cat) => {
    confirm({
      title: 'Supprimer la catégorie',
      message: `Supprimer la catégorie "${cat.name}" ? Elle ne doit contenir aucun article.`,
      onConfirm: async () => {
        try {
          await api.deleteStockCategory(cat.id);
          refreshBus.publish('stock');
          loadCategories();
        } catch (error) {
          toast.error(
            error?.message
              ? `Impossible de supprimer la catégorie: ${error.message}`
              : 'Impossible de supprimer la catégorie.',
          );
        }
      },
    });
  };

  if (loading) {
    return (
      <div className="stock-management-loading">
        <Spinner size="lg" />
      </div>
    );
  }

  return (
    <div className="stock-management-panel">
      <CategoriesView
        categories={categories}
        onAdd={() => {
          setEditingCategory(null);
          setShowCategoryForm(true);
        }}
        onEdit={(cat) => {
          setEditingCategory(cat);
          setShowCategoryForm(true);
        }}
        onDelete={handleDeleteCategory}
        isAdmin={true}
      />
      {showCategoryForm && (
        <CategoryFormModal
          category={editingCategory}
          categories={categories}
          onSave={handleSaveCategory}
          onClose={() => {
            setShowCategoryForm(false);
            setEditingCategory(null);
          }}
        />
      )}
      {ConfirmDialogRenderer}
    </div>
  );
};

export default StockManagement;
