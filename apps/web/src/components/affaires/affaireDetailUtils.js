import { format } from 'date-fns';
import { fr } from 'date-fns/locale';

export function triggerOnEnterSpace(event, callback) {
  if (event.key !== 'Enter' && event.key !== ' ') return;
  event.preventDefault();
  callback();
}

export function detectPeriodFromTimes(time, endTime) {
  const toMin = (value) => {
    if (!value || typeof value !== 'string' || !value.includes(':')) return null;
    const [hours, minutes] = value.split(':').map(Number);
    if (Number.isNaN(hours) || Number.isNaN(minutes)) return null;
    return hours * 60 + minutes;
  };
  const startMin = toMin(time);
  const endMin = toMin(endTime);
  if (startMin == null && endMin == null) return null;
  const NOON = 12 * 60;
  // 12:00 starts PM; an end at or before noon remains AM.
  const startIsAM = startMin != null ? startMin < NOON : null;
  const endIsAM = endMin != null ? endMin <= NOON : null;
  if (startIsAM != null && endIsAM == null) return startIsAM ? 'AM' : 'PM';
  if (startIsAM == null && endIsAM != null) return endIsAM ? 'AM' : 'PM';
  if (startIsAM && endIsAM) return 'AM';
  if (!startIsAM && !endIsAM) return 'PM';
  if (startIsAM && !endIsAM) return 'JOURNEE';
  // An inconsistent PM-to-AM range retains PM.
  return 'PM';
}

export function fmtDate(dateStr) {
  if (!dateStr) return '—';
  try {
    return format(new Date(dateStr + (dateStr.includes('T') ? '' : 'T00:00:00')), 'dd MMM yyyy', {
      locale: fr,
    });
  } catch {
    return dateStr;
  }
}

export function extractLinksFromText(text) {
  if (!text) return [];
  const urlRegex = /https?:\/\/[^\s<>"')]+/gi;
  const matches = text.match(urlRegex) || [];
  return [...new Set(matches)].map((url) => {
    const isDrive =
      url.includes('drive.google.com') ||
      url.includes('docs.google.com') ||
      url.includes('sheets.google.com') ||
      url.includes('slides.google.com');
    let label = '';
    if (isDrive) {
      label = 'Google Drive';
      if (url.includes('/folders/')) label = 'Dossier Drive';
      else if (url.includes('docs.google.com')) label = 'Google Docs';
      else if (url.includes('sheets.google.com')) label = 'Google Sheets';
      else if (url.includes('slides.google.com')) label = 'Google Slides';
    } else {
      try {
        label = new URL(url).hostname;
      } catch {
        label = url.slice(0, 50);
      }
    }
    return { url, label, isDrive };
  });
}
