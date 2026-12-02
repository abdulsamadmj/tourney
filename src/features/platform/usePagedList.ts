import { useCallback, useEffect, useRef, useState } from 'react';
import type { Page } from '@/types/platform';
import { mergePage, replaceRow } from './format';
import { errorMessage } from './ui';

/**
 * Cursor-paged list for the console tables. Reloads from the first page whenever `key` changes
 * (search text, filters) and ignores answers to superseded requests.
 */
export function usePagedList<T extends { id: string | number }>(key: string, fetchPage: (cursor?: string) => Promise<Page<T>>) {
  const [rows, setRows] = useState<T[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [more, setMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);
  const fetchRef = useRef(fetchPage);
  fetchRef.current = fetchPage;

  const reload = useCallback(async () => {
    const n = ++seq.current;
    setLoading(true);
    setError(null);
    try {
      const page = await fetchRef.current();
      if (n !== seq.current) return;
      setRows(page.items);
      setCursor(page.next_cursor);
    } catch (err) {
      if (n !== seq.current) return;
      setError(errorMessage(err));
      setRows([]);
      setCursor(null);
    } finally {
      if (n === seq.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [key, reload]);

  const loadMore = useCallback(async () => {
    if (!cursor) return;
    const n = seq.current;
    setMore(true);
    try {
      const page = await fetchRef.current(cursor);
      if (n !== seq.current) return;
      setRows(prev => mergePage(prev, page.items));
      setCursor(page.next_cursor);
    } catch (err) {
      if (n === seq.current) setError(errorMessage(err));
    } finally {
      setMore(false);
    }
  }, [cursor]);

  const update = useCallback((id: T['id'], next: T | null) => setRows(prev => replaceRow(prev, id, next)), []);

  return { rows, loading, loadingMore: more, hasMore: !!cursor, error, reload, loadMore, update };
}
