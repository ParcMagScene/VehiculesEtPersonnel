/**
 * Ouvre une pièce jointe dans un onglet du navigateur.
 *
 * Dans une app installée (PWA ou fenêtre Chrome « application »), Chrome
 * capture les navigations http(s) restant dans le scope du manifest et les
 * ouvre dans une nouvelle fenêtre eM@g. Une URL blob: est hors scope : le
 * navigateur l'affiche dans un onglet normal.
 *
 * En cas d'échec du téléchargement, on retombe sur le lien direct afin que la
 * pièce jointe reste accessible.
 */
export async function openAttachmentInBrowserTab(url) {
  const absoluteUrl = new URL(url, window.location.href).href;

  try {
    const response = await fetch(absoluteUrl, { credentials: 'include' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    const blob = await response.blob();
    const objectUrl = URL.createObjectURL(blob);

    const link = document.createElement('a');
    link.href = objectUrl;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    document.body.appendChild(link);
    link.click();
    link.remove();

    // L'onglet a chargé le blob immédiatement : on peut libérer la mémoire.
    setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
  } catch (error) {
    console.error('Ouverture de la pièce jointe impossible en blob:', error);

    const link = document.createElement('a');
    link.href = absoluteUrl;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    document.body.appendChild(link);
    link.click();
    link.remove();
  }
}
