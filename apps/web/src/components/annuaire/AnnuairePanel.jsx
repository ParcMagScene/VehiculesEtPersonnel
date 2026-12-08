import './AnnuairePanel.css';

import {
  ArrowLeft,
  BookOpen,
  Building,
  Building2,
  Check,
  Contact,
  Edit2,
  Eye,
  Filter,
  Globe,
  Link2,
  Mail,
  MapPin,
  Phone,
  Plus,
  Search,
  Star,
  Trash2,
  Upload,
  UserCheck,
  X,
} from 'lucide-react';
import React, { useCallback, useEffect, useRef, useState } from 'react';

import {
  Button,
  Checkbox,
  FormField,
  Input,
  ModalLayout,
  SearchBar,
  SectionHeader,
  Select,
  Skeleton,
  Spinner,
  Table,
  Textarea,
  Tooltip,
  useResizableColumns,
  useSortableData,
} from '@/design-system';

import { ANNUAIRE_TAB_COLORS } from '../../constants/colors';
import { useConfirmDialog } from '../../hooks/useConfirmDialog';
import { useDirtyForm } from '../../hooks/useDirtyForm';
import { useRefreshSubscription } from '../../hooks/useRefreshSubscription';
import { useRetainedValue } from '../../hooks/useRetainedValue';
import { useToast } from '../../hooks/useToast';
import api from '../../utils/api';
import {
  invalidateModuleCache,
  loadModuleResource,
  readModuleCache,
  subscribeModuleCache,
} from '../../utils/moduleCache';
import { refreshBus } from '../../utils/refresh-bus';
import AnnuaireDetailPanel, {
  ContactDetailContent,
  LocationDetailContent,
} from './AnnuaireDetailPanel';
import AnnuaireGlobalSearchModal from './AnnuaireGlobalSearchModal';
import ContactsCSVImportDialog from './ContactsCSVImportDialog';
import LocationsTab from './LocationsTab';
import MatchingContactEntitiesModal from './MatchingContactEntitiesModal';
import MatchingEntitiesModal from './MatchingEntitiesModal';
import MatchingLocationsModal from './MatchingLocationsModal';

// ═══ Constantes ═══
const ENTITY_TABS = [
  { id: 'clients', label: 'Clients', icon: Building2, color: ANNUAIRE_TAB_COLORS.clients },
  { id: 'suppliers', label: 'Fournisseurs', icon: Building, color: ANNUAIRE_TAB_COLORS.suppliers },
  {
    id: 'prestataires',
    label: 'Prestataires',
    icon: UserCheck,
    color: ANNUAIRE_TAB_COLORS.prestataires,
  },
  { id: 'contacts', label: 'Contacts', icon: Contact, color: ANNUAIRE_TAB_COLORS.contacts },
  { id: 'lieux', label: 'Lieux', icon: MapPin, color: ANNUAIRE_TAB_COLORS.lieux },
  {
    id: 'referentiels',
    label: 'Référentiels',
    icon: BookOpen,
    color: ANNUAIRE_TAB_COLORS.referentiels,
  },
];

const CLIENT_TYPES = [
  { value: 'client', label: 'Client actif' },
  { value: 'prospect', label: 'Prospect' },
  { value: 'ancien', label: 'Ancien client' },
];

const SUPPLIER_TYPES = [
  { value: 'fournisseur', label: 'Fournisseur' },
  { value: 'sous-traitant', label: 'Sous-traitant' },
];

const REFERENTIEL_TABS = [
  { slug: 'legal-structures', label: 'Structures juridiques', key: 'legal_structures' },
  { slug: 'service-types', label: 'Types de prestation', key: 'service_types' },
  { slug: 'activity-sectors', label: "Secteurs d'activité", key: 'activity_sectors' },
  { slug: 'contact-categories', label: 'Catégories de contact', key: 'contact_categories' },
];

function normalizeContactPhone(phone) {
  if (!phone) return '';
  const raw = String(phone)
    .trim()
    .replace(/[\s().-]/g, '');
  if (raw.startsWith('+33') && raw.length >= 12) return `0${raw.slice(3)}`;
  return raw;
}

function contactDisplayName(c) {
  return `${c.first_name || ''} ${c.last_name || ''}`.trim() || c.last_name || 'Contact';
}

function contactEntityLabel(c) {
  if (c.client_name) return `Client: ${c.client_name}`;
  if (c.supplier_name) return `Fournisseur: ${c.supplier_name}`;
  if (c.prestataire_name) return `Prestataire: ${c.prestataire_name}`;
  return 'Sans entité';
}

// TTL du cache inter-modules (cf. utils/moduleCache.js) : la liste change
// souvent, les référentiels et les stats beaucoup moins.
const ANNUAIRE_CACHE_TTL = 60_000;
const ANNUAIRE_LOOKUP_TTL = 5 * 60_000;
const ANNUAIRE_STATS_TTL = 30_000;

/** Requête de page d'annuaire selon l'onglet actif. */
function fetchAnnuairePage(tab, params) {
  switch (tab) {
    case 'clients':
      return api.getAnnuaireClients(params);
    case 'suppliers':
      return api.getAnnuaireSuppliers(params);
    case 'prestataires':
      return api.getAnnuairePrestataires(params);
    case 'contacts':
      return api.getAnnuaireContacts(params);
    default:
      return Promise.resolve({ data: [], total: 0 });
  }
}

