import { useRef } from 'react';

/**
 * Conserve la dernière valeur non nulle.
 *
 * Les volets dockés reçoivent `null` dès que l'utilisateur ferme. Sans cette
 * valeur retenue, le parent démonte le Drawer immédiatement et la transition
 * de sortie n'a pas le temps de jouer. Le volet reste monté avec son dernier
 * contenu pendant l'animation, puis Drawer se démonte lui-même.
 */
export function useRetainedValue(value) {
  const ref = useRef(value);
  if (value !== null && value !== undefined) ref.current = value;
  return value ?? ref.current;
}

export default useRetainedValue;
