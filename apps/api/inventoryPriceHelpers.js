// ═══════════════════════════════════════════════════════════════
// Module Inventaire — Moteur de prix intelligent (IQR, écart-type, confiance)
// Extrait de inventoryRoutes.js — Phase 3
// ═══════════════════════════════════════════════════════════════

// ═══════════════════════════════════════════════════════════════
// MOTEUR DE PRIX INTELLIGENT
// ═══════════════════════════════════════════════════════════════

/**
 * Calcule les statistiques IQR (Interquartile Range) sur un tableau de nombres.
 * Retourne: { median, q1, q3, iqr, lowerFence, upperFence, outliers, clean }
 */
export function computeIQR(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const n = sorted.length;

  const median = n % 2 === 0 ? (sorted[n / 2 - 1] + sorted[n / 2]) / 2 : sorted[Math.floor(n / 2)];

  const lower = sorted.slice(0, Math.floor(n / 2));
  const upper = sorted.slice(Math.ceil(n / 2));

  const q1 = lower.length ? lower[Math.floor(lower.length / 2)] : sorted[0];
  const q3 = upper.length ? upper[Math.floor(upper.length / 2)] : sorted[n - 1];
  const iqr = q3 - q1;

  const lowerFence = q1 - 1.5 * iqr;
  const upperFence = q3 + 1.5 * iqr;

  const outliers = sorted.filter((v) => v < lowerFence || v > upperFence);
  const clean = sorted.filter((v) => v >= lowerFence && v <= upperFence);

  return { median, q1, q3, iqr, lowerFence, upperFence, outliers, clean };
}

/**
 * Calcule l'écart-type σ et la moyenne.
 */
export function computeStdDev(values) {
  if (values.length < 2) return { mean: values[0] || 0, stddev: 0 };
  const mean = values.reduce((s, v) => s + v, 0) / values.length;
  const variance = values.reduce((s, v) => s + (v - mean) ** 2, 0) / (values.length - 1);
  return { mean, stddev: Math.sqrt(variance) };
}

/**
 * Score de confiance 0-100 basé sur :
 * - Nombre de sources (30%)
 * - Fraîcheur des données (30%)
 * - Cohérence des prix / faible variance (40%)
 */
export function computeConfidence(priceEntries) {
  if (!priceEntries.length) return 0;

  // Score nombre de sources (max à 5+)
  const sourceScore = Math.min(priceEntries.length / 5, 1) * 30;

  // Score fraîcheur (entrée la plus récente < 30j = 100%, > 365j = 0%)
  const newest = priceEntries.reduce((max, e) => {
    const d = new Date(e.created_at).getTime();
    return d > max ? d : max;
  }, 0);
  const daysSinceNewest = (Date.now() - newest) / 86400000;
  const freshnessScore = Math.max(0, 1 - daysSinceNewest / 365) * 30;

  // Score cohérence (faible coefficient de variation = bon)
  const prices = priceEntries.map((e) => e.price_ht);
  const { mean, stddev } = computeStdDev(prices);
  const cv = mean > 0 ? stddev / mean : 0;
  const coherenceScore = Math.max(0, 1 - cv * 2) * 40;

  return Math.round(sourceScore + freshnessScore + coherenceScore);
}

/**
 * Analyse de prix complète pour un article.
 */
export function analyzePrices(priceEntries) {
  if (!priceEntries.length) {
    return { status: 'no_data', confidence: 0 };
  }

  const prices = priceEntries.map((e) => e.price_ht);
  const iqr = computeIQR(prices);
  const { mean, stddev } = computeStdDev(prices);
  const confidence = computeConfidence(priceEntries);

  // Prix recommandé = médiane des prix non-outliers
  const cleanPrices = iqr.clean.length > 0 ? iqr.clean : prices;
  const { mean: cleanMean } = computeStdDev(cleanPrices);

  return {
    status: 'ok',
    count: prices.length,
    recommended_price: Math.round(cleanMean * 100) / 100,
    price_low: Math.round(iqr.q1 * 100) / 100,
    price_median: Math.round(iqr.median * 100) / 100,
    price_high: Math.round(iqr.q3 * 100) / 100,
    mean: Math.round(mean * 100) / 100,
    stddev: Math.round(stddev * 100) / 100,
    iqr: Math.round(iqr.iqr * 100) / 100,
    outlier_count: iqr.outliers.length,
    outliers: iqr.outliers,
    confidence,
    sources: priceEntries.map((e) => ({
      supplier_id: e.supplier_id,
      price_ht: e.price_ht,
      source: e.source,
      date: e.created_at,
    })),
  };
}
