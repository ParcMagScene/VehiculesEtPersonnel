export function getDefaultTaskLocation(affaire, operations = [], operationId = '') {
  const normalize = (value) => (typeof value === 'string' ? value.trim() : '');
  const affaireLocation = normalize(affaire?.adresseLivraison ?? affaire?.adresse_livraison);

  if (operationId !== '' && operationId !== null && operationId !== undefined) {
    const operation = operations.find((item) => String(item.id) === String(operationId));
    const operationLocation = normalize(operation?.blLocation ?? operation?.bl_location);
    return operationLocation || affaireLocation;
  }

  if (affaireLocation) return affaireLocation;

  const distinctLocations = [
    ...new Set(
      operations
        .map((operation) => normalize(operation.blLocation ?? operation.bl_location))
        .filter(Boolean),
    ),
  ];
  return distinctLocations.length === 1 ? distinctLocations[0] : '';
}
