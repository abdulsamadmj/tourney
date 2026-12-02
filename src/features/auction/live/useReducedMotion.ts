import { useEffect, useState } from 'react';

const QUERY = '(prefers-reduced-motion: reduce)';

/** True when the OS asks for reduced motion (or the URL has ?motion=reduce, handy for testing). */
export function usePrefersReducedMotion(): boolean {
  const forced = () => {
    try {
      return new URLSearchParams(window.location.search).get('motion') === 'reduce';
    } catch {
      return false;
    }
  };
  const [reduced, setReduced] = useState(() =>
    typeof window !== 'undefined' && (forced() || (window.matchMedia?.(QUERY).matches ?? false))
  );
  useEffect(() => {
    const mq = window.matchMedia?.(QUERY);
    if (!mq) return;
    const onChange = () => setReduced(forced() || mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return reduced;
}
