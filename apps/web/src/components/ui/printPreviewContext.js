import { createContext } from 'react';

/**
 * Contexte du point d'aperçu/impression partagé.
 *
 * Il vit dans son propre module (et non dans `PrintPreviewProvider.jsx`) :
 * react-refresh ré-exécute un fichier de composant à chaud, ce qui recréait un
 * second `createContext` alors que les modules déjà montés gardaient l'ancien —
 * `usePrintPreview()` lisait alors `null` et levait
 * « usePrintPreview doit être utilisé dans <PrintPreviewProvider> ».
 */
const PrintPreviewContext = createContext(null);

export default PrintPreviewContext;
