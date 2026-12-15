import './AnnuaireGlobalSearchModal.css';

import { Link2, Search } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';

import { Button, EmptyState, Modal, ModalBody, ModalHeader, Spinner } from '@/design-system';

import api from '../../utils/api';
import { buildSearchView } from './globalSearchResults';

const MIN_QUERY_LENGTH = 2;

/**
 * AnnuaireGlobalSearchModal — recherche globale sur tous les onglets de
 * l'Annuaire (sauf Référentiels), résultats triés par type et liens entre
 * résultats (contact ↔ entité, entité ↔ lieu, entité ↔ entité).
 */
export default function AnnuaireGlobalSearchModal({ open, onClose }) {
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [payload, setPayload] = useState(null);
  const requestIdRef = useRef(0);

  useEffect(() => {
    if (!open) {
      setQuery('');
      setPayload(null);
      setError(null);
      setLoading(false);
    }
  }, [open]);

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < MIN_QUERY_LENGTH) {
      setPayload(null);
      setError(null);
      setLoading(false);
      return undefined;
    }

    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;
    setLoading(true);
    setError(null);

    const timer = setTimeout(async () => {
      try {
        const result = await api.globalSearchAnnuaire(trimmed);
        if (requestIdRef.current !== requestId) return;
        setPayload(result);
      } catch (err) {
        if (requestIdRef.current !== requestId) return;
        setError(err?.message || 'Recherche impossible');
        setPayload(null);
      } finally {
        if (requestIdRef.current === requestId) setLoading(false);
      }
    }, 250);

    return () => clearTimeout(timer);
  }, [query]);

  const view = useMemo(() => (payload ? buildSearchView(payload) : null), [payload]);

  const scrollToResult = (key) => {
    const anchor = document.getElementById(`annuaire-gs-${key.replace(':', '-')}`);
    anchor?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    anchor?.classList.add('is-flashing');
    setTimeout(() => anchor?.classList.remove('is-flashing'), 1200);
  };

  return (
    <Modal open={open} onClose={onClose} size="xl" className="annuaire-gs-modal">
      <ModalHeader icon={<Search size={20} />} onClose={onClose}>
        Recherche globale — Annuaire
      </ModalHeader>

      <ModalBody className="annuaire-gs-body">
        <div className="annuaire-gs-search">
          <Search size={16} className="annuaire-gs-search-icon" />
          <input
            type="search"
            className="annuaire-gs-input"
            placeholder="Client, contact, fournisseur, prestataire, lieu…"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            aria-label="Rechercher dans tout l'Annuaire"
          />
        </div>

        {query.trim().length < MIN_QUERY_LENGTH ? (
          <p className="annuaire-gs-hint">
            Tapez au moins {MIN_QUERY_LENGTH} caractères. La recherche couvre Clients, Fournisseurs,
            Prestataires, Contacts et Lieux — les Référentiels en sont exclus.
          </p>
        ) : null}

        {loading ? (
          <div className="annuaire-gs-loading">
            <Spinner size="sm" /> Recherche…
          </div>
        ) : null}

        {error && !loading ? <p className="annuaire-gs-error">{error}</p> : null}

        {view && !loading && view.total === 0 ? (
          <EmptyState
            icon={<Search size={40} strokeWidth={1} />}
            title="Aucun résultat"
            description={`Aucun élément de l'Annuaire ne correspond à « ${query.trim()} ».`}
          />
        ) : null}

        {view && view.total > 0 && !loading ? (
          <>
            <div className="annuaire-gs-summary">
              <span>
                <strong>{view.total}</strong> résultat{view.total > 1 ? 's' : ''}
              </span>
              <span className="annuaire-gs-summary-links">
                <Link2 size={13} /> <strong>{view.links.length}</strong> lien
                {view.links.length > 1 ? 's' : ''} entre résultats
              </span>
              {view.truncated ? (
                <span className="annuaire-gs-summary-truncated">
                  Affichage limité par type — précisez la recherche
                </span>
              ) : null}
            </div>

            {view.groups.map((group) => (
              <section key={group.type} className="annuaire-gs-group">
                <header className="annuaire-gs-group-header">
                  <span
                    className={['annuaire-gs-dot', group.color ? 'u-dyn-background' : '']
                      .filter(Boolean)
                      .join(' ')}
                    style={{ '--u-background': group.color }}
                  />
                  <h3>{group.label}</h3>
                  <span className="annuaire-gs-count">{group.items.length}</span>
                </header>

                <ul className="annuaire-gs-list">
                  {group.items.map((item) => {
                    const related = view.linksByKey.get(item.key) || [];
                    return (
                      <li key={item.key} id={item.anchorId} className="annuaire-gs-item">
                        <div className="annuaire-gs-item-main">
                          <span className="annuaire-gs-item-title">{item.title}</span>
                          {item.details.length > 0 ? (
                            <span className="annuaire-gs-item-details">
                              {item.details.join(' · ')}
                            </span>
                          ) : null}
                        </div>

                        {related.length > 0 ? (
                          <div className="annuaire-gs-item-links">
                            <Link2 size={12} />
                            {related.map((link) => (
                              <Button
                                key={`${item.key}-${link.key}-${link.relation}`}
                                variant="ghost"
                                size="sm"
                                className="annuaire-gs-link"
                                onClick={() => scrollToResult(link.key)}
                                title={`Voir ${link.name}`}
                              >
                                {link.name} <em>({link.relation})</em>
                              </Button>
                            ))}
                          </div>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
          </>
        ) : null}
      </ModalBody>
    </Modal>
  );
}
