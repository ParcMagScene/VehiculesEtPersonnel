/**
 * Lecture des cookies d'une requête.
 *
 * Un même nom peut revenir plusieurs fois dans l'en-tête Cookie : le
 * navigateur garde alors un cookie par chemin. `req.cookies[nom]` ne rend que
 * le premier, qui peut être l'ancien. Ces fonctions rendent toutes les valeurs.
 */

/** Toutes les valeurs d'un cookie, dans l'ordre envoyé par le navigateur. */
export function readCookieValues(cookieHeader, name) {
  const values = [];
  String(cookieHeader || '')
    .split(';')
    .forEach((part) => {
      const eq = part.indexOf('=');
      if (eq < 0) return;
      if (part.slice(0, eq).trim() !== name) return;
      const value = part.slice(eq + 1).trim();
      if (value) values.push(value);
    });
  return values;
}

/** Première valeur acceptée par `isUsable`, sinon la première valeur. */
export function pickCookieValue(cookieHeader, name, isUsable) {
  const values = readCookieValues(cookieHeader, name);
  if (values.length <= 1) return values[0];
  return values.find(isUsable) || values[0];
}
