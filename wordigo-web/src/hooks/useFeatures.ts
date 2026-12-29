import { useEffect, useState } from 'react';
import { getFeatures, NO_FEATURES, type Features } from '../services/api';

/**
 * Which optional features this deployment has switched on (ones that need an
 * outside key, like the email behind password reset). Everything is off until
 * the server says otherwise, so a feature that is not set up never shows.
 */
export function useFeatures(): Features {
  const [features, setFeatures] = useState<Features>(NO_FEATURES);

  useEffect(() => {
    let cancelled = false;
    void getFeatures().then(loaded => {
      if (!cancelled) setFeatures(loaded);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return features;
}
