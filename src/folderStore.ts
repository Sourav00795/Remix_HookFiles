/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export type RecentFolderEntry = {
  key: string;
  name: string;
  handle: any;
  updatedAt: number;
};

type OfflinePathCacheRecord = {
  key: string;
  updatedAt: number;
  paths: string[];
};

const DB_NAME = 'HookFilesMultiTabDB';
const DB_VERSION = 2;
const STORE_NAME = 'recent_folders';
const OFFLINE_CACHE_STORE = 'offline_path_cache';
const MAX_RECENT_FOLDERS = 5;
const MAX_CACHED_PATHS = 250000;
const CHANNEL_NAME = 'hookfiles_multitab_v2';

export type MultiTabMessage =
  | { type: 'PICKER_OPENING'; tabId: string; ts: number }
  | { type: 'PICKER_CLOSED'; tabId: string }
  | { type: 'FOLDERS_UPDATED'; tabId: string };

export function getTabIdentity(): { tabId: string } {
  try {
    let tabId = sessionStorage.getItem('hookfiles_tab_id');
    if (!tabId) {
      const rand =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
          : Math.random().toString(36).slice(2, 14);
      tabId = rand;
      sessionStorage.setItem('hookfiles_tab_id', tabId);
    }
    return { tabId };
  } catch {
    return { tabId: Math.random().toString(36).slice(2, 12) };
  }
}

function openDB(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') {
      resolve(null);
      return;
    }
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains(OFFLINE_CACHE_STORE)) {
          db.createObjectStore(OFFLINE_CACHE_STORE, { keyPath: 'key' });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function loadRecentFolders(): Promise<RecentFolderEntry[]> {
  const db = await openDB();
  if (!db) return [];

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const rows = (req.result || []) as RecentFolderEntry[];
        rows.sort((a, b) => b.updatedAt - a.updatedAt);
        resolve(rows);
      };
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    } finally {
      db.close();
    }
  });
}

export async function saveRecentFolder(handle: any): Promise<RecentFolderEntry[]> {
  // Only native FileSystemDirectoryHandle objects can be persisted in IndexedDB
  if (!handle || handle.kind !== 'directory') {
    return loadRecentFolders();
  }

  const existing = await loadRecentFolders();
  let matchedKey: string | null = null;

  for (const item of existing) {
    try {
      if (item.handle && typeof item.handle.isSameEntry === 'function') {
        if (await item.handle.isSameEntry(handle)) {
          matchedKey = item.key;
          break;
        }
      } else if (item.name === handle.name) {
        matchedKey = item.key;
        break;
      }
    } catch {
      // Ignore stale handles
    }
  }

  const key = matchedKey || `${handle.name}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const entry: RecentFolderEntry = {
    key,
    name: handle.name,
    handle,
    updatedAt: Date.now(),
  };

  const nextList = [entry, ...existing.filter((item) => item.key !== key)].slice(
    0,
    MAX_RECENT_FOLDERS
  );
  const keptKeys = new Set(nextList.map((item) => item.key));

  const db = await openDB();
  if (!db) return nextList;

  await new Promise<void>((resolve) => {
    try {
      const stores = db.objectStoreNames.contains(OFFLINE_CACHE_STORE)
        ? [STORE_NAME, OFFLINE_CACHE_STORE]
        : [STORE_NAME];
      const tx = db.transaction(stores, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.clear();
      for (const item of nextList) {
        store.put(item);
      }

      // Evict stale offline path caches for folders no longer in recent list
      if (db.objectStoreNames.contains(OFFLINE_CACHE_STORE)) {
        const cacheStore = tx.objectStore(OFFLINE_CACHE_STORE);
        const keysReq = cacheStore.getAllKeys();
        keysReq.onsuccess = () => {
          const allKeys = (keysReq.result || []) as string[];
          for (const k of allKeys) {
            if (!keptKeys.has(k)) {
              cacheStore.delete(k);
            }
          }
        };
      }

      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    } finally {
      db.close();
    }
  });

  return nextList;
}

export async function removeRecentFolder(key: string): Promise<RecentFolderEntry[]> {
  const db = await openDB();
  if (!db) return [];

  await new Promise<void>((resolve) => {
    try {
      const stores = db.objectStoreNames.contains(OFFLINE_CACHE_STORE)
        ? [STORE_NAME, OFFLINE_CACHE_STORE]
        : [STORE_NAME];
      const tx = db.transaction(stores, 'readwrite');
      tx.objectStore(STORE_NAME).delete(key);
      if (db.objectStoreNames.contains(OFFLINE_CACHE_STORE)) {
        tx.objectStore(OFFLINE_CACHE_STORE).delete(key);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    } finally {
      db.close();
    }
  });

  return loadRecentFolders();
}

export async function loadOfflinePathCache(key: string): Promise<string[] | null> {
  if (!key) return null;
  const db = await openDB();
  if (!db) return null;

  return new Promise((resolve) => {
    try {
      if (!db.objectStoreNames.contains(OFFLINE_CACHE_STORE)) {
        resolve(null);
        return;
      }
      const tx = db.transaction(OFFLINE_CACHE_STORE, 'readonly');
      const req = tx.objectStore(OFFLINE_CACHE_STORE).get(key);
      req.onsuccess = () => {
        const record = req.result as OfflinePathCacheRecord | undefined;
        resolve(record && Array.isArray(record.paths) ? record.paths : null);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    } finally {
      db.close();
    }
  });
}

export async function saveOfflinePathCache(key: string, paths: string[]): Promise<void> {
  if (!key || paths.length === 0 || paths.length > MAX_CACHED_PATHS) return;
  const db = await openDB();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      if (!db.objectStoreNames.contains(OFFLINE_CACHE_STORE)) {
        resolve();
        return;
      }
      const tx = db.transaction(OFFLINE_CACHE_STORE, 'readwrite');
      const record: OfflinePathCacheRecord = {
        key,
        updatedAt: Date.now(),
        paths,
      };
      tx.objectStore(OFFLINE_CACHE_STORE).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    } finally {
      db.close();
    }
  });
}

export async function verifyFolderPermission(
  handle: any,
  requestIfNeeded: boolean = true
): Promise<boolean> {
  if (!handle) return false;
  if (handle.kind === 'virtual-directory') return true;
  try {
    if (typeof handle.queryPermission === 'function') {
      const status = await handle.queryPermission({ mode: 'read' });
      if (status === 'granted') return true;
    }
    if (requestIfNeeded && typeof handle.requestPermission === 'function') {
      const status = await handle.requestPermission({ mode: 'read' });
      return status === 'granted';
    }
    return false;
  } catch {
    return false;
  }
}

export function createMultiTabChannel(): BroadcastChannel | null {
  if (typeof BroadcastChannel === 'undefined') return null;
  try {
    return new BroadcastChannel(CHANNEL_NAME);
  } catch {
    return null;
  }
}
