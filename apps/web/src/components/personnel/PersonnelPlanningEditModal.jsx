import { Check, Save, User } from 'lucide-react';
import { useEffect, useState } from 'react';

import { Button, FormField, Input, ModalLayout, Select, Textarea } from '@/design-system';

import { STATUS } from '../../constants';
import api from '../../utils/api';
import { refreshBus } from '../../utils/refresh-bus';
import PhoneInput from '../PhoneInput';
import {
  CONTRACT_TYPES,
  getCategoryColor,
  PERSON_TYPES,
  POSITION_CATEGORIES,
  SKILL_LEVELS,
} from './personnelConstants';

const createFormFromPerson = (person) => {
  if (!person) {
    return {
      firstName: '',
      lastName: '',
      email: '',
      phone: '',
      type: 'permanent',
      contractType: '',
      userId: null,
      status: STATUS.ACTIVE,
      notes: '',
      skills: [],
      defaultPositions: [],
      showInPlanning: true,
    };
  }

  return {
    firstName: person.firstName || person.first_name || '',
    lastName: person.lastName || person.last_name || '',
    email: person.email || '',
    phone: person.phone || '',
    type: person.type || 'permanent',
    contractType: person.contractType || person.contract_type || '',
    userId: person.userId || person.user_id || null,
    status: person.status || 'active',
    notes: person.notes || '',
    showInPlanning: person.show_in_planning !== 0 && person.showInPlanning !== false,
    skills: (person.skills || []).map((s) => ({
      skillId: s.skillId || s.skill_id,
      level: s.level || 'intermédiaire',
    })),
    defaultPositions: (() => {
      try {
        const raw = person.defaultPositions || person.default_positions;
        return raw ? (typeof raw === 'string' ? JSON.parse(raw) : raw) : [];
      } catch {
        return [];
      }
    })(),
  };
};

