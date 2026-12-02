import type { AuctionExperience } from './types';

/**
 * Auto-discovers every experience folder: `./<id>/index.tsx` default-exporting an AuctionExperience.
 * Adding a folder is all it takes to register a new experience.
 *
 * Folders are loaded one by one (not eagerly) so a single broken experience is skipped with a
 * console error instead of blanking the whole app. `loadExperiences()` must resolve before the app
 * renders (see main.tsx); the exported lists are live bindings filled in by it.
 */
const loaders = import.meta.glob<{ default?: AuctionExperience }>('./*/index.tsx');

/** Function components, or memo/forwardRef objects. */
const isComponent = (c: unknown) => typeof c === 'function' || (typeof c === 'object' && c !== null);

function isExperience(x: unknown): x is AuctionExperience {
  const e = x as Partial<AuctionExperience> | undefined;
  return Boolean(
    e?.meta && typeof e.meta.id === 'string' &&
      isComponent(e.Stage) && isComponent(e.BidFlash) &&
      isComponent(e.SoldCeremony) && isComponent(e.UnsoldStamp)
  );
}

export const PREFERRED_DEFAULT_ID = 'deadline-day';

/** Every registered experience (including hidden ones), sorted by meta.order then name. */
export let allExperiences: AuctionExperience[] = [];
/** What the switcher shows: non-hidden experiences, or everything if all are hidden. */
export let visibleExperiences: AuctionExperience[] = [];
/** isDefault flag → `deadline-day` → lowest order among visible. */
export let defaultExperience: AuctionExperience = undefined as unknown as AuctionExperience;

let loading: Promise<void> | null = null;

export function loadExperiences(): Promise<void> {
  if (loading) return loading;
  loading = (async () => {
    const entries = Object.entries(loaders);
    const results = await Promise.allSettled(entries.map(([, load]) => load()));
    const found: AuctionExperience[] = [];
    results.forEach((r, i) => {
      const path = entries[i][0];
      if (r.status === 'rejected') {
        console.error(`[experiences] ${path} failed to load; skipped.`, r.reason);
        return;
      }
      if (!isExperience(r.value.default)) {
        console.warn(`[experiences] ${path} does not default-export a valid AuctionExperience; skipped.`);
        return;
      }
      found.push(r.value.default);
    });
    allExperiences = found.sort((a, b) => a.meta.order - b.meta.order || a.meta.name.localeCompare(b.meta.name));
    const shown = allExperiences.filter(e => !e.meta.hidden);
    visibleExperiences = shown.length ? shown : allExperiences;
    defaultExperience =
      visibleExperiences.find(e => e.meta.isDefault) ??
      visibleExperiences.find(e => e.meta.id === PREFERRED_DEFAULT_ID) ??
      visibleExperiences[0] ??
      allExperiences[0];
  })();
  return loading;
}

export function getExperience(id: string | null | undefined): AuctionExperience | undefined {
  if (!id) return undefined;
  return allExperiences.find(e => e.meta.id === id);
}

// Dev HMR: if this module (or an experience folder it loads) is hot-updated, the lists above would be
// re-created empty while the app keeps rendering. Reload the page instead so loadExperiences() runs again.
if (import.meta.hot) {
  import.meta.hot.accept(() => window.location.reload());
}
