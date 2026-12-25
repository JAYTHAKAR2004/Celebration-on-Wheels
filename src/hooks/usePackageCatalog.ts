import { useCallback, useEffect, useState } from 'react';
import { ApiClientError, packagesApi } from '../lib/api';
import { adaptPackageCatalog, type CatalogView } from '../lib/catalog';

export interface UsePackageCatalogResult {
  catalog: CatalogView | null;
  loading: boolean;
  error: string | null;
  isEmpty: boolean;
  retry: () => void;
}

export function usePackageCatalog(): UsePackageCatalogResult {
  const [catalog, setCatalog] = useState<CatalogView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    packagesApi
      .list()
      .then((res) => {
        if (cancelled) return;
        setCatalog(adaptPackageCatalog(res));
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setCatalog(null);
        setError(
          err instanceof ApiClientError
            ? err.message
            : 'Unable to load live decoration packages. Please try again.'
        );
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [attempt]);

  const retry = useCallback(() => {
    setAttempt((n) => n + 1);
  }, []);

  const isEmpty = !loading && !error && catalog !== null && catalog.packages.length === 0;

  return { catalog, loading, error, isEmpty, retry };
}