// ═══ Composant Principal ═══
function AnnuairePanel({ currentUser }) {
  const toast = useToast();
  const [activeTab, setActiveTab] = useState('clients');
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [data, setData] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [lookups, setLookups] = useState({});
  const [stats, setStats] = useState(null);
  const [showForm, setShowForm] = useState(false);
  const [editingItem, setEditingItem] = useState(null);
  const [selectedItem, setSelectedItem] = useState(null);
  // Garde la fiche affichée pendant l'animation de fermeture du volet.
  const panelItem = useRetainedValue(selectedItem);
  // Demande d'ouverture de la carte des lieux centrée sur un lieu précis.
  // Consommée par LocationsTab (onMapRequestHandled) pour éviter qu'elle soit
  // rejouée au remontage de l'onglet (réouverture fantôme du modal).
  const [mapRequest, setMapRequest] = useState(null);
  const handleMapRequestHandled = useCallback(() => setMapRequest(null), []);
  const { confirm, ConfirmDialogRenderer } = useConfirmDialog();
  const [typeFilter, setTypeFilter] = useState('');
  const [sectorFilter, setSectorFilter] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  const [showGlobalSearch, setShowGlobalSearch] = useState(false);
  // Contact form linked entity
  const [contactParentType, setContactParentType] = useState('');
  const [contactParentId, setContactParentId] = useState('');
  // Referentiels
  const [refTab, setRefTab] = useState('legal-structures');
  const [refData, setRefData] = useState([]);
  const [showRefForm, setShowRefForm] = useState(false);
  const [editingRef, setEditingRef] = useState(null);
  // Import CSV contacts
  const [showContactsImport, setShowContactsImport] = useState(false);
  // Matching lieux
  const [showMatching, setShowMatching] = useState(false);
  const [showEntityMatching, setShowEntityMatching] = useState(false);
  const [showContactEntityMatching, setShowContactEntityMatching] = useState(false);
  const [showDuplicatesModal, setShowDuplicatesModal] = useState(false);
  const [scanningDuplicates, setScanningDuplicates] = useState(false);
  const [duplicateGroups, setDuplicateGroups] = useState([]);
  const [duplicateMasterByGroup, setDuplicateMasterByGroup] = useState({});
  const [mergingGroupIndex, setMergingGroupIndex] = useState(null);
  // Compteurs de version pour déclencher un refresh après CRUD
  const [dataVersion, setDataVersion] = useState(0);
  const [refVersion, setRefVersion] = useState(0);
  // Ref pour le toast (éviter les dépendances instables dans les effets)
  const toastRef = useRef(toast);
  useEffect(() => {
    toastRef.current = toast;
  });

  // ═══ Fonctions stables de chargement (lookups/stats) ═══
  const loadLookups = useCallback(async (force = false) => {
    try {
      const refs = await loadModuleResource('annuaire:lookups', () => api.getAnnuaireRefAll(), {
        ttl: ANNUAIRE_LOOKUP_TTL,
        force,
      });
      setLookups(refs);
    } catch (e) {
      console.error('Erreur chargement référentiels:', e);
    }
  }, []);

  const loadStats = useCallback(async (force = false) => {
    try {
      const s = await loadModuleResource('annuaire:stats', () => api.getAnnuaireStats(), {
        ttl: ANNUAIRE_STATS_TTL,
        force,
      });
      setStats(s);
    } catch (e) {
      console.error('Erreur chargement stats:', e);
    }
  }, []);

  // ═══ Chargement initial ═══
  useEffect(() => {
    loadLookups();
    loadStats();
  }, [loadLookups, loadStats]);

  // Revalidation en arrière-plan : une entrée servie depuis le cache est
  // rafraîchie en tâche de fond ; la valeur fraîche arrive ici (donc aussi les
  // modifications faites par un autre utilisateur).
  useEffect(
    () =>
      subscribeModuleCache('annuaire:', (next, key) => {
        if (key === 'annuaire:lookups') setLookups(next);
        else if (key === 'annuaire:stats') setStats(next);
      }),
    [],
  );

  // Auto-refresh quand l'annuaire change ailleurs (autre onglet/composant)
  const bumpAll = useCallback(() => {
    // Mutation (locale ou autre module) : le cache du module devient obsolète.
    invalidateModuleCache('annuaire:');
    setDataVersion((v) => v + 1);
    setRefVersion((v) => v + 1);
    loadStats(true);
    loadLookups(true);
  }, [loadStats, loadLookups]);
  useRefreshSubscription('annuaire', bumpAll);

  // ═══ Changement d'onglet (reset des filtres, batché avec React 18) ═══
  const handleTabChange = useCallback((tabId) => {
    setActiveTab(tabId);
    setPage(1);
    setSearchTerm('');
    setTypeFilter('');
    setSectorFilter('');
    setSelectedItem(null);
    setShowForm(false);
  }, []);

  // Même règle que les autres listes : recliquer l'élément sélectionné le referme.
  const handleSelectItem = useCallback((item) => {
    setSelectedItem((prev) => (prev && item && prev.id === item.id ? null : item));
  }, []);

  // ═══ Chargement des données (liste) — un seul effet propre ═══
  useEffect(() => {
    if (activeTab === 'referentiels') return;

    const params = { page, limit: 50 };
    if (searchTerm) params.search = searchTerm;
    if (typeFilter) params.type = typeFilter;
    if (sectorFilter) params.activity_sector = sectorFilter;
    if (activeTab === 'contacts' && contactParentType && contactParentId) {
      params[`${contactParentType}_id`] = contactParentId;
    }
    // Cache inter-modules : clé = onglet + pagination + filtres. Un aller-retour
    // vers un autre module réaffiche la dernière liste sans nouvelle requête.
    const cacheKey = `annuaire:list:${activeTab}:${JSON.stringify(params)}`;

    let cancelled = false;
    const fetchData = async () => {
      // Peinture immédiate depuis le cache, sans squelette… mais on passe
      // quand même par loadModuleResource : c'est lui qui déclenche la
      // revalidation de fond et notifie les abonnés.
      const cached = readModuleCache(cacheKey, ANNUAIRE_CACHE_TTL);
      if (cached) {
        setData(cached.data || []);
        setTotal(cached.total || 0);
        setLoading(false);
      } else {
        setLoading(true);
      }
      try {
        const result = await loadModuleResource(
          cacheKey,
          () => fetchAnnuairePage(activeTab, params),
          { ttl: ANNUAIRE_CACHE_TTL },
        );
        if (!cancelled) {
          setData(result.data || []);
          setTotal(result.total || 0);
        }
      } catch (e) {
        if (!cancelled) toastRef.current?.error('Erreur de chargement');
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    const unsubscribe = subscribeModuleCache(cacheKey, (next) => {
      setData(next.data || []);
      setTotal(next.total || 0);
    });
    fetchData();
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [
    activeTab,
    page,
    searchTerm,
    typeFilter,
    sectorFilter,
    contactParentType,
    contactParentId,
    dataVersion,
  ]);

  // ═══ Chargement référentiels ═══
  useEffect(() => {
    if (activeTab !== 'referentiels') return;

    const cacheKey = `annuaire:refs:${refTab}`;
    let cancelled = false;
    const fetchRefData = async () => {
      // Même logique que la liste : afficher le cache, puis revalider en fond.
      const cached = readModuleCache(cacheKey, ANNUAIRE_LOOKUP_TTL);
      if (cached) {
        setRefData(cached);
        setLoading(false);
      } else {
        setLoading(true);
      }
      try {
        const d = await loadModuleResource(cacheKey, () => api.getAnnuaireRef(refTab), {
          ttl: ANNUAIRE_LOOKUP_TTL,
        });
        if (!cancelled) setRefData(d);
      } catch (e) {
        if (!cancelled) toastRef.current?.error('Erreur chargement référentiels');
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    const unsubscribe = subscribeModuleCache(cacheKey, (next) => setRefData(next));
    fetchRefData();
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [activeTab, refTab, refVersion]);

  // ═══ CRUD handlers ═══
  const handleSave = async (formData) => {
    try {
      const isEdit = !!editingItem;
      switch (activeTab) {
        case 'clients':
          isEdit
            ? await api.updateAnnuaireClient(editingItem.id, formData)
            : await api.createAnnuaireClient(formData);
          break;
        case 'suppliers':
          isEdit
            ? await api.updateAnnuaireSupplier(editingItem.id, formData)
            : await api.createAnnuaireSupplier(formData);
          break;
        case 'prestataires':
          isEdit
            ? await api.updateAnnuairePrestataire(editingItem.id, formData)
            : await api.createAnnuairePrestataire(formData);
          break;
        case 'contacts':
          isEdit
            ? await api.updateAnnuaireContact(editingItem.id, formData)
            : await api.createAnnuaireContact(formData);
          break;
      }
      toast?.success(isEdit ? 'Modifié avec succès' : 'Créé avec succès');
      setShowForm(false);
      setEditingItem(null);
      setDataVersion((v) => v + 1);
      loadStats();
      refreshBus.publish('annuaire');
    } catch (e) {
      toast?.error(e.message || 'Erreur lors de la sauvegarde');
    }
  };

  const handleDelete = (item) => {
    confirm({
      title: 'Confirmer la suppression',
      message: `Supprimer ${item.name || item.last_name} ?`,
      onConfirm: async () => {
        try {
          switch (activeTab) {
            case 'clients':
              await api.deleteAnnuaireClient(item.id);
              break;
            case 'suppliers':
              await api.deleteAnnuaireSupplier(item.id);
              break;
            case 'prestataires':
              await api.deleteAnnuairePrestataire(item.id);
              break;
            case 'contacts':
              await api.deleteAnnuaireContact(item.id);
              break;
          }
          toast?.success('Supprimé');
          setDataVersion((v) => v + 1);
          loadStats();
          refreshBus.publish('annuaire');
        } catch (e) {
          toast?.error(e.message || 'Erreur');
        }
      },
    });
  };

  const handleImportCSV = async (type) => {
    try {
      const result =
        type === 'clients' ? await api.importClientsCsv() : await api.importSuppliersCsv();
      toast?.success(
        `Import terminé : ${result.imported} importés, ${result.skipped} ignorés, ${result.errors} erreurs`,
      );
      setDataVersion((v) => v + 1);
      loadStats();
    } catch (e) {
      toast?.error('Erreur import CSV');
    }
  };

  const handleScanContactDuplicates = async () => {
    setScanningDuplicates(true);
    try {
      const allContacts = [];
      let currentPage = 1;
      let totalPages = 1;

      while (currentPage <= totalPages) {
        const resp = await api.getAnnuaireContacts({ page: currentPage, limit: 500 });
        const chunk = Array.isArray(resp?.data) ? resp.data : [];
        allContacts.push(...chunk);
        totalPages = Math.max(1, Math.ceil((resp?.total || chunk.length) / 500));
        currentPage += 1;
      }

      const keyToIds = new Map();
      const byId = new Map();

      for (const c of allContacts) {
        byId.set(c.id, c);
        const keys = [];
        const email = (c.email || '').trim().toLowerCase();
        const phone = normalizeContactPhone(c.phone || c.phone2 || '');
        const name = `${(c.first_name || '').trim().toLowerCase()}|${(c.last_name || '').trim().toLowerCase()}`;

        if (email) keys.push(`email:${email}`);
        if (phone) keys.push(`phone:${phone}`);
        if (name !== '|') {
          keys.push(
            `name:${name}|${c.client_id || ''}|${c.supplier_id || ''}|${c.prestataire_id || ''}`,
          );
        }

        for (const key of keys) {
          if (!keyToIds.has(key)) keyToIds.set(key, new Set());
          keyToIds.get(key).add(c.id);
        }
      }

      const adjacency = new Map();
      for (const ids of keyToIds.values()) {
        const list = Array.from(ids);
        if (list.length < 2) continue;
        for (const id of list) {
          if (!adjacency.has(id)) adjacency.set(id, new Set());
          for (const other of list) {
            if (other !== id) adjacency.get(id).add(other);
          }
        }
      }

      const visited = new Set();
      const groups = [];
      for (const id of adjacency.keys()) {
        if (visited.has(id)) continue;
        const stack = [id];
        const component = [];
        while (stack.length > 0) {
          const node = stack.pop();
          if (visited.has(node)) continue;
          visited.add(node);
          component.push(node);
          for (const nei of adjacency.get(node) || []) {
            if (!visited.has(nei)) stack.push(nei);
          }
        }
        if (component.length > 1) {
          const contacts = component
            .map((cid) => byId.get(cid))
            .filter(Boolean)
            .sort((a, b) => Number(b.is_primary || 0) - Number(a.is_primary || 0));
          groups.push(contacts);
        }
      }

      const masterDefaults = {};
      groups.forEach((g, idx) => {
        masterDefaults[idx] = g[0]?.id;
      });

      setDuplicateGroups(groups);
      setDuplicateMasterByGroup(masterDefaults);
      setShowDuplicatesModal(true);
    } catch (e) {
      toast?.error('Erreur détection des doublons');
    } finally {
      setScanningDuplicates(false);
    }
  };

  const handleMergeDuplicateGroup = async (groupIndex) => {
    const group = duplicateGroups[groupIndex] || [];
    if (group.length < 2) return;

    const masterId = duplicateMasterByGroup[groupIndex] || group[0].id;
    const master = group.find((c) => c.id === masterId);
    const duplicates = group.filter((c) => c.id !== masterId);
    if (!master || duplicates.length === 0) return;

    setMergingGroupIndex(groupIndex);
    try {
      const merged = { ...master };
      const fields = [
        'first_name',
        'last_name',
        'job_title',
        'category',
        'email',
        'phone',
        'phone2',
        'notes',
      ];

      for (const field of fields) {
        if (merged[field]) continue;
        const candidate = duplicates.find((d) => d[field]);
        if (candidate) merged[field] = candidate[field];
      }

      if (!merged.client_id)
        merged.client_id = duplicates.find((d) => d.client_id)?.client_id || null;
      if (!merged.supplier_id)
        merged.supplier_id = duplicates.find((d) => d.supplier_id)?.supplier_id || null;
      if (!merged.prestataire_id)
        merged.prestataire_id = duplicates.find((d) => d.prestataire_id)?.prestataire_id || null;

      const payload = {
        client_id: merged.client_id || null,
        supplier_id: merged.supplier_id || null,
        prestataire_id: merged.prestataire_id || null,
        first_name: merged.first_name || null,
        last_name: merged.last_name || master.last_name || 'Contact',
        job_title: merged.job_title || null,
        category: merged.category || null,
        email: merged.email || null,
        phone: merged.phone || null,
        phone2: merged.phone2 || null,
        is_primary: merged.is_primary ? 1 : 0,
        notes: merged.notes || null,
        is_active: merged.is_active !== undefined ? merged.is_active : 1,
      };

      await api.updateAnnuaireContact(master.id, payload);
      for (const dup of duplicates) {
        await api.deleteAnnuaireContact(dup.id);
      }

      toast?.success(`Fusion effectuée: ${duplicates.length} doublon(s) consolidé(s)`);
      setDuplicateGroups((prev) => prev.filter((_, idx) => idx !== groupIndex));
      setDataVersion((v) => v + 1);
      loadStats();
      refreshBus.publish('annuaire');
    } catch (e) {
      toast?.error(e.message || 'Erreur lors de la fusion');
    } finally {
      setMergingGroupIndex(null);
    }
  };

  const handleRefSave = async (formData) => {
    try {
      if (editingRef) {
        await api.updateAnnuaireRef(refTab, editingRef.id, formData);
      } else {
        await api.createAnnuaireRef(refTab, formData);
      }
      toast?.success('Référentiel sauvegardé');
      setShowRefForm(false);
      setEditingRef(null);
      setRefVersion((v) => v + 1);
      loadLookups();
      refreshBus.publish('annuaire');
    } catch (e) {
      toast?.error(e.message || 'Erreur');
    }
  };

  const handleRefDelete = (item) => {
    confirm({
      title: 'Supprimer',
      message: `Supprimer « ${item.name} » ?`,
      onConfirm: async () => {
        try {
          await api.deleteAnnuaireRef(refTab, item.id);
          toast?.success('Supprimé');
          setRefVersion((v) => v + 1);
          loadLookups();
          refreshBus.publish('annuaire');
        } catch (e) {
          toast?.error('Erreur');
        }
      },
    });
  };

  // ═══ Helpers ═══
  const getLookupName = (key, code) => {
    const list = lookups[key] || [];
    const found = list.find((l) => l.code === code);
    return found ? found.name : code || '—';
  };

  const totalPages = Math.ceil(total / 50);

  // Titre du volet de détail (clic sur une ligne)
  const selectedLabel = !panelItem
    ? ''
    : activeTab === 'contacts'
      ? [panelItem.first_name, panelItem.last_name].filter(Boolean).join(' ') || 'Contact'
      : panelItem.name || 'Détail';
  const selectedSubtitle = panelItem?.code_libre || (panelItem?.is_active === 0 ? 'Inactif' : '');

  // ═══ RENDU ═══
  return (
    <div className="annuaire-panel">
      {/* Toolbar unifiée : onglets + stats + recherche + actions */}
      <div className="annuaire-toolbar">
        <div className="annuaire-toolbar-top">
          <div className="annuaire-tabs">
            {ENTITY_TABS.map((tab) => {
              const Icon = tab.icon;
              return (
                <Button
                  variant="ghost"
                  key={tab.id}
                  className={`annuaire-tab ${activeTab === tab.id ? 'active' : ''}`}
                  onClick={() => handleTabChange(tab.id)}
                >
                  <Icon size={16} />
                  <span>{tab.label}</span>
                </Button>
              );
            })}
          </div>
          {stats && (
            <div className="annuaire-header-stats">
              <span className="stat-badge client">{stats.clients?.total || 0} clients</span>
              <span className="stat-badge supplier">
                {stats.suppliers?.total || 0} fournisseurs
              </span>
              <span className="stat-badge prestataire">
                {stats.prestataires?.total || 0} prestataires
              </span>
              <span className="stat-badge contact">{stats.contacts?.total || 0} contacts</span>
              <span className="stat-badge location">{stats.locations?.total || 0} lieux</span>
            </div>
          )}
          <Button
            variant="secondary"
            className="annuaire-gs-trigger"
            onClick={() => setShowGlobalSearch(true)}
          >
            <Search size={15} /> Recherche globale
          </Button>
        </div>

        <AnnuaireGlobalSearchModal
          open={showGlobalSearch}
          onClose={() => setShowGlobalSearch(false)}
        />

        {activeTab !== 'referentiels' && activeTab !== 'lieux' && (
          <div className="annuaire-toolbar-actions-row">
            <SearchBar
              value={searchTerm}
              onChange={(val) => {
                setSearchTerm(val);
                setPage(1);
              }}
              placeholder="Rechercher..."
            />
            <div className="annuaire-toolbar-actions">
              {(activeTab === 'clients' || activeTab === 'suppliers') && (
                <Button
                  variant="ghost"
                  size="sm"
                  iconOnly
                  aria-label="Filtres"
                  onClick={() => setShowFilters(!showFilters)}
                >
                  <Filter size={15} />
                </Button>
              )}
              {activeTab === 'clients' && currentUser?.isAdmin && (
                <Tooltip content="Import CSV Clients Locmat" position="bottom">
                  <Button variant="secondary" onClick={() => handleImportCSV('clients')}>
                    <Upload size={15} /> CSV
                  </Button>
                </Tooltip>
              )}
              {activeTab === 'suppliers' && currentUser?.isAdmin && (
                <Tooltip content="Import CSV Fournisseurs Locmat" position="bottom">
                  <Button variant="secondary" onClick={() => handleImportCSV('suppliers')}>
                    <Upload size={15} /> CSV
                  </Button>
                </Tooltip>
              )}
              {activeTab === 'contacts' && currentUser?.isAdmin && (
                <Tooltip content="Import CSV Contacts Locmat" position="bottom">
                  <Button variant="secondary" onClick={() => setShowContactsImport(true)}>
                    <Upload size={15} /> CSV
                  </Button>
                </Tooltip>
              )}
              {activeTab === 'contacts' && currentUser?.isAdmin && (
                <Tooltip content="Détection et fusion de doublons" position="bottom">
                  <Button
                    variant="secondary"
                    onClick={handleScanContactDuplicates}
                    disabled={scanningDuplicates}
                  >
                    {scanningDuplicates ? <Spinner size="sm" /> : <Filter size={15} />} Doublons
                  </Button>
                </Tooltip>
              )}
              {(activeTab === 'clients' ||
                activeTab === 'suppliers' ||
                activeTab === 'prestataires') &&
                currentUser?.isAdmin && (
                  <>
                    <Tooltip content="Correspondances lieux ↔ entités" position="bottom">
                      <Button variant="secondary" onClick={() => setShowMatching(true)}>
                        <MapPin size={15} /> Lier lieux
                      </Button>
                    </Tooltip>
                    <Tooltip
                      content="Correspondances client ↔ fournisseur ↔ prestataire"
                      position="bottom"
                    >
                      <Button variant="secondary" onClick={() => setShowEntityMatching(true)}>
                        <Link2 size={15} /> Lier entités
                      </Button>
                    </Tooltip>
                  </>
                )}
              {activeTab === 'contacts' && currentUser?.isAdmin && (
                <Tooltip content="Correspondances contacts ↔ entités via email" position="bottom">
                  <Button variant="secondary" onClick={() => setShowContactEntityMatching(true)}>
                    <Link2 size={15} /> Lier contacts
                  </Button>
                </Tooltip>
              )}
              <Button
                variant="primary"
                onClick={() => {
                  setEditingItem(null);
                  setShowForm(true);
                }}
              >
                <Plus size={15} /> Nouveau
              </Button>
            </div>
          </div>
        )}
      </div>

      {/* Filters bar */}
      {showFilters &&
        activeTab !== 'referentiels' &&
        activeTab !== 'contacts' &&
        activeTab !== 'lieux' && (
          <div className="annuaire-filters">
            {activeTab === 'clients' && (
              <Select
                value={typeFilter}
                onChange={(e) => {
                  setTypeFilter(e.target.value);
                  setPage(1);
                }}
              >
                <option value="">Tous les types</option>
                {CLIENT_TYPES.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </Select>
            )}
            {activeTab === 'suppliers' && (
              <Select
                value={typeFilter}
                onChange={(e) => {
                  setTypeFilter(e.target.value);
                  setPage(1);
                }}
              >
                <option value="">Tous les types</option>
                {SUPPLIER_TYPES.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </Select>
            )}
            <Select
              value={sectorFilter}
              onChange={(e) => {
                setSectorFilter(e.target.value);
                setPage(1);
              }}
            >
              <option value="">Tous les secteurs</option>
              {(lookups.activity_sectors || []).map((s) => (
                <option key={s.code} value={s.code}>
                  {s.name}
                </option>
              ))}
            </Select>
          </div>
        )}

      {/* Zone de travail : liste à gauche, volet de détail docké à droite */}
      <div className="annuaire-split">
        <div className="annuaire-split-main">
          {/* Lieux Tab — composant autonome */}
          {activeTab === 'lieux' && (
            <LocationsTab
              currentUser={currentUser}
              selectedId={selectedItem?.id}
              onSelect={handleSelectItem}
              mapRequest={mapRequest}
              onMapRequestHandled={handleMapRequestHandled}
            />
          )}

          {/* Content */}
          {activeTab !== 'lieux' && (
            <div className="annuaire-content">
              {loading ? (
                <div className="annuaire-loading annuaire-loading--skeleton" aria-busy="true">
                  <Skeleton count={8} height={38} gap={10} />
                  <span className="sr-only">Chargement de l’annuaire…</span>
                </div>
              ) : activeTab === 'referentiels' ? (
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
              ) : (
                <>
                  <EntityTable
                    data={data}
                    entityType={activeTab}
                    currentUser={currentUser}
                    selectedId={selectedItem?.id}
                    getLookupName={getLookupName}
                    onSelect={handleSelectItem}
                    onEdit={(item) => {
                      setEditingItem(item);
                      setShowForm(true);
                    }}
                    onDelete={handleDelete}
                  />
                  {totalPages > 1 && (
                    <div className="annuaire-pagination">
                      <Button
                        variant="ghost"
                        disabled={page <= 1}
                        onClick={() => setPage((p) => p - 1)}
                      >
                        ← Précédent
                      </Button>
                      <span>
                        Page {page} / {totalPages} ({total} résultats)
                      </span>
                      <Button
                        variant="ghost"
                        disabled={page >= totalPages}
                        onClick={() => setPage((p) => p + 1)}
                      >
                        Suivant →
                      </Button>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>

        {/* Volet de détail docké — ouvert au clic sur une ligne */}
        <AnnuaireDetailPanel
          inline
          open={!!selectedItem}
          onClose={() => setSelectedItem(null)}
          title={selectedLabel}
          subtitle={selectedSubtitle}
          color={ANNUAIRE_TAB_COLORS[activeTab]}
          footer={
            currentUser?.isAdmin && activeTab !== 'lieux' ? (
              <Button
                variant="secondary"
                onClick={() => {
                  setEditingItem(panelItem);
                  setShowForm(true);
                  setSelectedItem(null);
                }}
              >
                <Edit2 size={14} /> Modifier
              </Button>
            ) : null
          }
        >
          {!panelItem ? null : activeTab === 'contacts' ? (
            <ContactDetailContent item={panelItem} />
          ) : activeTab === 'lieux' ? (
            <LocationDetailContent
              item={panelItem}
              onOpenMap={() => setMapRequest({ location: panelItem })}
            />
          ) : (
            <DetailView
              embedded
              item={panelItem}
              entityType={activeTab}
              lookups={lookups}
              getLookupName={getLookupName}
              currentUser={currentUser}
              onBack={() => setSelectedItem(null)}
              onEdit={(item) => {
                setEditingItem(item);
                setShowForm(true);
                setSelectedItem(null);
              }}
              onAddContact={(parentType, parentId) => {
                handleTabChange('contacts');
                setContactParentType(parentType);
                setContactParentId(parentId);
                setTimeout(() => {
                  setEditingItem(null);
                  setShowForm(true);
                }, 100);
              }}
              toast={toast}
            />
          )}
        </AnnuaireDetailPanel>
      </div>

      {/* Form Modal */}
      {showForm && (
        <EntityFormModal
          entityType={activeTab}
          item={editingItem}
          lookups={lookups}
          contactParentType={contactParentType}
          contactParentId={contactParentId}
          onSave={handleSave}
          onClose={() => {
            setShowForm(false);
            setEditingItem(null);
          }}
        />
      )}

      {/* Ref Form Modal */}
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

      {showContactsImport && (
        <ContactsCSVImportDialog
          onClose={() => setShowContactsImport(false)}
          onSuccess={() => {
            setDataVersion((v) => v + 1);
            loadStats();
            refreshBus.publish('annuaire');
          }}
          toast={toast}
        />
      )}

      {showMatching && (
        <MatchingLocationsModal
          onClose={() => setShowMatching(false)}
          onLinked={(count) => {
            toast.success(`${count} entité(s) liée(s) à un lieu`);
            setDataVersion((v) => v + 1);
            refreshBus.publish('annuaire');
          }}
        />
      )}
      {showEntityMatching && (
        <MatchingEntitiesModal
          onClose={() => setShowEntityMatching(false)}
          onLinked={(count) => {
            toast.success(`${count} liaison(s) entité créées`);
            setDataVersion((v) => v + 1);
            refreshBus.publish('annuaire');
          }}
        />
      )}
      {showContactEntityMatching && (
        <MatchingContactEntitiesModal
          onClose={() => setShowContactEntityMatching(false)}
          onLinked={(count) => {
            toast.success(`${count} contact(s) lié(s) à une entité`);
            setDataVersion((v) => v + 1);
            refreshBus.publish('annuaire');
          }}
        />
      )}

      {showDuplicatesModal && (
        <ModalLayout
          open
          size="xl"
          title="Doublons contacts"
          onClose={() => setShowDuplicatesModal(false)}
        >
          <div className="annuaire-duplicates-modal">
            {duplicateGroups.length === 0 ? (
              <div className="annuaire-empty">Aucun doublon détecté</div>
            ) : (
              duplicateGroups.map((group, groupIndex) => (
                <div key={groupIndex} className="annuaire-duplicate-group">
                  <div className="annuaire-duplicate-group-head">
                    <strong>Groupe {groupIndex + 1}</strong>
                    <span>{group.length} contacts potentiellement doublons</span>
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => handleMergeDuplicateGroup(groupIndex)}
                      disabled={mergingGroupIndex === groupIndex}
                    >
                      Fusionner
                    </Button>
                  </div>
                  <Table className="annuaire-duplicates-table app-data-table is-compact">
                    <thead>
                      <tr>
                        <th>Maître</th>
                        <th>Nom</th>
                        <th>Fonction</th>
                        <th>Entité</th>
                        <th>Téléphone</th>
                        <th>Email</th>
                      </tr>
                    </thead>
                    <tbody>
                      {group.map((c) => (
                        <tr key={c.id}>
                          <td>
                            <Checkbox
                              checked={duplicateMasterByGroup[groupIndex] === c.id}
                              onChange={() =>
                                setDuplicateMasterByGroup((prev) => ({
                                  ...prev,
                                  [groupIndex]: c.id,
                                }))
                              }
                            />
                          </td>
                          <td>{contactDisplayName(c)}</td>
                          <td>{c.job_title || '—'}</td>
                          <td>{contactEntityLabel(c)}</td>
                          <td>{c.phone || c.phone2 || '—'}</td>
                          <td>{c.email || '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </Table>
                </div>
              ))
            )}
          </div>
        </ModalLayout>
      )}
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════
// ENTITY TABLE
// ═══════════════════════════════════════════════════════════════
const ANNUAIRE_COLS = {
  contacts: { name: 200, job: 160, entity: 200, phone: 140, email: 220, actions: 150 },
  clients: {
    code: 100,
    name: 220,
    city: 160,
    phone: 140,
    email: 220,
    type: 110,
    contacts: 90,
    actions: 150,
  },
  suppliers: {
    code: 100,
    name: 220,
    city: 160,
    phone: 140,
    email: 220,
    type: 110,
    contacts: 90,
    actions: 150,
  },
  prestataires: {
    code: 100,
    name: 220,
    city: 160,
    phone: 140,
    email: 220,
    contacts: 90,
    actions: 150,
  },
};

function EntityTable({
  data,
  entityType,
  currentUser,
  selectedId,
  _getLookupName,
  onSelect,
  onEdit,
  onDelete,
}) {
  const cols = ANNUAIRE_COLS[entityType] || ANNUAIRE_COLS.contacts;
  const { getColProps, getResizerProps } = useResizableColumns(`annuaire-${entityType}`, cols);
  const { sorted, getThProps, getSortIndicator } = useSortableData(data, {
    initialCol: entityType === 'contacts' ? 'last_name' : 'name',
    getValue: (row, col) => {
      if (col === 'fullName') return `${row.last_name || ''} ${row.first_name || ''}`.trim();
      if (col === 'entity')
        return row.client_name || row.supplier_name || row.prestataire_name || '';
      if (col === 'city') return [row.postal_code, row.city].filter(Boolean).join(' ');
      if (col === 'contact_count') return Number(row.contact_count) || 0;
      return row[col];
    },
  });
  if (!data.length) {
    return (
      <div className="annuaire-empty">
        <p>Aucun enregistrement trouvé</p>
      </div>
    );
  }

  if (entityType === 'contacts') {
    return (
      <div className="annuaire-table-wrapper">
        <Table className="annuaire-table app-data-table">
          <colgroup>
            {Object.keys(cols).map((k) => (
              <col key={k} {...getColProps(k)} />
            ))}
          </colgroup>
          <thead>
            <tr>
              <th {...getThProps('fullName')}>
                Nom<span className="app-sort-indicator">{getSortIndicator('fullName')}</span>
                <span {...getResizerProps('name')} />
              </th>
              <th {...getThProps('job_title')}>
                Fonction<span className="app-sort-indicator">{getSortIndicator('job_title')}</span>
                <span {...getResizerProps('job')} />
              </th>
              <th {...getThProps('entity')}>
                Entité<span className="app-sort-indicator">{getSortIndicator('entity')}</span>
                <span {...getResizerProps('entity')} />
              </th>
              <th {...getThProps('phone')}>
                Téléphone<span className="app-sort-indicator">{getSortIndicator('phone')}</span>
                <span {...getResizerProps('phone')} />
              </th>
              <th {...getThProps('email')}>
                Email<span className="app-sort-indicator">{getSortIndicator('email')}</span>
                <span {...getResizerProps('email')} />
              </th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((c) => (
              <tr
                key={c.id}
                className={`is-clickable${selectedId === c.id ? ' selected' : ''}`}
                tabIndex={0}
                aria-selected={selectedId === c.id}
                onClick={() => onSelect(c)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelect(c);
                  }
                }}
              >
                <td className="name-cell">
                  {c.is_primary ? <Star size={12} className="primary-star" /> : null}
                  {c.first_name} <strong>{c.last_name}</strong>
                </td>
                <td>{c.job_title || '—'}</td>
                <td className="entity-cell">
                  {c.client_name && (
                    <span className="entity-tag client">Client: {c.client_name}</span>
                  )}
                  {c.supplier_name && (
                    <span className="entity-tag supplier">Fourn: {c.supplier_name}</span>
                  )}
                  {c.prestataire_name && (
                    <span className="entity-tag prestataire">Presta: {c.prestataire_name}</span>
                  )}
                </td>
                <td>{c.phone ? <a href={`tel:${c.phone}`}>{c.phone}</a> : '—'}</td>
                <td>{c.email ? <a href={`mailto:${c.email}`}>{c.email}</a> : '—'}</td>
                <td className="actions-cell" onClick={(e) => e.stopPropagation()}>
                  <Tooltip content="Voir">
                    <Button
                      variant="ghost"
                      aria-label={`Voir la fiche de ${contactDisplayName(c)}`}
                      onClick={() => onSelect(c)}
                    >
                      <Eye size={14} />
                    </Button>
                  </Tooltip>
                  {currentUser?.isAdmin && (
                    <Tooltip content="Modifier">
                      <Button
                        variant="ghost"
                        aria-label={`Modifier ${contactDisplayName(c)}`}
                        onClick={() => onEdit(c)}
                      >
                        <Edit2 size={14} />
                      </Button>
                    </Tooltip>
                  )}
                  {currentUser?.isAdmin && (
                    <Tooltip content="Supprimer">
                      <Button
                        variant="danger"
                        iconOnly
                        aria-label={`Supprimer ${contactDisplayName(c)}`}
                        onClick={() => onDelete(c)}
                      >
                        <Trash2 size={14} />
                      </Button>
                    </Tooltip>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
      </div>
    );
  }

  // Clients / Suppliers / Prestataires
  return (
    <div className="annuaire-table-wrapper">
      <Table className="annuaire-table app-data-table">
        <colgroup>
          {Object.keys(cols).map((k) => (
            <col key={k} {...getColProps(k)} />
          ))}
        </colgroup>
        <thead>
          <tr>
            <th {...getThProps('code_libre')}>
              Code<span className="app-sort-indicator">{getSortIndicator('code_libre')}</span>
              <span {...getResizerProps('code')} />
            </th>
            <th {...getThProps('name')}>
              Nom<span className="app-sort-indicator">{getSortIndicator('name')}</span>
              <span {...getResizerProps('name')} />
            </th>
            <th {...getThProps('city')}>
              Ville<span className="app-sort-indicator">{getSortIndicator('city')}</span>
              <span {...getResizerProps('city')} />
            </th>
            <th {...getThProps('phone')}>
              Téléphone<span className="app-sort-indicator">{getSortIndicator('phone')}</span>
              <span {...getResizerProps('phone')} />
            </th>
            <th {...getThProps('email')}>
              Email<span className="app-sort-indicator">{getSortIndicator('email')}</span>
              <span {...getResizerProps('email')} />
            </th>
            {entityType !== 'prestataires' && (
              <th {...getThProps('type')}>
                Type<span className="app-sort-indicator">{getSortIndicator('type')}</span>
                <span {...getResizerProps('type')} />
              </th>
            )}
            <th {...getThProps('contact_count')} className="app-sortable is-center">
              Contacts
              <span className="app-sort-indicator">{getSortIndicator('contact_count')}</span>
              <span {...getResizerProps('contacts')} />
            </th>
            <th>Actions</th>
          </tr>
        </thead>
        <tbody>
          {sorted.map((item) => (
            <tr
              key={item.id}
              className={`is-clickable${item.is_active === 0 ? ' inactive-row' : ''}${selectedId === item.id ? ' selected' : ''}`}
              tabIndex={0}
              aria-selected={selectedId === item.id}
              onClick={() => onSelect(item)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelect(item);
                }
              }}
            >
              <td className="code-cell">{item.code_libre || '—'}</td>
              <td className="name-cell">
                <strong>{item.name}</strong>
                {item.is_active === 0 && <span className="inactive-badge">Inactif</span>}
              </td>
              <td>{[item.postal_code, item.city].filter(Boolean).join(' ') || '—'}</td>
              <td>{item.phone ? <a href={`tel:${item.phone}`}>{item.phone}</a> : '—'}</td>
              <td>{item.email ? <a href={`mailto:${item.email}`}>{item.email}</a> : '—'}</td>
              {entityType !== 'prestataires' && (
                <td>
                  <span className={`type-badge ${item.type || ''}`}>{item.type || '—'}</span>
                </td>
              )}
              <td className="count-cell">{item.contact_count || 0}</td>
              <td className="actions-cell" onClick={(e) => e.stopPropagation()}>
                <Tooltip content="Voir">
                  <Button
                    variant="ghost"
                    aria-label={`Voir la fiche de ${item.name}`}
                    onClick={() => onSelect(item)}
                  >
                    <Eye size={14} />
                  </Button>
                </Tooltip>
                {currentUser?.isAdmin && (
                  <Tooltip content="Modifier">
                    <Button
                      variant="ghost"
                      aria-label={`Modifier ${item.name}`}
                      onClick={() => onEdit(item)}
                    >
                      <Edit2 size={14} />
                    </Button>
                  </Tooltip>
                )}
                {currentUser?.isAdmin && (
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
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </Table>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════
// DETAIL VIEW
// ═══════════════════════════════════════════════════════════════
function DetailView({
  item,
  entityType,
  embedded = false,
  _lookups,
  getLookupName,
  currentUser,
  onBack,
  onEdit,
  onAddContact,
  toast,
}) {
  const [detail, setDetail] = useState(null);
  const [loading, setLoading] = useState(true);
  const [linkSearch, setLinkSearch] = useState('');
  const [linkResults, setLinkResults] = useState([]);
  const [showLinkSearch, setShowLinkSearch] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const fetchDetail = async () => {
      setLoading(true);
      try {
        let d;
        switch (entityType) {
          case 'clients':
            d = await api.getAnnuaireClient(item.id);
            break;
          case 'suppliers':
            d = await api.getAnnuaireSupplier(item.id);
            break;
          case 'prestataires':
            d = await api.getAnnuairePrestataire(item.id);
            break;
          default:
            d = item;
        }
        if (!cancelled) setDetail(d);
      } catch (e) {
        if (!cancelled) toast?.error('Erreur chargement détail');
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    fetchDetail();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item.id, entityType]);

  // Recherche de contacts existants pour liaison
  useEffect(() => {
    if (!showLinkSearch || linkSearch.length < 2) {
      setLinkResults([]);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const result = await api.getAnnuaireContacts({ search: linkSearch, limit: 10 });
        // Exclure ceux déjà liés à cette entité
        const existingIds = new Set((detail?.contacts || []).map((c) => c.id));
        setLinkResults((result.data || []).filter((c) => !existingIds.has(c.id)));
      } catch {
        setLinkResults([]);
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [linkSearch, showLinkSearch, detail]);

  const handleLinkContact = async (contact) => {
    const parentType =
      entityType === 'clients' ? 'client' : entityType === 'suppliers' ? 'supplier' : 'prestataire';
    const idField =
      parentType === 'client'
        ? 'client_id'
        : parentType === 'supplier'
          ? 'supplier_id'
          : 'prestataire_id';
    try {
      await api.updateAnnuaireContact(contact.id, { [idField]: detail.id });
      // Refresh
      let d;
      switch (entityType) {
        case 'clients':
          d = await api.getAnnuaireClient(detail.id);
          break;
        case 'suppliers':
          d = await api.getAnnuaireSupplier(detail.id);
          break;
        case 'prestataires':
          d = await api.getAnnuairePrestataire(detail.id);
          break;
        default:
          d = detail;
      }
      setDetail(d);
      setShowLinkSearch(false);
      setLinkSearch('');
      setLinkResults([]);
      refreshBus.publish('annuaire');
      toast?.success(`${contact.first_name || ''} ${contact.last_name} lié avec succès`);
    } catch {
      toast?.error('Erreur lors de la liaison');
    }
  };

  if (loading || !detail)
    return (
      <div className="annuaire-loading">
        <Spinner size="lg" />
      </div>
    );

  const serviceTypes = (() => {
    try {
      return JSON.parse(detail.service_types || '[]');
    } catch {
      return [];
    }
  })();

  const parentType =
    entityType === 'clients' ? 'client' : entityType === 'suppliers' ? 'supplier' : 'prestataire';

  return (
    <div className={`annuaire-detail${embedded ? ' is-embedded' : ''}`}>
      {!embedded && (
        <div className="detail-header">
          <Button variant="ghost" onClick={onBack}>
            <ArrowLeft size={16} /> Retour
          </Button>
          <div className="detail-title">
            <h3>{detail.name}</h3>
            {detail.code_libre && <span className="code-badge">{detail.code_libre}</span>}
            {detail.is_active === 0 && <span className="inactive-badge">Inactif</span>}
          </div>
          {currentUser?.isAdmin && (
            <Button variant="secondary" onClick={() => onEdit(detail)}>
              <Edit2 size={14} /> Modifier
            </Button>
          )}
        </div>
      )}

      <div className="detail-grid">
        {/* Infos générales */}
        <div className="detail-section">
          <h4>Informations générales</h4>
          <div className="detail-fields">
            {detail.type && (
              <div className="field">
                <label>Type</label>
                <span className={`type-badge ${detail.type}`}>{detail.type}</span>
              </div>
            )}
            {detail.legal_structure && (
              <div className="field">
                <label>Forme juridique</label>
                <span>{getLookupName('legal_structures', detail.legal_structure)}</span>
              </div>
            )}
            {detail.siret && (
              <div className="field">
                <label>SIRET</label>
                <span>{detail.siret}</span>
              </div>
            )}
            {detail.tva_intra && (
              <div className="field">
                <label>TVA Intra.</label>
                <span>{detail.tva_intra}</span>
              </div>
            )}
            {detail.activity_sector && (
              <div className="field">
                <label>Secteur</label>
                <span>{getLookupName('activity_sectors', detail.activity_sector)}</span>
              </div>
            )}
          </div>
        </div>

        {/* Coordonnées */}
        <div className="detail-section">
          <h4>Coordonnées</h4>
          <div className="detail-fields">
            {detail.address && (
              <div className="field">
                <label>
                  <MapPin size={13} /> Adresse
                </label>
                <span>{detail.address}</span>
              </div>
            )}
            {(detail.postal_code || detail.city) && (
              <div className="field">
                <label>Ville</label>
                <span>{[detail.postal_code, detail.city].filter(Boolean).join(' ')}</span>
              </div>
            )}
            {detail.country && detail.country !== 'France' && (
              <div className="field">
                <label>Pays</label>
                <span>{detail.country}</span>
              </div>
            )}
            {detail.phone && (
              <div className="field">
                <label>
                  <Phone size={13} /> Tél.
                </label>
                <a href={`tel:${detail.phone}`}>{detail.phone}</a>
              </div>
            )}
            {detail.phone2 && (
              <div className="field">
                <label>
                  <Phone size={13} /> Tél. 2
                </label>
                <a href={`tel:${detail.phone2}`}>{detail.phone2}</a>
              </div>
            )}
            {detail.email && (
              <div className="field">
                <label>
                  <Mail size={13} /> Email
                </label>
                <a href={`mailto:${detail.email}`}>{detail.email}</a>
              </div>
            )}
            {detail.website &&
              (() => {
                try {
                  const url = detail.website.startsWith('http')
                    ? detail.website
                    : `https://${detail.website}`;
                  const parsed = new URL(url);
                  if (!['http:', 'https:'].includes(parsed.protocol))
                    return (
                      <div className="field">
                        <label>
                          <Globe size={13} /> Site web
                        </label>
                        <span>{detail.website}</span>
                      </div>
                    );
                  return (
                    <div className="field">
                      <label>
                        <Globe size={13} /> Site web
                      </label>
                      <a href={url} target="_blank" rel="noreferrer">
                        {detail.website}
                      </a>
                    </div>
                  );
                } catch {
                  return (
                    <div className="field">
                      <label>
                        <Globe size={13} /> Site web
                      </label>
                      <span>{detail.website}</span>
                    </div>
                  );
                }
              })()}
          </div>
        </div>

        {/* Prestations */}
        {serviceTypes.length > 0 && (
          <div className="detail-section">
            <h4>Types de prestation</h4>
            <div className="tags-list">
              {serviceTypes.map((code) => (
                <span key={code} className="service-tag">
                  {getLookupName('service_types', code)}
                </span>
              ))}
            </div>
          </div>
        )}

        {/* Notes */}
        {detail.notes && (
          <div className="detail-section full-width">
            <h4>Notes</h4>
            <p className="notes-text">{detail.notes}</p>
          </div>
        )}

        {/* Contacts */}
        <div className="detail-section full-width">
          <SectionHeader
            as="h4"
            title={`Contacts (${detail.contacts?.length || 0})`}
            actions={
              <div className="contacts-section-actions">
                <Button variant="ghost" size="sm" onClick={() => setShowLinkSearch((s) => !s)}>
                  <Contact size={13} /> Lier existant
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => onAddContact(parentType, detail.id)}
                >
                  <Plus size={13} /> Ajouter
                </Button>
              </div>
            }
          />
          {showLinkSearch && (
            <div className="link-contact-search">
              <Input
                value={linkSearch}
                onChange={(e) => setLinkSearch(e.target.value)}
                placeholder="Rechercher un contact existant..."
                autoFocus
              />
              {linkResults.length > 0 && (
                <div className="link-contact-results">
                  {linkResults.map((c) => (
                    <div
                      key={c.id}
                      className="link-contact-item"
                      onClick={() => handleLinkContact(c)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          handleLinkContact(c);
                        }
                      }}
                    >
                      <span>
                        {c.first_name} <strong>{c.last_name}</strong>
                      </span>
                      {c.job_title && <span className="link-contact-job">{c.job_title}</span>}
                      {(c.client_name || c.supplier_name || c.prestataire_name) && (
                        <span className="link-contact-entity">
                          {c.client_name || c.supplier_name || c.prestataire_name}
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
          {detail.contacts?.length > 0 ? (
            <div className="contacts-grid">
              {detail.contacts.map((c) => (
                <div key={c.id} className="contact-card">
                  {c.is_primary ? <Star size={12} className="primary-star" /> : null}
                  <div className="contact-name">
                    {c.first_name} <strong>{c.last_name}</strong>
                  </div>
                  {c.job_title && <div className="contact-job">{c.job_title}</div>}
                  {c.phone && (
                    <div className="contact-info">
                      <Phone size={12} /> <a href={`tel:${c.phone}`}>{c.phone}</a>
                    </div>
                  )}
                  {c.email && (
                    <div className="contact-info">
                      <Mail size={12} /> <a href={`mailto:${c.email}`}>{c.email}</a>
                    </div>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <p className="empty-text">Aucun contact associé</p>
          )}
        </div>

        {/* Commandes (fournisseurs) */}
        {entityType === 'suppliers' && detail.orders?.length > 0 && (
          <div className="detail-section full-width">
            <h4>Dernières commandes</h4>
            <Table className="mini-table app-data-table is-compact">
              <thead>
                <tr>
                  <th>Réf.</th>
                  <th>Date</th>
                  <th>Statut</th>
                  <th>Total TTC</th>
                </tr>
              </thead>
              <tbody>
                {detail.orders.map((o) => (
                  <tr key={o.id}>
                    <td>{o.reference}</td>
                    <td>{o.order_date || '—'}</td>
                    <td>
                      <span className={`status-badge ${o.status}`}>{o.status}</span>
                    </td>
                    <td>{o.total_ttc ? `${o.total_ttc.toFixed(2)} €` : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </div>
        )}
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════
// FORM MODAL
// ═══════════════════════════════════════════════════════════════
function EntityFormModal({
  entityType,
  item,
  lookups,
  contactParentType,
  contactParentId,
  onSave,
  onClose,
}) {
  const isEdit = !!item;
  const isContact = entityType === 'contacts';

  const [form, setForm] = useState(() => {
    if (isContact) {
      return {
        first_name: item?.first_name || '',
        last_name: item?.last_name || '',
        job_title: item?.job_title || '',
        category: item?.category || '',
        email: item?.email || '',
        phone: item?.phone || '',
        phone2: item?.phone2 || '',
        is_primary: item?.is_primary || false,
        notes: item?.notes || '',
        client_id: item?.client_id || (contactParentType === 'client' ? contactParentId : '') || '',
        supplier_id:
          item?.supplier_id || (contactParentType === 'supplier' ? contactParentId : '') || '',
        prestataire_id:
          item?.prestataire_id ||
          (contactParentType === 'prestataire' ? contactParentId : '') ||
          '',
      };
    }
    // Parse service_types
    let st = [];
    try {
      st = JSON.parse(item?.service_types || '[]');
    } catch {}

    return {
      name: item?.name || '',
      code_libre: item?.code_libre || '',
      email: item?.email || '',
      phone: item?.phone || '',
      phone2: item?.phone2 || '',
      address: item?.address || '',
      postal_code: item?.postal_code || '',
      city: item?.city || '',
      country: item?.country || 'France',
      type:
        item?.type ||
        (entityType === 'clients' ? 'client' : entityType === 'suppliers' ? 'fournisseur' : ''),
      legal_structure: item?.legal_structure || '',
      siret: item?.siret || '',
      tva_intra: item?.tva_intra || '',
      website: item?.website || '',
      activity_sector: item?.activity_sector || '',
      service_types: st,
      notes: item?.notes || '',
      is_active: item?.is_active !== undefined ? item.is_active : 1,
      contact_name: item?.contact_name || '',
      location_id: item?.location_id || '',
    };
  });

  // Liste des lieux pour le sélecteur de liaison
  const [locationsList, setLocationsList] = useState([]);
  useEffect(() => {
    if (!isContact) {
      api
        .getLocations()
        .then((res) => setLocationsList(res || []))
        .catch(() => {});
    }
  }, [isContact]);

  // Recherche d'entités pour le sélecteur de liaison contact
  const [entitySearch, setEntitySearch] = useState('');
  const [entitySearchResults, setEntitySearchResults] = useState([]);
  const [entitySearchLoading, setEntitySearchLoading] = useState(false);
  const [selectedParentType, setSelectedParentType] = useState(
    contactParentType ||
      (item?.client_id
        ? 'client'
        : item?.supplier_id
          ? 'supplier'
          : item?.prestataire_id
            ? 'prestataire'
            : ''),
  );
  const [selectedParentLabel, setSelectedParentLabel] = useState(
    item?.client_name || item?.supplier_name || item?.prestataire_name || '',
  );
  const hasPresetParent = !!(contactParentType && contactParentId);

  // Recherche debounced d'entités
  useEffect(() => {
    if (!isContact || hasPresetParent || !selectedParentType || entitySearch.length < 2) {
      setEntitySearchResults([]);
      return;
    }
    const timer = setTimeout(async () => {
      setEntitySearchLoading(true);
      try {
        let result;
        const params = { search: entitySearch, limit: 10 };
        if (selectedParentType === 'client') result = await api.getAnnuaireClients(params);
        else if (selectedParentType === 'supplier') result = await api.getAnnuaireSuppliers(params);
        else result = await api.getAnnuairePrestataires(params);
        setEntitySearchResults(result.data || []);
      } catch {
        setEntitySearchResults([]);
      } finally {
        setEntitySearchLoading(false);
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [entitySearch, selectedParentType, isContact, hasPresetParent]);

  const handleSelectParentEntity = (entity) => {
    const idField =
      selectedParentType === 'client'
        ? 'client_id'
        : selectedParentType === 'supplier'
          ? 'supplier_id'
          : 'prestataire_id';
    setForm((prev) => ({
      ...prev,
      client_id: '',
      supplier_id: '',
      prestataire_id: '',
      [idField]: entity.id,
    }));
    setSelectedParentLabel(entity.name);
    setEntitySearch('');
    setEntitySearchResults([]);
  };

  const handleClearParentEntity = () => {
    setForm((prev) => ({ ...prev, client_id: '', supplier_id: '', prestataire_id: '' }));
    setSelectedParentLabel('');
  };

  const handleChange = (field, value) => setForm((prev) => ({ ...prev, [field]: value }));

  const toggleServiceType = (code) => {
    setForm((prev) => {
      const list = prev.service_types || [];
      return {
        ...prev,
        service_types: list.includes(code) ? list.filter((c) => c !== code) : [...list, code],
      };
    });
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    const data = { ...form };
    // Clean empty strings to null
    for (const [k, v] of Object.entries(data)) {
      if (v === '') data[k] = null;
    }
    if (isContact) {
      data.is_primary = data.is_primary ? 1 : 0;
    }
    resetDirty();
    onSave(data);
  };

  const types =
    entityType === 'clients' ? CLIENT_TYPES : entityType === 'suppliers' ? SUPPLIER_TYPES : [];

  const { confirm, ConfirmDialogRenderer } = useConfirmDialog();
  const { resetDirty, guardClose } = useDirtyForm(form, { confirmer: confirm });
  const handleSafeClose = guardClose(onClose);

  return (
    <>
      <ModalLayout
        open
        onClose={handleSafeClose}
        title={`${isEdit ? 'Modifier' : 'Nouveau'} ${
          isContact
            ? 'contact'
            : entityType === 'clients'
              ? 'client'
              : entityType === 'suppliers'
                ? 'fournisseur'
                : 'prestataire'
        }`}
        size="lg"
        className="annuaire-form-modal"
        footer={
          <>
            <Button variant="ghost" onClick={handleSafeClose}>
              Annuler
            </Button>
            <Button variant="primary" type="submit" form="entity-form">
              <Check size={15} /> {isEdit ? 'Modifier' : 'Créer'}
            </Button>
          </>
        }
      >
        <form id="entity-form" onSubmit={handleSubmit} className="annuaire-form">
          {isContact ? (
            // ─── Contact form ───
            <>
              {/* Sélecteur d'entité parente (si pas pré-défini) */}
              {!hasPresetParent && (
                <div className="contact-parent-selector">
                  <FormField className="form-group" label="Rattacher à">
                    <div className="contact-parent-row">
                      <Select
                        value={selectedParentType}
                        onChange={(e) => {
                          setSelectedParentType(e.target.value);
                          handleClearParentEntity();
                          setEntitySearch('');
                        }}
                      >
                        <option value="">— Aucun (contact libre) —</option>
                        <option value="client">Client</option>
                        <option value="supplier">Fournisseur</option>
                        <option value="prestataire">Prestataire</option>
                      </Select>
                    </div>
                  </FormField>
                  {selectedParentType && (
                    <FormField
                      className="form-group"
                      label={selectedParentLabel ? 'Entité liée' : 'Rechercher...'}
                    >
                      {selectedParentLabel ? (
                        <div className="contact-parent-selected">
                          <span className={`entity-tag ${selectedParentType}`}>
                            {selectedParentLabel}
                          </span>
                          <Button variant="ghost" type="button" onClick={handleClearParentEntity}>
                            <X size={14} />
                          </Button>
                        </div>
                      ) : (
                        <div className="contact-parent-search-wrapper">
                          <Input
                            value={entitySearch}
                            onChange={(e) => setEntitySearch(e.target.value)}
                            placeholder={`Rechercher un ${selectedParentType === 'client' ? 'client' : selectedParentType === 'supplier' ? 'fournisseur' : 'prestataire'}...`}
                            autoFocus
                          />
                          {entitySearchLoading && <Spinner size="sm" />}
                          {entitySearchResults.length > 0 && (
                            <div className="contact-parent-results">
                              {entitySearchResults.map((e) => (
                                <div
                                  key={e.id}
                                  className="contact-parent-result-item"
                                  onClick={() => handleSelectParentEntity(e)}
                                  role="button"
                                  tabIndex={0}
                                  onKeyDown={(event) => {
                                    if (event.key === 'Enter' || event.key === ' ') {
                                      event.preventDefault();
                                      handleSelectParentEntity(e);
                                    }
                                  }}
                                >
                                  <strong>{e.name}</strong>
                                  {e.city && <span className="result-city">{e.city}</span>}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </FormField>
                  )}
                </div>
              )}
              <div className="form-row">
                <FormField className="form-group" label="Prénom">
                  <Input
                    maxLength={100}
                    value={form.first_name || ''}
                    onChange={(e) => handleChange('first_name', e.target.value)}
                  />
                </FormField>
                <FormField className="form-group" label="Nom" required>
                  <Input
                    maxLength={100}
                    value={form.last_name || ''}
                    onChange={(e) => handleChange('last_name', e.target.value)}
                    required
                  />
                </FormField>
              </div>
              <div className="form-row">
                <FormField className="form-group" label="Fonction">
                  <Input
                    maxLength={100}
                    value={form.job_title || ''}
                    onChange={(e) => handleChange('job_title', e.target.value)}
                  />
                </FormField>
                <FormField className="form-group" label="Catégorie">
                  <Select
                    value={form.category || ''}
                    onChange={(e) => handleChange('category', e.target.value)}
                  >
                    <option value="">— Choisir —</option>
                    {(lookups.contact_categories || []).map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.name}
                      </option>
                    ))}
                  </Select>
                </FormField>
              </div>
              <div className="form-row">
                <FormField className="form-group" label="Téléphone">
                  <Input
                    maxLength={20}
                    value={form.phone || ''}
                    onChange={(e) => handleChange('phone', e.target.value)}
                  />
                </FormField>
                <FormField className="form-group" label="Tél. 2">
                  <Input
                    maxLength={20}
                    value={form.phone2 || ''}
                    onChange={(e) => handleChange('phone2', e.target.value)}
                  />
                </FormField>
              </div>
              <FormField className="form-group" label="Email">
                <Input
                  type="email"
                  maxLength={254}
                  value={form.email || ''}
                  onChange={(e) => handleChange('email', e.target.value)}
                />
              </FormField>
              <div className="form-group">
                <label className="checkbox-label">
                  <Checkbox
                    checked={form.is_primary || false}
                    onChange={(e) => handleChange('is_primary', e.target.checked)}
                  />
                  Contact principal
                </label>
              </div>
              <FormField className="form-group" label="Notes">
                <Textarea
                  value={form.notes || ''}
                  onChange={(e) => handleChange('notes', e.target.value)}
                  rows={2}
                />
              </FormField>
            </>
          ) : (
            // ─── Entity form (client/supplier/prestataire) ───
            <>
              <div className="form-row">
                <FormField className="form-group flex-2" label="Nom" required>
                  <Input
                    maxLength={200}
                    value={form.name}
                    onChange={(e) => handleChange('name', e.target.value)}
                    required
                  />
                </FormField>
                <FormField className="form-group" label="Code libre">
                  <Input
                    maxLength={50}
                    value={form.code_libre || ''}
                    onChange={(e) => handleChange('code_libre', e.target.value)}
                  />
                </FormField>
              </div>

              {types.length > 0 && (
                <div className="form-row">
                  <FormField className="form-group" label="Type">
                    <Select
                      value={form.type || ''}
                      onChange={(e) => handleChange('type', e.target.value)}
                    >
                      <option value="">— Choisir —</option>
                      {types.map((t) => (
                        <option key={t.value} value={t.value}>
                          {t.label}
                        </option>
                      ))}
                    </Select>
                  </FormField>
                  <FormField className="form-group" label="Forme juridique">
                    <Select
                      value={form.legal_structure || ''}
                      onChange={(e) => handleChange('legal_structure', e.target.value)}
                    >
                      <option value="">— Choisir —</option>
                      {(lookups.legal_structures || []).map((s) => (
                        <option key={s.code} value={s.code}>
                          {s.name}
                        </option>
                      ))}
                    </Select>
                  </FormField>
                </div>
              )}

              {entityType === 'prestataires' && (
                <FormField className="form-group" label="Forme juridique">
                  <Select
                    value={form.legal_structure || ''}
                    onChange={(e) => handleChange('legal_structure', e.target.value)}
                  >
                    <option value="">— Choisir —</option>
                    {(lookups.legal_structures || []).map((s) => (
                      <option key={s.code} value={s.code}>
                        {s.name}
                      </option>
                    ))}
                  </Select>
                </FormField>
              )}

              <div className="form-row">
                <FormField className="form-group" label="SIRET">
                  <Input
                    maxLength={17}
                    value={form.siret || ''}
                    onChange={(e) => handleChange('siret', e.target.value)}
                  />
                </FormField>
                <FormField className="form-group" label="TVA Intra.">
                  <Input
                    maxLength={20}
                    value={form.tva_intra || ''}
                    onChange={(e) => handleChange('tva_intra', e.target.value)}
                  />
                </FormField>
              </div>

              <FormField className="form-group" label="Adresse">
                <Input
                  maxLength={500}
                  value={form.address || ''}
                  onChange={(e) => handleChange('address', e.target.value)}
                />
              </FormField>

              <div className="form-row">
                <FormField className="form-group" label="Code postal">
                  <Input
                    maxLength={10}
                    value={form.postal_code || ''}
                    onChange={(e) => handleChange('postal_code', e.target.value)}
                  />
                </FormField>
                <FormField className="form-group flex-2" label="Ville">
                  <Input
                    maxLength={100}
                    value={form.city || ''}
                    onChange={(e) => handleChange('city', e.target.value)}
                  />
                </FormField>
              </div>

              <FormField className="form-group" label="Lieu lié">
                <div className="form-row location-link-row">
                  <Select
                    className="location-link-select"
                    value={form.location_id || ''}
                    onChange={(e) =>
                      handleChange('location_id', e.target.value ? Number(e.target.value) : null)
                    }
                  >
                    <option value="">— Aucun lieu —</option>
                    {locationsList.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name}
                        {l.address ? ` — ${l.address}` : ''}
                      </option>
                    ))}
                  </Select>
                  {form.location_id && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => handleChange('location_id', null)}
                      title="Délier"
                    >
                      <X size={14} />
                    </Button>
                  )}
                </div>
              </FormField>

              <div className="form-row">
                <FormField className="form-group" label="Téléphone">
                  <Input
                    maxLength={20}
                    value={form.phone || ''}
                    onChange={(e) => handleChange('phone', e.target.value)}
                  />
                </FormField>
                <FormField className="form-group" label="Tél. 2">
                  <Input
                    maxLength={20}
                    value={form.phone2 || ''}
                    onChange={(e) => handleChange('phone2', e.target.value)}
                  />
                </FormField>
              </div>

              <div className="form-row">
                <FormField className="form-group" label="Email">
                  <Input
                    type="email"
                    maxLength={254}
                    value={form.email || ''}
                    onChange={(e) => handleChange('email', e.target.value)}
                  />
                </FormField>
                <FormField className="form-group" label="Site web">
                  <Input
                    maxLength={500}
                    value={form.website || ''}
                    onChange={(e) => handleChange('website', e.target.value)}
                  />
                </FormField>
              </div>

              {entityType === 'suppliers' && (
                <FormField className="form-group" label="Nom du contact">
                  <Input
                    maxLength={100}
                    value={form.contact_name || ''}
                    onChange={(e) => handleChange('contact_name', e.target.value)}
                  />
                </FormField>
              )}

              <FormField className="form-group" label="Secteur d'activité">
                <Select
                  value={form.activity_sector || ''}
                  onChange={(e) => handleChange('activity_sector', e.target.value)}
                >
                  <option value="">— Choisir —</option>
                  {(lookups.activity_sectors || []).map((s) => (
                    <option key={s.code} value={s.code}>
                      {s.name}
                    </option>
                  ))}
                </Select>
              </FormField>

              <FormField className="form-group" label="Types de prestation">
                <div className="service-types-grid">
                  {(lookups.service_types || []).map((st) => (
                    <label
                      key={st.code}
                      className={`service-type-chip ${(form.service_types || []).includes(st.code) ? 'selected' : ''}`}
                    >
                      <Checkbox
                        checked={(form.service_types || []).includes(st.code)}
                        onChange={() => toggleServiceType(st.code)}
                      />
                      {st.name}
                    </label>
                  ))}
                </div>
              </FormField>

              <FormField className="form-group" label="Notes">
                <Textarea
                  value={form.notes || ''}
                  onChange={(e) => handleChange('notes', e.target.value)}
                  rows={3}
                />
              </FormField>
            </>
          )}
        </form>
      </ModalLayout>
      {ConfirmDialogRenderer}
    </>
  );
}

// ═══════════════════════════════════════════════════════════════
// REFERENTIELS VIEW
// ═══════════════════════════════════════════════════════════════
const REF_COLS = { code: 120, name: 280, order: 80, active: 80, actions: 130 };

function ReferentielsView({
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
      <div className="ref-toolbar">
        <div className="ref-tabs">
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
        </div>
        {currentUser?.isAdmin && (
          <Button variant="primary" onClick={onAdd}>
            <Plus size={15} /> Ajouter
          </Button>
        )}
      </div>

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
function RefFormModal({ item, onSave, onClose }) {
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

export default React.memo(AnnuairePanel);
