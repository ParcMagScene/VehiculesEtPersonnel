import { z } from 'zod';

const optStr = (max = 255) => z.string().max(max).trim().optional().or(z.literal('')).or(z.null());
// Ne pas trimmer un mot de passe : certains équipements acceptent des espaces
// significatifs en début/fin. Une chaîne vide reste valide et signifie
// « conserver le mot de passe existant » côté route PUT.
const optPassword = () => z.string().max(255).optional().nullable();
const optInt = z.coerce.number().int().optional().nullable();
// Interrupteur de surveillance : booleen, 0/1, absent ou null.
const optFlag = z
  .union([z.boolean(), z.literal(0), z.literal(1)])
  .optional()
  .nullable();

// ── Camera Create ──
export const cameraCreateSchema = z
  .object({
    name: z.string().min(1, 'name requis').max(255).trim(),
    brand: optStr(100),
    model: optStr(100),
    ip: z.string().min(1, 'ip requis').max(255),
    rtsp_url: optStr(1000),
    rtsp_port: z.coerce.number().int().min(1).max(65535).optional().default(554),
    http_port: z.coerce.number().int().min(1).max(65535).optional().default(80),
    username: optStr(100),
    password: optPassword(),
    ptz_supported: z.union([z.boolean(), z.literal(0), z.literal(1)]).optional(),
    location: optStr(255),
    affaire_id: optStr(255),
    zone: optStr(100),
    enabled: z.union([z.boolean(), z.literal(0), z.literal(1)]).optional(),
    stream_profile: optStr(50),
    snapshot_path: optStr(1000),
    notes: optStr(5000),
    channel: z.coerce.number().int().min(1).optional().default(1),
    plan_floor: optStr(10),
    plan_x: z.coerce.number().min(0).max(10000).optional().nullable(),
    plan_y: z.coerce.number().min(0).max(10000).optional().nullable(),
    plan_angle: z.coerce.number().int().min(0).max(359).optional().nullable(),
    record_enabled: optFlag,
    person_detect_enabled: optFlag,
    plate_detect_enabled: optFlag,
    alert_notify_enabled: optFlag,
    recordEnabled: optFlag,
    personDetectEnabled: optFlag,
    plateDetectEnabled: optFlag,
    alertNotifyEnabled: optFlag,
  })
  .passthrough();

// ── Camera Update ──
export const cameraUpdateSchema = z
  .object({
    name: optStr(255),
    brand: optStr(100),
    model: optStr(100),
    ip: optStr(255),
    rtsp_url: optStr(1000),
    rtsp_port: z.coerce.number().int().min(1).max(65535).optional().nullable(),
    http_port: z.coerce.number().int().min(1).max(65535).optional().nullable(),
    username: optStr(100),
    password: optPassword(),
    ptz_supported: z.union([z.boolean(), z.literal(0), z.literal(1)]).optional(),
    location: optStr(255),
    affaire_id: optStr(255),
    zone: optStr(100),
    enabled: z.union([z.boolean(), z.literal(0), z.literal(1)]).optional(),
    stream_profile: optStr(50),
    snapshot_path: optStr(1000),
    notes: optStr(5000),
    sort_order: optInt,
    channel: z.coerce.number().int().min(1).optional().nullable(),
    plan_floor: optStr(10),
    plan_x: z.coerce.number().min(0).max(10000).optional().nullable(),
    plan_y: z.coerce.number().min(0).max(10000).optional().nullable(),
    plan_angle: z.coerce.number().int().min(0).max(359).optional().nullable(),
    record_enabled: optFlag,
    person_detect_enabled: optFlag,
    plate_detect_enabled: optFlag,
    alert_notify_enabled: optFlag,
    recordEnabled: optFlag,
    personDetectEnabled: optFlag,
    plateDetectEnabled: optFlag,
    alertNotifyEnabled: optFlag,
  })
  .passthrough();

// ── Mot de passe commun aux caméras ──
// Le compte du NVR est le même pour toutes les caméras : une seule saisie
// suffit. Vide n'est pas accepté, sinon le NVR refuse les accès HTTP.
export const cameraPasswordSchema = z.object({
  password: z.string().min(1, 'password requis').max(255),
});

// ── Test caméra (valeurs du formulaire, sans enregistrement) ──
// Toutes les clés sont optionnelles : sans valeur, le backend teste la fiche
// enregistrée. Avec des valeurs, il teste celles du formulaire.
export const cameraTestSchema = z.object({
  ip: z.string().trim().min(1).max(64).optional(),
  brand: z.string().trim().max(64).optional(),
  model: z.string().trim().max(128).optional(),
  rtsp_url: z.string().trim().max(512).optional(),
  rtsp_port: z.coerce.number().int().min(1).max(65535).optional(),
  http_port: z.coerce.number().int().min(1).max(65535).optional(),
  channel: z.coerce.number().int().min(1).max(64).optional(),
  username: z.string().trim().max(128).optional(),
  password: z.string().max(256).optional(),
  snapshot_path: z.string().trim().max(255).optional(),
  stream_profile: z.enum(['main', 'sub']).optional(),
});

// ── WHEP (WebRTC SDP exchange) ──
export const whepSchema = z.object({
  sdp: z.string().min(1, 'SDP offer requis'),
});

// ── PTZ Command ──
export const ptzSchema = z.object({
  command: z.enum(['left', 'right', 'up', 'down', 'zoomin', 'zoomout', 'stop']),
  speed: z.coerce.number().min(0).max(10).optional(),
});

// ── Playback ──
export const playbackSchema = z.object({
  sdp: z.string().min(1, 'SDP offer requis'),
  startTime: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/, 'Format date invalide (YYYY-MM-DD HH:MM:SS)'),
  endTime: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/, 'Format date invalide (YYYY-MM-DD HH:MM:SS)'),
});

// ── Preset Create ──
export const presetCreateSchema = z.object({
  name: z.string().min(1, 'Nom requis').max(255).trim(),
  camera_ids: z.array(z.coerce.number().int().positive()).min(2).max(8),
  size: z.coerce.number().int().min(2).max(8).optional(),
});

// ── Preset Update ──
export const presetUpdateSchema = z.object({
  name: z.string().max(255).trim().optional(),
  camera_ids: z.array(z.coerce.number().int().positive()).min(2).max(8).optional(),
  size: z.coerce.number().int().min(2).max(8).optional(),
});

// ── Zones de détection ──
const zoneSchema = z
  .object({
    name: z.string().max(100).trim().optional(),
    x: z.coerce.number().min(0).max(1),
    y: z.coerce.number().min(0).max(1),
    w: z.coerce.number().gt(0).max(1),
    h: z.coerce.number().gt(0).max(1),
    enabled: z.union([z.boolean(), z.literal(0), z.literal(1)]).optional(),
  })
  .refine((zone) => zone.x + zone.w <= 1 && zone.y + zone.h <= 1, {
    message: 'Zone hors cadre',
  });

export const zonesUpdateSchema = z.object({
  zones: z.array(zoneSchema).max(8),
});

// ── Plaque lue (étape 4 : lecture des plaques) ──
// Le modèle n'est pas encore installé : une lecture arrive par cette route.
export const plateCreateSchema = z.object({
  camera_id: z.coerce.number().int().positive(),
  plate: z.string().min(2, 'plaque requise').max(20),
  score: z.coerce.number().min(0).max(1).optional().nullable(),
  image: optStr(255),
  vehicle_id: optInt,
  detected_at: optStr(40),
  source: z.enum(['live', 'clip', 'manual']).optional(),
});
