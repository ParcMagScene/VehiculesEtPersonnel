// ═══════════════════════════════════════════════════════════════════
// MagtrisSettings.jsx — réglages du jeu Magtris (Paramètres d'eMag)
// ═══════════════════════════════════════════════════════════════════
// Trois réglages :
//   - les phrases du conducteur (il les dit pendant la partie) ;
//   - les réponses des techniciens (ils lui répondent parfois) ;
//   - la vitesse de descente et le temps en plus par véhicule.
// Les valeurs sont communes à tous les joueurs.

import './MagtrisSettings.css';

import { Plus, RefreshCw, RotateCcw, Save, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';

import { Button } from '@/design-system';

import { useConfirmDialog } from '../../hooks/useConfirmDialog';
import api from '../../utils/api';
import { clearAllSoloGames } from '../../utils/magtrisResume';
import { refreshBus } from '../../utils/refresh-bus';

const DEFAULT_PHRASES = [
  'Allez ! Hop !',
  'On se magne !',
  "Si ça va vite, c'est pas grave !",
  "J'ai faim…",
  "C'est pour aujourd'hui ou pour Noël ?",
  "C'est comme ça que je bossais la dernière fois qu'on m'a viré…",
  'Dépêchez-vous bande de feignasses !',
];

const DEFAULT_REPLIES = ['Ta gueule !', "Ouais c'est ça, ouais…", 'Oh, ça va !'];

const GRAVITY_CHOICES = [
  { value: 1100, label: 'Lente' },
  { value: 750, label: 'Normale' },
  { value: 500, label: 'Rapide' },
];

function MagtrisSettings() {
  const [phrases, setPhrases] = useState(DEFAULT_PHRASES);
  const [replies, setReplies] = useState(DEFAULT_REPLIES);
  const [gravityMs, setGravityMs] = useState(750);
  const [extraSeconds, setExtraSeconds] = useState(0);
  const [publicAccess, setPublicAccess] = useState(false);
  const [draft, setDraft] = useState('');
  const [replyDraft, setReplyDraft] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const { confirm, ConfirmDialogRenderer } = useConfirmDialog();

  const load = useCallback(async () => {
    setLoading(true);
    setMessage('');
    try {
      const data = await api.request('/magtris/settings');
      const settings = data?.settings;
      if (settings) {
        setPhrases(settings.phrases?.length ? settings.phrases : DEFAULT_PHRASES);
        setReplies(settings.replies?.length ? settings.replies : DEFAULT_REPLIES);
        setGravityMs(settings.options?.gravityMs ?? 750);
        setExtraSeconds(settings.options?.extraSeconds ?? 0);
        setPublicAccess(Boolean(settings.options?.publicAccess));
      }
      setError('');
    } catch {
      setError('Réglages indisponibles.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const addPhrase = () => {
    const value = draft.trim();
    if (!value) return;
    setPhrases((previous) => [...previous, value]);
    setDraft('');
    setMessage('');
  };

  const removePhrase = (index) => {
    setPhrases((previous) => previous.filter((_, position) => position !== index));
    setMessage('');
  };

  const addReply = () => {
    const value = replyDraft.trim();
    if (!value) return;
    setReplies((previous) => [...previous, value]);
    setReplyDraft('');
    setMessage('');
  };

  const removeReply = (index) => {
    setReplies((previous) => previous.filter((_, position) => position !== index));
    setMessage('');
  };

  const resetScores = () => {
    confirm({
      title: 'Remise à zéro des scores',
      message:
        'Effacer tous les scores, classements et duels de TetriMag (solo et duels) pour tous les joueurs ? Les véhicules débloqués et les parties locales seront aussi remis à zéro. Cette action est définitive.',
      variant: 'danger',
      destructive: true,
      confirmLabel: 'Remise à zéro',
      onConfirm: async () => {
        setResetting(true);
        setError('');
        setMessage('');
        try {
          const data = await api.request('/magtris/reset', { method: 'POST' });
          const deleted = Number(data?.deleted) || 0;
          const deletedMatches = Number(data?.deletedMatches) || 0;
          clearAllSoloGames();
          refreshBus.publish('magtris');
          const parts = [];
          if (deleted > 0) {
            parts.push(
              `${deleted} score${deleted > 1 ? 's' : ''} supprimé${deleted > 1 ? 's' : ''}`,
            );
          }
          if (deletedMatches > 0) {
            parts.push(
              `${deletedMatches} duel${deletedMatches > 1 ? 's' : ''} supprimé${deletedMatches > 1 ? 's' : ''}`,
            );
          }
          setMessage(
            parts.length
              ? `Scores, classements et duels remis à zéro (${parts.join(', ')}).`
              : 'Scores, classements et duels remis à zéro.',
          );
        } catch (err) {
          setError(err?.message || 'Remise à zéro impossible.');
        } finally {
          setResetting(false);
        }
      },
    });
  };

  const save = async () => {
    setSaving(true);
    setError('');
    setMessage('');
    try {
      const data = await api.request('/magtris/settings', {
        method: 'PUT',
        body: JSON.stringify({
          phrases,
          replies,
          options: { gravityMs, extraSeconds, publicAccess },
        }),
      });
      const settings = data?.settings;
      if (settings) {
        setPhrases(settings.phrases?.length ? settings.phrases : phrases);
        setReplies(settings.replies?.length ? settings.replies : replies);
        setGravityMs(settings.options?.gravityMs ?? gravityMs);
        setExtraSeconds(settings.options?.extraSeconds ?? extraSeconds);
        setPublicAccess(Boolean(settings.options?.publicAccess));
      }
      setMessage('Réglages enregistrés.');
    } catch (err) {
      setError(err?.message || 'Enregistrement impossible.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="magtris-settings">
      <p className="magtris-settings-intro">
        Le jeu se trouve dans l’onglet « TetriMag » du menu. Ces réglages valent pour tous les
        joueurs.
      </p>

      <section className="magtris-settings-block">
        <h4>Phrases du conducteur</h4>
        <p>Pendant la partie, le conducteur dit une de ces phrases au hasard.</p>
        {loading ? (
          <p className="magtris-settings-empty">Chargement…</p>
        ) : (
          <ul className="magtris-settings-phrases">
            {phrases.map((phrase, index) => (
              <li key={`${phrase}-${index}`}>
                <span>{phrase}</span>
                <Button
                  variant="ghost"
                  onClick={() => removePhrase(index)}
                  aria-label={`Supprimer : ${phrase}`}
                  title="Supprimer"
                >
                  <Trash2 size={14} />
                </Button>
              </li>
            ))}
          </ul>
        )}
        <div className="magtris-settings-add">
          <input
            className="magtris-settings-input"
            type="text"
            value={draft}
            maxLength={160}
            placeholder="Nouvelle phrase"
            aria-label="Nouvelle phrase"
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                addPhrase();
              }
            }}
          />
          <Button onClick={addPhrase} disabled={!draft.trim()}>
            <Plus size={14} /> Ajouter
          </Button>
        </div>
      </section>

      <section className="magtris-settings-block">
        <h4>Réponses des techniciens</h4>
        <p>
          De temps en temps, un technicien répond au conducteur. Une de ces réponses est choisie au
          hasard.
        </p>
        {loading ? (
          <p className="magtris-settings-empty">Chargement…</p>
        ) : (
          <ul className="magtris-settings-phrases">
            {replies.map((reply, index) => (
              <li key={`${reply}-${index}`}>
                <span>{reply}</span>
                <Button
                  variant="ghost"
                  onClick={() => removeReply(index)}
                  aria-label={`Supprimer : ${reply}`}
                  title="Supprimer"
                >
                  <Trash2 size={14} />
                </Button>
              </li>
            ))}
          </ul>
        )}
        <div className="magtris-settings-add">
          <input
            className="magtris-settings-input"
            type="text"
            value={replyDraft}
            maxLength={160}
            placeholder="Nouvelle réponse"
            aria-label="Nouvelle réponse"
            onChange={(event) => setReplyDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                addReply();
              }
            }}
          />
          <Button onClick={addReply} disabled={!replyDraft.trim()}>
            <Plus size={14} /> Ajouter
          </Button>
        </div>
      </section>

      <section className="magtris-settings-block">
        <h4>Accès au jeu</h4>
        <label className="magtris-settings-check">
          <input
            type="checkbox"
            checked={publicAccess}
            onChange={(event) => setPublicAccess(event.target.checked)}
          />
          <span>Accessible à tous les utilisateurs</span>
        </label>
        <p className="magtris-settings-hint">
          Décoché, le jeu n’apparaît que pour les administrateurs.
        </p>
      </section>

      <section className="magtris-settings-block">
        <h4>Réglages du jeu</h4>
        <label className="magtris-settings-field">
          <span>Vitesse de descente</span>
          <select value={gravityMs} onChange={(event) => setGravityMs(Number(event.target.value))}>
            {GRAVITY_CHOICES.map((choice) => (
              <option key={choice.value} value={choice.value}>
                {choice.label}
              </option>
            ))}
          </select>
        </label>
        <label className="magtris-settings-field">
          <span>Secondes en plus par véhicule</span>
          <input
            className="magtris-settings-input"
            type="number"
            min={-60}
            max={180}
            step={15}
            value={extraSeconds}
            onChange={(event) => setExtraSeconds(Number(event.target.value))}
          />
        </label>
        <p className="magtris-settings-hint">
          Un nombre négatif raccourcit le temps avant le départ : moins de secondes par ligne.
        </p>
      </section>

      <section className="magtris-settings-block">
        <h4>Scores et classements</h4>
        <p>
          Efface tous les scores et classements, en solo et en duel, pour tous les joueurs. Les
          duels en cours et l’historique des duels sont aussi supprimés. Les véhicules débloqués et
          les parties locales sont remis à zéro. Les réglages du jeu ne changent pas.
        </p>
        <div className="magtris-settings-actions">
          <Button variant="danger" onClick={resetScores} disabled={resetting || loading}>
            <RotateCcw size={15} /> {resetting ? 'Remise à zéro…' : 'Remise à zéro'}
          </Button>
        </div>
      </section>

      {error && <p className="magtris-settings-error">{error}</p>}
      {message && <p className="magtris-settings-ok">{message}</p>}

      <div className="magtris-settings-actions">
        <Button onClick={save} disabled={saving || loading}>
          <Save size={15} /> {saving ? 'Enregistrement…' : 'Enregistrer'}
        </Button>
        <Button variant="ghost" onClick={load} disabled={loading}>
          <RefreshCw size={15} /> Recharger
        </Button>
      </div>
      {ConfirmDialogRenderer}
    </div>
  );
}

export default MagtrisSettings;
