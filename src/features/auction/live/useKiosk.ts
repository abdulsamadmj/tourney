import { useState } from 'react';

/**
 * `?kiosk=1` (projector mode). Read once per mount. Stages decide what to hide
 * (status strip, chrome); the screen also hides its home link and demo button.
 */
export function useKiosk(): boolean {
  const [kiosk] = useState(() => {
    try {
      const v = new URLSearchParams(window.location.search).get('kiosk');
      return v === '1' || v === 'true';
    } catch {
      return false;
    }
  });
  return kiosk;
}
