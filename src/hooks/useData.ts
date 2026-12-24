import { useState, useEffect, useCallback, useContext, useId, useRef } from "react";
import { useAutoRefreshEffect } from "./useAutoRefresh";
import { REALTIME_DATA_CHANGE_EVENT } from "./useRealtimeDataSync";
import { DataLoadingContext } from "../components/DataLoadingBoundary";
import { CollectionHttpError, endpointChangeAffects, loadCollection, realtimeChangeAffects } from "../lib/collectionLoader";

/** Shortest time between two reloads of one list caused by other users' changes. */
const REALTIME_RELOAD_GAP_MS = 20_000;
/** Loads taking longer than this are noted in the browser console. */
const SLOW_LOAD_WARN_MS = 3_000;

type UseDataOptions = {
  enabled?: boolean;
  cacheToLocalStorage?: boolean;
  endpointOverride?: string;
  storageKey?: string;
  syncEventKey?: string;
  firmScope?: 'active' | 'all';
  /**
   * Read-only lookups: fetch only these columns (id is always included).
   * Do not use on a collection the screen saves through its setter.
   */
  fields?: string[];
  /** Minimum gap between reloads caused by other users' saves (default 20s). */
  realtimeGapMs?: number;
  /**
   * Loads with the page but does not hold the page's loading spinner: for data
   * only needed later (e.g. when a dialog is opened).
   */
  deferred?: boolean;
};

// Above this many rows a list is always larger than the 250 KB storage limit.
const LOCAL_STORAGE_MAX_ROWS = 1000;

function safeSetLocalStorage(key: string, value: string) {
  // A large collection belongs in memory, not the small synchronous storage
  // quota shared with the session and settings.
  if (value.length > 250_000) return false;
  try {
    window.localStorage.setItem(key, value);
    return true;
  } catch (error) {
    const isQuotaError = 
      error instanceof DOMException && (
        error.name === 'QuotaExceededError' || 
        error.name === 'NS_ERROR_DOM_QUOTA_REACHED' || 
        (error as any).code === 22 || 
        (error as any).code === 1014
      );

    if (isQuotaError) {
      console.warn(`[useData] LocalStorage quota exceeded for "${key}". Skipping cache.`);
    } else {
      console.warn(`[useData] Failed to write localStorage key "${key}":`, error);
    }
    return false;
  }
}

export function getDataAuthHeaders(_includeActiveFirm = true) {
  const token = window.localStorage.getItem("authToken") || "";
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (_includeActiveFirm) {
    const activeFirm = window.localStorage.getItem("activeFirm");
    try {
      const firmId = activeFirm ? JSON.parse(activeFirm)?.id : "";
      if (firmId) headers["X-Firm-Id"] = String(firmId);
    } catch {
      // Ignore malformed local storage and let the server apply its default scope.
    }
  }
  return headers;
}

async function getResponseError(response: Response, fallback: string) {
  const contentType = response.headers.get("content-type") || "";
  if (contentType.includes("application/json")) {
    const body = await response.json().catch(() => ({}));
    return String(body?.error || fallback);
  }
  const text = await response.text().catch(() => "");
  if (/<(?:!doctype|html|body)\b/i.test(text)) return `API route unavailable (${response.status}). Please restart the server.`;
  return text.trim().slice(0, 300) || fallback;
}

