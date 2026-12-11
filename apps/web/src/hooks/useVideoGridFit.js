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

export function useVideoGridFit({ cols, rows, gap = 8 }) {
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
      const headerElement = element.querySelector('.camera-player__header');
      const header = headerElement
        ? headerElement.getBoundingClientRect().height
        : headerRef.current || FALLBACK_HEADER;
      headerRef.current = header;

      const cellWidthLimit = (width - gap * (cols - 1)) / cols;
      const cellHeightLimit = (height - gap * (rows - 1)) / rows;
      // On retire la barre de titre et les bordures : ce qui reste doit etre
      // exactement en 16/9, sinon l image est rognee sur les cotes.
      const cellWidthFromHeight =
        Math.max(0, cellHeightLimit - header - TILE_CHROME) * (16 / 9) + TILE_CHROME;
      const cellWidth = Math.max(MIN_CELL_WIDTH, Math.min(cellWidthLimit, cellWidthFromHeight));

      const tileHeight = header + TILE_CHROME + (cellWidth - TILE_CHROME) * (9 / 16);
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
  }, [cols, rows, gap]);

  return { wrapRef, gridStyle };
}

export default useVideoGridFit;
