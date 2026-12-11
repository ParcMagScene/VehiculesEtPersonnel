// ═══════════════════════════════════════════════════════════════
// useVideoGridFit.js — Ajuste une grille de caméras à la forme de l'image
// ═══════════════════════════════════════════════════════════════
//
// Les flux sont en 16/9. On donne à la grille la plus grande taille 16/9 qui
// tient dans la place disponible : chaque tuile garde la forme de l'image,
// sans étirement ni bande noire, et rien ne déborde du panneau.
import { useEffect, useRef, useState } from 'react';

const FALLBACK_HEADER = 30;
const MIN_CELL_WIDTH = 120;
// Bordures gauche et droite d une tuile : elles reduisent la zone image.
const TILE_CHROME = 4;

// `measureHeader: false` sert aux vues sans barre de titre (le lecteur de
// relecture) : la zone mesuree est alors l image elle-meme.
export function useVideoGridFit({ cols, rows, gap = 8, measureHeader = true }) {
  const wrapRef = useRef(null);
  const headerRef = useRef(0);
  const [gridStyle, setGridStyle] = useState(null);

  useEffect(() => {
    const element = wrapRef.current;
    if (!element) return undefined;

    const compute = () => {
      const { width, height } = element.getBoundingClientRect();
      if (width < 1 || height < 1) return;

      // La barre de titre fait partie de la tuile : on mesure sa hauteur.
      const headerElement = measureHeader ? element.querySelector('.camera-player__header') : null;
      const header = !measureHeader
        ? 0
        : headerElement
          ? headerElement.getBoundingClientRect().height
          : headerRef.current || FALLBACK_HEADER;
      if (measureHeader) headerRef.current = header;
      const chrome = measureHeader ? TILE_CHROME : 0;

      const cellWidthLimit = (width - gap * (cols - 1)) / cols;
      const cellHeightLimit = (height - gap * (rows - 1)) / rows;
      // On retire la barre de titre et les bordures : ce qui reste doit etre
      // exactement en 16/9, sinon l image est rognee sur les cotes.
      const cellWidthFromHeight =
        Math.max(0, cellHeightLimit - header - chrome) * (16 / 9) + chrome;
      const minWidth = measureHeader ? MIN_CELL_WIDTH : 0;
      const cellWidth = Math.max(minWidth, Math.min(cellWidthLimit, cellWidthFromHeight));

      const tileHeight = header + chrome + (cellWidth - chrome) * (9 / 16);
      const gridWidth = cellWidth * cols + gap * (cols - 1);
      const gridHeight = tileHeight * rows + gap * (rows - 1);
      setGridStyle({
        width: Math.round(gridWidth) + 'px',
        height: Math.round(gridHeight) + 'px',
      });
    };

    compute();
    const observer = new ResizeObserver(compute);
    observer.observe(element);
    return () => observer.disconnect();
  }, [cols, rows, gap, measureHeader]);

  return { wrapRef, gridStyle };
}

export default useVideoGridFit;
