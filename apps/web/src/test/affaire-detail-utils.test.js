import { describe, expect, it, vi } from 'vitest';

import {
  detectPeriodFromTimes,
  extractLinksFromText,
  fmtDate,
  triggerOnEnterSpace,
} from '../components/affaires/affaireDetailUtils';

describe('affaire detail utilities', () => {
  it.each([
    ['09:00', '11:30', 'AM'],
    ['12:00', '17:00', 'PM'],
    ['09:00', '14:00', 'JOURNEE'],
    ['14:00', '11:00', 'PM'],
  ])('detects the period for %s–%s', (start, end, expected) => {
    expect(detectPeriodFromTimes(start, end)).toBe(expected);
  });

  it('does not infer a period when both times are missing or invalid', () => {
    expect(detectPeriodFromTimes(null, '')).toBeNull();
    expect(detectPeriodFromTimes('unknown', 'bad')).toBeNull();
  });

  it('preserves date formatting fallbacks', () => {
    expect(fmtDate(null)).toBe('—');
    expect(fmtDate('not-a-date')).toBe('not-a-date');
  });

  it('extracts unique links and identifies Drive folders', () => {
    expect(
      extractLinksFromText(
        'Voir https://example.com/page puis https://drive.google.com/folders/abc et https://example.com/page',
      ),
    ).toEqual([
      { url: 'https://example.com/page', label: 'example.com', isDrive: false },
      { url: 'https://drive.google.com/folders/abc', label: 'Dossier Drive', isDrive: true },
    ]);
  });

  it('only activates keyboard callbacks for Enter and Space', () => {
    const callback = vi.fn();
    const preventDefault = vi.fn();

    triggerOnEnterSpace({ key: 'Tab', preventDefault }, callback);
    expect(callback).not.toHaveBeenCalled();
    expect(preventDefault).not.toHaveBeenCalled();

    triggerOnEnterSpace({ key: 'Enter', preventDefault }, callback);
    expect(callback).toHaveBeenCalledOnce();
    expect(preventDefault).toHaveBeenCalledOnce();
  });
});
