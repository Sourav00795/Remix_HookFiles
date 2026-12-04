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

const DB_NAME = 'HookFilesMultiTabDB';
const DB_VERSION = 1;
const STORE_NAME = 'recent_folders';
const MAX_RECENT_FOLDERS = 5;
const CHANNEL_NAME = 'hookfiles_multitab_v1';

export type MultiTabMessage =
  | { type: 'PICKER_OPENING'; tabId: string; ts: number }
  | { type: 'PICKER_CLOSED'; tabId: string }
  | { type: 'FOLDERS_UPDATED'; tabId: string };

export function getTabIdentity(): { tabId: string; pickerId: string } {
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
    // Chromium showDirectoryPicker id must be <= 32 chars matching [a-zA-Z0-9_-]
    const pickerId = `hf_${tabId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24)}`;
    return { tabId, pickerId };
  } catch {
    const fallback = Math.random().toString(36).slice(2, 12);
    return { tabId: fallback, pickerId: `hf_${fallback}` };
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

  const db = await openDB();
  if (!db) return nextList;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.clear();
      for (const item of nextList) {
        store.put(item);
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
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(key);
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

export async function verifyFolderPermission(
  handle: any,
  requestIfNeeded: boolean = true
): Promise<boolean> {
  if (!handle) return false;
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
