/**
 * Process-wide "a pack opening / squad reveal is animating" flag, so the deploy auto-reload
 * (useDeployReload) never reloads the big screen mid-show.
 */
const active = new Set<string>();

export function setRoundsBusy(key: string, busy: boolean): void {
  if (busy) active.add(key);
  else active.delete(key);
}

export function isRoundsBusy(): boolean {
  return active.size > 0;
}
