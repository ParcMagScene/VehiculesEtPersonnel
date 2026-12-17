import './MultiAssignModal.css';

import { Check, Search, User, UserPlus, Users, X } from 'lucide-react';
import { useMemo, useState } from 'react';

import {
  Avatar,
  Button,
  Input,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  Tab,
  TabList,
  TabPanel,
  Tabs,
} from '@/design-system';

import { PERSON_TYPES } from '../personnel/personnelConstants';
import { isPermanentPersonType } from './planningConstants';

function getFirstName(person = {}) {
  return person.firstName || person.first_name || person.prenom || '';
}

function getLastName(person = {}) {
  return person.lastName || person.last_name || person.nom || '';
}

function getFullName(person = {}) {
  return `${getFirstName(person)} ${getLastName(person)}`.trim() || 'Personnel sans nom';
}

function getTypeLabel(type) {
  const normalized = String(type || '')
    .trim()
    .toLowerCase();
  if (!normalized) return '';
  return PERSON_TYPES.find((item) => item.value === normalized)?.label || String(type);
}

function filterPersons(persons, query) {
  if (!query) return persons;
  return persons.filter((person) => {
    const haystack = `${getFullName(person)} ${getTypeLabel(person.type)}`.toLowerCase();
    return haystack.includes(query);
  });
}

export default function MultiAssignModal({
  entityType,
  entityId,
  assignments = [],
  persons = [],
  onToggleAssignment,
  onClose,
}) {
  const [activeTab, setActiveTab] = useState('permanent');
  const [search, setSearch] = useState('');
  const [pendingId, setPendingId] = useState(null);

  const personsList = useMemo(() => (Array.isArray(persons) ? persons : []), [persons]);
  const permanents = useMemo(
    () => personsList.filter((person) => isPermanentPersonType(person.type)),
    [personsList],
  );
  const nonPermanents = useMemo(
    () => personsList.filter((person) => !isPermanentPersonType(person.type)),
    [personsList],
  );
  const query = search.trim().toLowerCase();
  const visiblePermanents = useMemo(() => filterPersons(permanents, query), [permanents, query]);
  const visibleNonPermanents = useMemo(
    () => filterPersons(nonPermanents, query),
    [nonPermanents, query],
  );

  const assignmentList = useMemo(
    () => (Array.isArray(assignments) ? assignments : []),
    [assignments],
  );
  const assignedIds = useMemo(
    () => new Set(assignmentList.map((assignment) => String(assignment.personId))),
    [assignmentList],
  );
  const assignedPersons = useMemo(() => {
    const byId = new Map(personsList.map((person) => [String(person.id), person]));
    return assignmentList.map((assignment) => {
      const person = byId.get(String(assignment.personId));
      const type = person?.type || assignment.type || '';
      return {
        id: assignment.personId,
        name:
          (person ? getFullName(person) : getFullName(assignment)) ||
          `Personnel ${assignment.personId}`,
        typeLabel: getTypeLabel(type),
      };
    });
  }, [assignmentList, personsList]);

  const handleToggle = async (personId) => {
    if (pendingId !== null || !onToggleAssignment) return;
    setPendingId(String(personId));
    try {
      await onToggleAssignment(entityType, entityId, personId);
    } finally {
      setPendingId(null);
    }
  };

  const renderPerson = (person) => {
    const fullName = getFullName(person);
    const typeLabel = getTypeLabel(person.type);
    const isAssigned = assignedIds.has(String(person.id));
    return (
      <Button
        key={person.id}
        variant="ghost"
        type="button"
        className={`mam-person${isAssigned ? ' is-assigned' : ''}`}
        aria-pressed={isAssigned}
        disabled={pendingId !== null}
        onClick={() => handleToggle(person.id)}
      >
        <Avatar name={fullName} size="sm" />
        <span className="mam-person-info">
          <span className="mam-person-name">{fullName}</span>
          {typeLabel && <span className="mam-person-type">{typeLabel}</span>}
        </span>
        <span className={`mam-person-check${isAssigned ? ' is-on' : ''}`} aria-hidden="true">
          {isAssigned ? <Check size={13} /> : null}
        </span>
      </Button>
    );
  };

  const renderList = (list, tabLabel) => {
    if (list.length === 0) {
      return (
        <div className="mam-empty">
          {query
            ? 'Aucun personnel ne correspond à la recherche.'
            : `Aucun ${tabLabel} disponible.`}
        </div>
      );
    }
    return <div className="mam-person-list">{list.map(renderPerson)}</div>;
  };

  return (
    <Modal open onClose={onClose} size="lg">
      <ModalHeader icon={<UserPlus size={18} />} onClose={onClose}>
        Affectation multi-personnel
      </ModalHeader>
      <ModalBody className="mam-body">
        <p className="mam-intro">
          Sélectionnez les personnels à affecter. Les changements sont enregistrés immédiatement.
        </p>
        <div className="mam-search-wrap">
          <Search size={15} className="mam-search-icon" aria-hidden="true" />
          <Input
            type="text"
            size="sm"
            className="mam-search-input"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Rechercher un personnel…"
            aria-label="Rechercher un personnel"
            autoFocus
          />
        </div>
        <Tabs value={activeTab} onChange={setActiveTab} className="mam-tabs">
          <TabList>
            <Tab value="permanent" icon={<Users size={14} />} badge={permanents.length}>
              Permanents
            </Tab>
            <Tab value="non_permanent" icon={<User size={14} />} badge={nonPermanents.length}>
              Non-permanents
            </Tab>
          </TabList>
          <div className="mam-content">
            <TabPanel value="permanent" className="mam-list-pane">
              <div className="mam-pane-head">
                <span>Permanents</span>
                <span className="mam-pane-count">
                  {visiblePermanents.length} / {permanents.length}
                </span>
              </div>
              {renderList(visiblePermanents, 'permanent')}
            </TabPanel>
            <TabPanel value="non_permanent" className="mam-list-pane">
              <div className="mam-pane-head">
                <span>Non-permanents</span>
                <span className="mam-pane-count">
                  {visibleNonPermanents.length} / {nonPermanents.length}
                </span>
              </div>
              {renderList(visibleNonPermanents, 'non-permanent')}
            </TabPanel>
            <aside className="mam-selected-pane" aria-label="Personnels affectés">
              <div className="mam-pane-head">
                <span>Affectés</span>
                <span className="mam-pane-count">{assignedPersons.length}</span>
              </div>
              {assignedPersons.length === 0 ? (
                <div className="mam-empty">Aucun personnel affecté.</div>
              ) : (
                <ul className="mam-selected-list">
                  {assignedPersons.map((entry) => (
                    <li key={String(entry.id)} className="mam-selected-item">
                      <Avatar name={entry.name} size="xs" />
                      <span className="mam-selected-info">
                        <span className="mam-selected-name">{entry.name}</span>
                        {entry.typeLabel && (
                          <span className="mam-person-type">{entry.typeLabel}</span>
                        )}
                      </span>
                      <Button
                        variant="ghost"
                        size="sm"
                        iconOnly
                        type="button"
                        className="mam-selected-remove"
                        disabled={pendingId !== null}
                        onClick={() => handleToggle(entry.id)}
                        aria-label={`Retirer ${entry.name}`}
                      >
                        <X size={13} />
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </aside>
          </div>
        </Tabs>
      </ModalBody>
      <ModalFooter align="between">
        <span className="mam-footer-count">{assignedPersons.length} personnel(s) affecté(s)</span>
        <Button variant="primary" type="button" onClick={onClose} disabled={pendingId !== null}>
          Valider
        </Button>
      </ModalFooter>
    </Modal>
  );
}
