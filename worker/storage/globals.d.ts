/**
 * packages/storage is written against the DOM / Node timer types, where clearTimeout accepts
 * undefined; workers-types declares only `number | null`. Same runtime behaviour (a no-op), so the
 * Worker typecheck gets the wider overload.
 */
declare function clearTimeout(timeoutId: number | null | undefined): void;
