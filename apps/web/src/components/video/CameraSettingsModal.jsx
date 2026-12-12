// ═══════════════════════════════════════════════════════════════
// CameraSettingsModal.jsx — Modal de configuration d'une caméra
// ═══════════════════════════════════════════════════════════════

import { RefreshCw, Save, TestTube2, Trash2 } from 'lucide-react';
import { useState } from 'react';

import {
  Button,
  Checkbox,
  FormField,
  InlineAlert,
  Input,
  ModalLayout,
  Select,
  Textarea,
} from '@/design-system';

import { useConfirmDialog } from '../../hooks/useConfirmDialog';
import { useDirtyForm } from '../../hooks/useDirtyForm';
import CameraThumb from './CameraThumb';
import CameraZonesEditor from './CameraZonesEditor';

const BRANDS = ['generic', 'Hikvision', 'Dahua', 'Ezviz', 'Amcrest', 'Axis', 'ONVIF'];

const CameraSettingsModal = ({ camera, onSave, onDelete, onTest, onClose }) => {
  const [form, setForm] = useState({
    name: camera?.name || '',
    brand: camera?.brand || 'generic',
    model: camera?.model || '',
    ip: camera?.ip || '',
    rtspUrl: camera?.rtspUrl || '',
    rtspPort: camera?.rtspPort || 554,
    httpPort: camera?.httpPort || 80,
    channel: camera?.channel || 1,
    username: camera?.username || 'admin',
    password: '',
    ptzSupported: !!camera?.ptzSupported,
    location: camera?.location || '',
    affaireId: camera?.affaireId || '',
    zone: camera?.zone || '',
    enabled: camera?.enabled !== false,
    streamProfile: camera?.streamProfile || 'main',
    snapshotPath: camera?.snapshotPath || '',
    notes: camera?.notes || '',
  });
  const { confirm, ConfirmDialogRenderer } = useConfirmDialog();
  const { isDirty: formDirty, guardClose } = useDirtyForm(form, { confirmer: confirm });
  const safeClose = guardClose(onClose);
  const [zonesDirty, setZonesDirty] = useState(false);
  // Une zone tracée mais non enregistrée est perdue à la fermeture : on
  // demande confirmation, comme pour le reste du formulaire.
  const closeModal = () => {
    if (!zonesDirty) {
      safeClose();
      return;
    }
    // Les deux gardes tiennent dans un seul dialogue : deux confirmations de
    // suite se remplaceraient dans le hook de confirmation.
    confirm({
      title: 'Zones non enregistrées',
      message: formDirty
        ? 'Une zone vient d’être tracée mais n’est pas enregistrée, et la fiche contient aussi des modifications non enregistrées. Fermer sans enregistrer ?'
        : 'Une zone vient d’être tracée mais n’est pas enregistrée. Fermer sans enregistrer ?',
      confirmLabel: 'Fermer sans enregistrer',
      cancelLabel: 'Continuer l’édition',
      variant: 'danger',
      destructive: true,
      onConfirm: onClose,
    });
  };
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(null);
  const [previewKey, setPreviewKey] = useState(0);
  const hasStoredPassword = !!camera?.hasPassword;
  const hasCustomRtspUrl = !!camera?.hasCustomRtspUrl;

  const handleChange = (field, value) => {
    setForm((prev) => ({ ...prev, [field]: value }));
  };

  const doSave = async () => {
    setSaving(true);
    setSaveError(null);
    try {
      await onSave(form);
    } catch (error) {
      setSaveError(error?.message || "Impossible d'enregistrer la caméra.");
    } finally {
      setSaving(false);
    }
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!form.name.trim() || !form.ip.trim()) return;
    // L'enregistrement ferme la fiche : sans cette garde, une zone tracée
    // mais non enregistrée serait perdue sans avertissement.
    if (!zonesDirty) {
      doSave();
      return;
    }
    confirm({
      title: 'Zones non enregistrées',
      message:
        'Une zone vient d’être tracée mais n’est pas enregistrée. Enregistrer la caméra ferme la fiche et cette zone sera perdue. Enregistrez d’abord les zones de détection.',
      confirmLabel: 'Enregistrer la caméra sans les zones',
      cancelLabel: 'Continuer l’édition',
      variant: 'danger',
      destructive: true,
      onConfirm: doSave,
    });
  };

  const handleTest = async () => {
    if (!camera?.id) return;
    setTesting(true);
    setTestResult(null);
    // On teste les valeurs saisies : la caméra n'a pas besoin d'être
    // enregistrée pour essayer une nouvelle adresse.
    const values = {
      ip: form.ip.trim(),
      brand: form.brand,
      rtspUrl: form.rtspUrl.trim(),
      rtspPort: Number(form.rtspPort) || 554,
      httpPort: Number(form.httpPort) || 80,
      channel: Number(form.channel) || 1,
      username: form.username.trim(),
      snapshotPath: form.snapshotPath.trim(),
      streamProfile: form.streamProfile,
    };
    if (form.password) values.password = form.password;
    try {
      const result = await onTest(camera.id, values);
      setTestResult(result);
    } catch {
      setTestResult({ reachable: false, status: 'error' });
    } finally {
      setTesting(false);
    }
  };

  return (
    <>
      <ModalLayout
        open
        onClose={closeModal}
        title={camera?.id ? 'Modifier la caméra' : 'Ajouter une caméra'}
        size="lg"
        bodyClassName="camera-settings-form"
        footer={
          <>
            {camera?.id && onDelete && (
              <Button variant="danger" onClick={() => onDelete(camera.id)} type="button">
                <Trash2 size={16} /> Supprimer
              </Button>
            )}
            {camera?.id && onTest && (
              <Button variant="secondary" onClick={handleTest} disabled={testing} type="button">
                <TestTube2 size={16} /> {testing ? 'Test...' : 'Tester'}
              </Button>
            )}
            <div style={{ flex: 1 }} />
            <Button variant="ghost" onClick={closeModal} type="button">
              Annuler
            </Button>
            <Button
              variant="primary"
              onClick={handleSubmit}
              disabled={saving || !form.name || !form.ip}
            >
              <Save size={16} /> {saving ? 'Enregistrement...' : 'Enregistrer'}
            </Button>
          </>
        }
      >
        <form onSubmit={handleSubmit}>
          {saveError && <InlineAlert>{saveError}</InlineAlert>}
          {camera?.id && (
            <div className="camera-settings__preview">
              <CameraThumb camera={camera} width={240} height={135} refreshKey={previewKey} />
              <div className="camera-settings__preview-side">
                <strong>{camera.name}</strong>
                <span className="camera-settings__preview-hint">
                  Image du flux enregistré, mise à jour par la caméra.
                </span>
                <Button
                  variant="secondary"
                  size="sm"
                  type="button"
                  onClick={() => setPreviewKey((key) => key + 1)}
                  aria-label="Rafraîchir l’aperçu"
                >
                  <RefreshCw size={14} /> Rafraîchir l’aperçu
                </Button>
              </div>
            </div>
          )}
          {camera?.id && (
            <CameraZonesEditor key={camera.id} camera={camera} onDirtyChange={setZonesDirty} />
          )}
          <div className="form-row">
            <FormField className="form-group" label="Nom" required>
              <Input
                type="text"
                value={form.name}
                onChange={(e) => handleChange('name', e.target.value)}
                required
                placeholder="Ex: Entrée dépôt"
              />
            </FormField>
            <FormField className="form-group" label="Marque">
              <Select value={form.brand} onChange={(e) => handleChange('brand', e.target.value)}>
                {BRANDS.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </Select>
            </FormField>
          </div>

          <div className="form-row">
            <FormField className="form-group" label="Adresse IP" required>
              <Input
                type="text"
                value={form.ip}
                onChange={(e) => handleChange('ip', e.target.value)}
                required
                placeholder="192.168.1.100"
              />
            </FormField>
            <FormField className="form-group" label="Modèle">
              <Input
                type="text"
                value={form.model}
                onChange={(e) => handleChange('model', e.target.value)}
                placeholder="DS-2CD2143G2-I"
              />
            </FormField>
          </div>

          <div className="form-row">
            <FormField className="form-group" label="Port RTSP">
              <Input
                type="number"
                value={form.rtspPort}
                onChange={(e) => handleChange('rtspPort', parseInt(e.target.value, 10) || 554)}
              />
            </FormField>
            <FormField className="form-group" label="Port HTTP">
              <Input
                type="number"
                value={form.httpPort}
                onChange={(e) => handleChange('httpPort', parseInt(e.target.value, 10) || 80)}
              />
            </FormField>
            <FormField className="form-group" label="Channel">
              <Input
                type="number"
                min={1}
                max={64}
                value={form.channel}
                onChange={(e) => handleChange('channel', parseInt(e.target.value, 10) || 1)}
              />
            </FormField>
            <FormField className="form-group" label="Profil flux">
              <Select
                value={form.streamProfile}
                onChange={(e) => handleChange('streamProfile', e.target.value)}
              >
                <option value="main">Principal (HD)</option>
                <option value="sub">Secondaire (SD)</option>
              </Select>
            </FormField>
          </div>

          <div className="form-row">
            <FormField className="form-group" label="Identifiant">
              <Input
                type="text"
                value={form.username}
                onChange={(e) => handleChange('username', e.target.value)}
                autoComplete="off"
              />
            </FormField>
            <FormField
              className="form-group"
              label={`Mot de passe RTSP${hasStoredPassword ? ' (défini)' : ''}`}
              hint="Saisir un mot de passe pour le définir ou le remplacer. Laisser vide pour conserver l’actuel."
            >
              <Input
                type="password"
                value={form.password}
                onChange={(e) => handleChange('password', e.target.value)}
                autoComplete="new-password"
                placeholder={
                  hasStoredPassword ? '••••••• (laisser vide pour conserver)' : 'Mot de passe RTSP'
                }
              />
            </FormField>
          </div>

          <FormField
            className="form-group"
            label="URL RTSP personnalisée (optionnel)"
            hint={
              hasCustomRtspUrl
                ? 'Une URL personnalisée est déjà enregistrée. Elle n’est pas affichée pour protéger les identifiants : laisser vide pour la conserver.'
                : 'Laisser vide pour construire automatiquement l’URL selon la marque et le canal.'
            }
          >
            <Input
              type="text"
              value={form.rtspUrl}
              onChange={(e) => handleChange('rtspUrl', e.target.value)}
              placeholder={
                hasCustomRtspUrl
                  ? 'Laisser vide pour conserver l’URL actuelle'
                  : 'rtsp://... (laisser vide = auto selon marque)'
              }
            />
          </FormField>

          <FormField className="form-group" label="Chemin snapshot personnalisé (optionnel)">
            <Input
              type="text"
              value={form.snapshotPath}
              onChange={(e) => handleChange('snapshotPath', e.target.value)}
              placeholder="/ISAPI/Streaming/channels/101/picture"
            />
          </FormField>

          <div className="form-row">
            <FormField className="form-group" label="Emplacement">
              <Input
                type="text"
                value={form.location}
                onChange={(e) => handleChange('location', e.target.value)}
                placeholder="Entrée dépôt, Parking..."
              />
            </FormField>
            <FormField className="form-group" label="Zone">
              <Input
                type="text"
                value={form.zone}
                onChange={(e) => handleChange('zone', e.target.value)}
                placeholder="Zone A, Bâtiment B..."
              />
            </FormField>
          </div>

          <div className="form-row">
            <FormField className="form-group" label="Affaire ID (optionnel)">
              <Input
                type="text"
                value={form.affaireId}
                onChange={(e) => handleChange('affaireId', e.target.value)}
              />
            </FormField>
            <div className="form-group form-group--inline">
              <label>
                <Checkbox
                  checked={form.ptzSupported}
                  onChange={(e) => handleChange('ptzSupported', e.target.checked)}
                />
                PTZ supporté
              </label>
              <label>
                <Checkbox
                  checked={form.enabled}
                  onChange={(e) => handleChange('enabled', e.target.checked)}
                />
                Activée
              </label>
            </div>
          </div>

          <FormField className="form-group" label="Notes">
            <Textarea
              value={form.notes}
              onChange={(e) => handleChange('notes', e.target.value)}
              rows={2}
            />
          </FormField>

          {testResult && (
            <div
              className={`camera-test-result ${testResult.reachable ? 'camera-test-result--ok' : 'camera-test-result--fail'}`}
            >
              {testResult.reachable ? '✅ Caméra accessible' : '❌ Caméra injoignable'}
            </div>
          )}
        </form>
      </ModalLayout>
      {ConfirmDialogRenderer}
    </>
  );
};

export default CameraSettingsModal;