export const PersonnelPlanningEditModal = ({
  open,
  onClose,
  person,
  skills,
  positions,
  onSuccess,
  onError,
}) => {
  const [editForm, setEditForm] = useState(() => createFormFromPerson(person));

  // Quand le person prop change, mise à jour du formulaire
  useEffect(() => {
    setEditForm(createFormFromPerson(person));
    // Dépend volontairement de l'id : se réinitialiser sur l'objet écraserait la saisie.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [person?.id, open]);

  const [submitting, setSubmitting] = useState(false);

  const resetForm = () => {
    setEditForm(createFormFromPerson(person));
    onClose();
  };

  const handleEditSubmit = async (e) => {
    e.preventDefault();
    try {
      setSubmitting(true);
      const payload = {
        first_name: editForm.firstName,
        last_name: editForm.lastName,
        email: editForm.email || null,
        phone: editForm.phone || null,
        type: editForm.type,
        contract_type:
          editForm.type === 'contractuel' ? editForm.contractType || 'intermittent' : null,
        user_id: editForm.userId ? Number(editForm.userId) : null,
        status: editForm.status,
        notes: editForm.notes || null,
        default_positions: JSON.stringify(editForm.defaultPositions || []),
        show_in_planning: editForm.showInPlanning ? 1 : 0,
        skills: editForm.skills.map((s) => ({
          skill_id: s.skillId,
          level: s.level,
        })),
      };

      if (person) {
        await api.updatePerson(person.id, payload);
      } else {
        await api.createPerson(payload);
      }

      refreshBus.publish('persons');
      onSuccess?.();
      resetForm();
    } catch (err) {
      onError?.(err);
    } finally {
      setSubmitting(false);
    }
  };

  const toggleEditSkill = (skillId) => {
    setEditForm((prev) => {
      const existing = prev.skills.find((s) => s.skillId === skillId);
      if (existing) {
        return { ...prev, skills: prev.skills.filter((s) => s.skillId !== skillId) };
      }
      return { ...prev, skills: [...prev.skills, { skillId, level: 'intermédiaire' }] };
    });
  };

  const updateEditSkillLevel = (skillId, level) => {
    setEditForm((prev) => ({
      ...prev,
      skills: prev.skills.map((s) => (s.skillId === skillId ? { ...s, level } : s)),
    }));
  };

  return (
    <>
      {open && (
        <ModalLayout
          open
          onClose={resetForm}
          title={
            <>
              <User size={20} /> {person ? 'Modifier la fiche' : 'Nouvelle personne'}
            </>
          }
          size="lg"
          className="personnel-edit-modal"
          footer={
            <>
              <div />
              <div className="right-actions">
                <Button variant="ghost" onClick={resetForm} disabled={submitting}>
                  Annuler
                </Button>
                <Button
                  variant="primary"
                  type="submit"
                  form="personnel-edit-form"
                  disabled={submitting}
                >
                  <Save size={18} /> {submitting ? 'Enregistrement...' : 'Enregistrer'}
                </Button>
              </div>
            </>
          }
        >
          <form
            id="personnel-edit-form"
            className="personnel-edit-form-body"
            onSubmit={handleEditSubmit}
          >
            <div className="form-row">
              <FormField className="form-group" label="Prénom" required>
                <Input
                  size="sm"
                  required
                  maxLength={100}
                  value={editForm.firstName}
                  onChange={(e) => setEditForm({ ...editForm, firstName: e.target.value })}
                  disabled={submitting}
                />
              </FormField>
              <FormField className="form-group" label="Nom" required>
                <Input
                  size="sm"
                  required
                  maxLength={100}
                  value={editForm.lastName}
                  onChange={(e) => setEditForm({ ...editForm, lastName: e.target.value })}
                  disabled={submitting}
                />
              </FormField>
            </div>
            <div className="form-row">
              <FormField className="form-group" label="Email">
                <Input
                  size="sm"
                  type="email"
                  maxLength={254}
                  value={editForm.email}
                  onChange={(e) => setEditForm({ ...editForm, email: e.target.value })}
                  disabled={submitting}
                />
              </FormField>
              <FormField className="form-group" label="Téléphone">
                <PhoneInput
                  value={editForm.phone}
                  onChange={(val) => setEditForm({ ...editForm, phone: val })}
                  disabled={submitting}
                />
              </FormField>
            </div>
            <div className="form-row">
              <FormField className="form-group" label="Catégorie">
                <Select
                  size="sm"
                  value={editForm.type}
                  onChange={(e) =>
                    setEditForm({
                      ...editForm,
                      type: e.target.value,
                      contractType: e.target.value === 'permanent' ? '' : editForm.contractType,
                    })
                  }
                  disabled={submitting}
                >
                  {PERSON_TYPES.map((t) => (
                    <option key={t.value} value={t.value}>
                      {t.label}
                    </option>
                  ))}
                </Select>
              </FormField>
              {editForm.type === 'contractuel' ? (
                <FormField className="form-group" label="Type de contrat">
                  <Select
                    size="sm"
                    value={editForm.contractType}
                    onChange={(e) => setEditForm({ ...editForm, contractType: e.target.value })}
                    disabled={submitting}
                  >
                    <option value="">-- Choisir --</option>
                    {CONTRACT_TYPES.map((t) => (
                      <option key={t.value} value={t.value}>
                        {t.label}
                      </option>
                    ))}
                  </Select>
                </FormField>
              ) : (
                <FormField className="form-group" label="Statut">
                  <Select
                    size="sm"
                    value={editForm.status}
                    onChange={(e) => setEditForm({ ...editForm, status: e.target.value })}
                    disabled={submitting}
                  >
                    <option value="active">Actif</option>
                    <option value="inactive">Inactif</option>
                  </Select>
                </FormField>
              )}
            </div>
            {editForm.type === 'contractuel' && (
              <FormField className="form-group" label="Statut">
                <Select
                  size="sm"
                  value={editForm.status}
                  onChange={(e) => setEditForm({ ...editForm, status: e.target.value })}
                  disabled={submitting}
                >
                  <option value="active">Actif</option>
                  <option value="inactive">Inactif</option>
                </Select>
              </FormField>
            )}
            <FormField className="form-group" label="Notes">
              <Textarea
                size="sm"
                rows={2}
                value={editForm.notes}
                onChange={(e) => setEditForm({ ...editForm, notes: e.target.value })}
                disabled={submitting}
              />
            </FormField>
            {['permanent', 'apprenti', 'stagiaire'].includes(editForm.type) && (
              <FormField className="form-group" label="Affichage dans planning">
                <label
                  className="u-dyn-gap"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    '--u-gap': '8px',
                    cursor: 'pointer',
                  }}
                >
                  <Input
                    type="checkbox"
                    checked={!!editForm.showInPlanning}
                    onChange={(e) => setEditForm({ ...editForm, showInPlanning: e.target.checked })}
                    disabled={submitting}
                  />
                  Visible dans la liste du planning
                </label>
              </FormField>
            )}
            <FormField className="form-group" label="Compétences">
              <div className="skills-selector">
                {skills.map((skill) => {
                  const selected = editForm.skills.find((s) => s.skillId === skill.id);
                  return (
                    <div
                      key={skill.id}
                      className={`skill-chip-select ${selected ? 'selected' : ''}`}
                    >
                      <Button
                        variant="ghost"
                        type="button"
                        className="skill-toggle"
                        onClick={() => toggleEditSkill(skill.id)}
                        style={{ '--chip-color': getCategoryColor(skill.category) }}
                        disabled={submitting}
                      >
                        {selected && <Check size={12} />} {skill.name}
                      </Button>
                      {selected && (
                        <Select
                          size="sm"
                          className="skill-level-select"
                          value={selected.level}
                          onChange={(e) => updateEditSkillLevel(skill.id, e.target.value)}
                          disabled={submitting}
                        >
                          {SKILL_LEVELS.map((l) => (
                            <option key={l.value} value={l.value}>
                              {l.label}
                            </option>
                          ))}
                        </Select>
                      )}
                    </div>
                  );
                })}
              </div>
            </FormField>
            <FormField className="form-group" label="Postes habituels">
              <div className="skills-selector">
                {positions.map((pos) => {
                  const selected = editForm.defaultPositions.includes(pos.name);
                  const catColor =
                    POSITION_CATEGORIES.find((c) => c.value === pos.category)?.color ||
                    'var(--theme-text-gray)';
                  return (
                    <div key={pos.id} className={`skill-chip-select ${selected ? 'selected' : ''}`}>
                      <Button
                        variant="ghost"
                        type="button"
                        className="skill-toggle"
                        onClick={() =>
                          setEditForm((prev) => ({
                            ...prev,
                            defaultPositions: selected
                              ? prev.defaultPositions.filter((n) => n !== pos.name)
                              : [...prev.defaultPositions, pos.name],
                          }))
                        }
                        style={{ '--chip-color': catColor }}
                        disabled={submitting}
                      >
                        {selected && <Check size={12} />} {pos.name}
                      </Button>
                    </div>
                  );
                })}
              </div>
            </FormField>
          </form>
        </ModalLayout>
      )}
    </>
  );
};

export default PersonnelPlanningEditModal;
