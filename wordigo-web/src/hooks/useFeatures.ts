import { useEffect, useState } from 'react';
import { getFeatures, getPublicKeys, NO_FEATURES, type Features, type PublicKeys } from '../services/api';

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

/** The sponsor's line, if this deployment has one: plain text and an optional link. No ad script is involved. */
export function useSponsor(): PublicKeys['sponsor'] {
  const [sponsor, setSponsor] = useState<PublicKeys['sponsor']>(undefined);

  useEffect(() => {
    let cancelled = false;
    void getPublicKeys().then(keys => {
      if (!cancelled) setSponsor(keys.sponsor);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return sponsor;
}
