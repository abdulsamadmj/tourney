import { useEffect, useSyncExternalStore } from 'react';
import { sfxEngine, type SfxSnapshot } from './engine';

/** Current sound state (re-renders on change) and installs the first-gesture unlock listeners. */
export function useSfxState(): SfxSnapshot {
  const engine = sfxEngine();
  useEffect(() => engine.install(), [engine]);
  return useSyncExternalStore(engine.subscribe, engine.getSnapshot, engine.getSnapshot);
}
