import { useCallback, useEffect, useMemo, useRef } from 'react';

import { getDefaultTaskLocation } from '../utils/taskLocation';

export default function useTaskLocationDefault({
  affaire,
  operations,
  operationId,
  locationAddress,
  setLocationAddress,
}) {
  const lastAutomaticLocation = useRef('');
  const currentLocation = useRef(locationAddress);
  const setLocation = useRef(setLocationAddress);
  currentLocation.current = locationAddress;
  setLocation.current = setLocationAddress;

  const defaultLocation = useMemo(
    () => getDefaultTaskLocation(affaire, operations, operationId),
    [affaire, operations, operationId],
  );

  useEffect(() => {
    const current =
      typeof currentLocation.current === 'string' ? currentLocation.current.trim() : '';
    const previousDefault = lastAutomaticLocation.current;

    if (!defaultLocation) {
      if (previousDefault && current === previousDefault) setLocation.current('');
      lastAutomaticLocation.current = '';
      return;
    }

    if (
      !current ||
      (previousDefault && current === previousDefault) ||
      (!previousDefault && current === defaultLocation)
    ) {
      if (current !== defaultLocation) setLocation.current(defaultLocation);
      lastAutomaticLocation.current = defaultLocation;
    }
  }, [defaultLocation]);

  return useCallback((value) => {
    const normalized = typeof value === 'string' ? value.trim() : '';
    if (normalized !== lastAutomaticLocation.current) lastAutomaticLocation.current = '';
    setLocation.current(value);
  }, []);
}
