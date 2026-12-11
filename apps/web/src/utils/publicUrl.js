// Chemin d'un fichier de `public/` valable quel que soit le sous-dossier de
// deploiement : `/dev/` en DEV, `/` en PROD. Les chemins absolus `/Logos/...`
// sortent du sous-dossier et renvoient 404 en DEV.
export function publicUrl(path) {
  const base = import.meta.env.BASE_URL || '/';
  return `${base.replace(/\/+$/, '/')}${String(path).replace(/^\/+/, '')}`;
}