export function useData<T extends { id: string }>(entity: string, initialValue: T[], options?: UseDataOptions) {
  const loadingRegistry = useContext(DataLoadingContext);
  const loadId = useId();
  const enabled = options?.enabled !== false;
  const deferred = options?.deferred === true;
  const [data, setDataState] = useState<T[]>(initialValue);
  const dataRef = useRef<T[]>(initialValue);
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ loaded: number; total: number | null }>({ loaded: 0, total: null });
  const isFetchingRef = useRef(false);
  const pendingForcedFetchRef = useRef(false);
  const activeLoadRef = useRef<{ unsubscribe: () => void } | null>(null);
  const requestGenerationRef = useRef(0);
  const lastFetchAtRef = useRef(0);
  const forbiddenUntilRef = useRef(0);
  const realtimeTimerRef = useRef<number | null>(null);

  const isItemAlias = entity === "items" && !options?.endpointOverride;
  const resolvedEntity = isItemAlias ? "npd" : entity;
  const fieldsParam = !options?.endpointOverride && options?.fields?.length ? options.fields.join(",") : "";
  const endpoint = options?.endpointOverride || `/api/${resolvedEntity.replace(/_/g, "-")}${fieldsParam ? `?fields=${encodeURIComponent(fieldsParam)}` : ""}`;
  const storageKey = `udc_${options?.storageKey || resolvedEntity}${fieldsParam ? `:${fieldsParam}` : ""}`;
  // Saves always go to the plain entity URL, never with a column list.
  // Saves and deletes always go to the plain entity URL (never with a column
  // list or a filter in the query string).
  const writeEndpoint = endpoint.split("?")[0];
  const syncEvent = options?.syncEventKey || `sync-data-${resolvedEntity}`;
  const shouldCacheToLocalStorage = options?.cacheToLocalStorage !== false;
  const includeActiveFirm = options?.firmScope !== "all";

  // Keep ref in sync
  useEffect(() => {
    dataRef.current = data;
  }, [data]);

  const fetchData = useCallback(async (config?: { background?: boolean; force?: boolean }) => {
    if (!enabled) return;
    const background = Boolean(config?.background);
    const force = Boolean(config?.force);
    const now = Date.now();

    if (isFetchingRef.current) {
      // Realtime and local sync signals can arrive while the initial request is
      // still running. Remember one forced follow-up so its result cannot leave
      // this hook (and sidebar counts derived from it) stale.
      if (force) pendingForcedFetchRef.current = true;
      return;
    }
    if (now < forbiddenUntilRef.current) return;
    if (!force && now - lastFetchAtRef.current < 10_000) return;

    isFetchingRef.current = true;
    const generation = ++requestGenerationRef.current;
    const startedAt = performance.now();
    try {
      if (!background) {
        setLoading(true);
        setError(null);
        setProgress({ loaded: 0, total: null });
      }
      // Partial rows arrive every 500-row page. Showing each page re-ran every
      // calculation on the screen dozens of times per table, so partial rows
      // are shown at most every 1.5 s; the progress count still updates and the
      // complete list is always applied at the end.
      let lastPartialAt = 0;
      const task = loadCollection<T>(endpoint, getDataAuthHeaders(includeActiveFirm), loadingRegistry ? "page" : "sidebar", (snapshot) => {
        if (background || generation !== requestGenerationRef.current) return;
        const nowMs = Date.now();
        if (snapshot.done || nowMs - lastPartialAt >= 1500) {
          lastPartialAt = nowMs;
          setDataState(snapshot.rows);
          dataRef.current = snapshot.rows;
        }
        setProgress({ loaded: snapshot.loaded, total: snapshot.total });
      }, force);
      activeLoadRef.current = task;
      let finalData: T[];
      try {
        finalData = await task.promise;
      } finally {
        task.unsubscribe();
        if (activeLoadRef.current === task) activeLoadRef.current = null;
      }
      if (generation !== requestGenerationRef.current) return;
      setDataState(finalData);
      dataRef.current = finalData;
      forbiddenUntilRef.current = 0;
      setError(null);
      lastFetchAtRef.current = Date.now();
      const elapsedMs = Math.round(performance.now() - startedAt);
      // Only loads a user would notice (a page asks for many lists at once, so
      // small ones often wait ~1 s in the browser's queue; that is not a problem).
      if (elapsedMs >= SLOW_LOAD_WARN_MS) {
        console.warn(`[useData:${entity}] slow load ${(elapsedMs / 1000).toFixed(1)} s, ${finalData.length} rows`, { endpoint, elapsedMs, rows: finalData.length });
      }
      // Large lists are never stored (see safeSetLocalStorage), so do not
      // spend time converting them to text first.
      if (shouldCacheToLocalStorage && finalData.length <= LOCAL_STORAGE_MAX_ROWS) {
        safeSetLocalStorage(storageKey, JSON.stringify(finalData));
      }
    } catch (err) {
      if (generation !== requestGenerationRef.current) return;
      console.error(`Error fetching ${entity}:`, err);
      if (err instanceof CollectionHttpError && (err.status === 401 || err.status === 403) && !loadingRegistry) {
        forbiddenUntilRef.current = Date.now() + 5 * 60_000;
        lastFetchAtRef.current = Date.now();
        setDataState([]);
        dataRef.current = [];
        setError(null);
        return;
      }
      setError((err as Error).message);
    } finally {
      if (generation !== requestGenerationRef.current) return;
      if (!background) setLoading(false);
      isFetchingRef.current = false;
      if (pendingForcedFetchRef.current) {
        pendingForcedFetchRef.current = false;
        void fetchData({ background: true, force: true });
      }
    }
  }, [enabled, endpoint, entity, includeActiveFirm, loadingRegistry, shouldCacheToLocalStorage, storageKey]);

  useEffect(() => {
    if (!loadingRegistry || !enabled || deferred) return;
    loadingRegistry.register(loadId, { loading: true, error: null, loaded: 0, total: null, retry: () => void fetchData({ force: true }) });
    return () => loadingRegistry.unregister(loadId);
  }, [enabled, deferred, loadingRegistry, loadId, fetchData]);

  useEffect(() => {
    if (!enabled || deferred) return;
    loadingRegistry?.update(loadId, {
      loading,
      error,
      loaded: progress.loaded,
      total: progress.total,
      retry: () => void fetchData({ force: true }),
    });
  }, [enabled, deferred, loadingRegistry, loadId, loading, error, progress.loaded, progress.total, fetchData]);

  useEffect(() => {
    if (!enabled) {
      setLoading(false);
      setError(null);
      setProgress({ loaded: 0, total: 0 });
      return;
    }
    fetchData();

    // Listen for sync events from other hook instances
    const handleSync = () => {
      fetchData({ background: true, force: true });
    };
    
    const handleFirmChange = () => {
      forbiddenUntilRef.current = 0;
      requestGenerationRef.current += 1;
      activeLoadRef.current?.unsubscribe();
      activeLoadRef.current = null;
      isFetchingRef.current = false;
      pendingForcedFetchRef.current = false;
      lastFetchAtRef.current = 0;
      setDataState([]);
      dataRef.current = [];
      void fetchData({ force: true });
    };
    const handleRealtimeDataChange = (event: Event) => {
      const entities = (event as CustomEvent<{ entities?: string[] }>).detail?.entities || ["*"];
      const affected = options?.endpointOverride
        ? endpointChangeAffects(entities, options.endpointOverride, [entity, resolvedEntity], true)
        : realtimeChangeAffects(entities, [entity, resolvedEntity], false);
      if (!affected) return;
      // Changes saved by other users: reload at most once per REALTIME_RELOAD_GAP_MS
      // (a busy day reloaded big lists every poll and froze screens that redraw them).
      if (realtimeTimerRef.current !== null) return;
      const wait = (options?.realtimeGapMs ?? REALTIME_RELOAD_GAP_MS) - (Date.now() - lastFetchAtRef.current);
      if (wait <= 0) {
        fetchData({ background: true, force: true });
        return;
      }
      realtimeTimerRef.current = window.setTimeout(() => {
        realtimeTimerRef.current = null;
        fetchData({ background: true, force: true });
      }, wait);
    };

    window.addEventListener(syncEvent, handleSync);
    window.addEventListener("active-firm-changed", handleFirmChange);
    window.addEventListener(REALTIME_DATA_CHANGE_EVENT, handleRealtimeDataChange);
    return () => {
      requestGenerationRef.current += 1;
      activeLoadRef.current?.unsubscribe();
      activeLoadRef.current = null;
      isFetchingRef.current = false;
      pendingForcedFetchRef.current = false;
      window.removeEventListener(syncEvent, handleSync);
      window.removeEventListener("active-firm-changed", handleFirmChange);
      window.removeEventListener(REALTIME_DATA_CHANGE_EVENT, handleRealtimeDataChange);
      if (realtimeTimerRef.current !== null) {
        window.clearTimeout(realtimeTimerRef.current);
        realtimeTimerRef.current = null;
      }
    };
  }, [enabled, fetchData, syncEvent]);

  useAutoRefreshEffect(() => {
    void fetchData({ background: true });
  });

  const updateData = useCallback(async (newData: T[] | ((prev: T[]) => T[])) => {
    const currentData = dataRef.current;
    const resolvedData = typeof newData === "function" ? newData(currentData) : newData;
    
    // Find what changed compared to the absolute LATEST data
    const currentById = new Map(currentData.map((item) => [item.id, item]));
    const nextById = new Set(resolvedData.map((item) => item.id));
    const added = resolvedData.filter(n => !currentById.has(n.id));
    const modified = resolvedData.filter(n => {
      const old = currentById.get(n.id);
      return old && JSON.stringify(old) !== JSON.stringify(n);
    });
    const deleted = currentData.filter(o => !nextById.has(o.id));

    console.log(`[useData:${entity}] Syncing: ${added.length} added, ${modified.length} modified, ${deleted.length} deleted`);

    // Optimistic update
    setDataState(resolvedData);
    dataRef.current = resolvedData;
    if (shouldCacheToLocalStorage) {
      if (resolvedData.length <= LOCAL_STORAGE_MAX_ROWS) safeSetLocalStorage(storageKey, JSON.stringify(resolvedData));
    }

    // Emit sync event immediately for other local components
    window.dispatchEvent(new CustomEvent(syncEvent));

    // Send to server
    let hasError = false;
    let lastErrorMessage = "";
    let lastResponseBody: any = {};
    const authHeaders = getDataAuthHeaders(includeActiveFirm);

    try {
      for (const item of [...added, ...modified]) {
        const response = await fetch(writeEndpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json", ...authHeaders },
          body: JSON.stringify(item),
        });
        lastResponseBody = await response.json().catch(() => ({}));
        if (!response.ok) {
          let msg = String(lastResponseBody?.error || response.statusText);

          // A few legacy deployments do not yet have the standard audit
          // columns on production_processing. Retry only that entity without
          // audit fields so a schema migration outage does not block reporting.
          if (
            entity === "production_processing" &&
            /unknown column ['\"`]?updateTimestamp/i.test(String(msg))
          ) {
            const { updatedBy, updateTimestamp, ...legacyItem } = item as any;
            const retryResponse = await fetch(writeEndpoint, {
              method: "POST",
              headers: { "Content-Type": "application/json", ...authHeaders },
              body: JSON.stringify(legacyItem),
            });
            if (retryResponse.ok) continue;
            msg = await getResponseError(retryResponse, retryResponse.statusText);
          }

          hasError = true;
          lastErrorMessage = msg;
          console.error(`[useData:${entity}] Save failed for ${item.id}:`, msg);
        }
      }
      for (const item of deleted) {
        const response = await fetch(`${writeEndpoint}/${item.id}`, { method: "DELETE", headers: { ...authHeaders } });
        if (!response.ok) {
          hasError = true;
          lastErrorMessage = await getResponseError(response, response.statusText);
        }
      }

      if (hasError) {
        throw new Error(lastErrorMessage || "Failed to sync some items with server");
      }
      
      // Re-fetch to ensure perfect sync with DB state
      await fetchData();
      // Emit sync event again after server confirmation
      window.dispatchEvent(new CustomEvent(syncEvent));
      return lastResponseBody;
    } catch (err) {
      console.error(`[useData:${entity}] Sync error:`, err);
      fetchData(); // Re-sync with server on error
      window.dispatchEvent(new CustomEvent(syncEvent));
      throw err;
    }
  }, [endpoint, writeEndpoint, entity, fetchData, includeActiveFirm, shouldCacheToLocalStorage, storageKey, syncEvent]);

  // Providing a more robust interface
  const addItem = async (item: T) => {
    const nextData = [...dataRef.current, item];
    try {
      setDataState(nextData);
      dataRef.current = nextData;
      if (shouldCacheToLocalStorage && nextData.length <= LOCAL_STORAGE_MAX_ROWS) safeSetLocalStorage(storageKey, JSON.stringify(nextData));
      const authHeaders = getDataAuthHeaders(includeActiveFirm);
      const response = await fetch(writeEndpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders },
        body: JSON.stringify(item),
      });
      if (!response.ok) {
        const errData = await response.json().catch(() => ({}));
        throw new Error(errData.error || "Failed to add item");
      }
      const result = await response.json().catch(() => ({}));
      window.dispatchEvent(new CustomEvent(syncEvent));
      return result;
    } catch (err) {
      console.error("Error adding item:", err);
      fetchData();
      throw err;
    }
  };

  const removeItem = async (id: string) => {
    const nextData = dataRef.current.filter((item) => item.id !== id);
    try {
      setDataState(nextData);
      dataRef.current = nextData;
      if (shouldCacheToLocalStorage && nextData.length <= LOCAL_STORAGE_MAX_ROWS) safeSetLocalStorage(storageKey, JSON.stringify(nextData));
      const authHeaders = getDataAuthHeaders(includeActiveFirm);
      const response = await fetch(`${writeEndpoint}/${id}`, { method: "DELETE", headers: { ...authHeaders } });
      if (!response.ok) {
        const errData = await response.json().catch(() => ({} as any));
        throw new Error(String(errData?.error || "Failed to delete item"));
      }
      window.dispatchEvent(new CustomEvent(syncEvent));
    } catch (err) {
      console.error("Error deleting item:", err);
      fetchData();
      throw err;
    }
  };

  const saveItem = async (item: T) => {
    const nextData = dataRef.current.map((current) => current.id === item.id ? item : current);
    try {
      setDataState(nextData);
      dataRef.current = nextData;
      if (shouldCacheToLocalStorage && nextData.length <= LOCAL_STORAGE_MAX_ROWS) safeSetLocalStorage(storageKey, JSON.stringify(nextData));
      const authHeaders = getDataAuthHeaders(includeActiveFirm);
      const response = await fetch(writeEndpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders },
        body: JSON.stringify(item),
      });
      if (!response.ok) {
        const errData = await response.json().catch(() => ({}));
        throw new Error(errData.error || "Failed to save item");
      }
      window.dispatchEvent(new CustomEvent(syncEvent));
    } catch (err) {
      console.error("Error saving item:", err);
      fetchData();
      throw err;
    }
  };

  return [data, updateData, loading, { refresh: fetchData, addItem, removeItem, saveItem, error, progress }] as const;
}
