/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

// High-speed offline Web Worker for sharded parallel directory indexing & in-worker search.
// Design guarantees:
// 1. Zero non-matching FileSystemFileHandle IPC cloning: handles stay in worker RAM,
//    and ONLY matched handles are transferred back to the main thread.
// 2. Provably deadlock-free pump() scheduler: dynamically adjusts concurrency & pause/resume
//    without idle-waiter starvation.
// 3. Instant O(1) hash lookups for repeat searches once background pre-indexing completes.

type WorkerFileEntry = {
  handle: any;
  name: string;
  lowerName: string;
  path: string;
};

type SeedDir = {
  handle: any;
  path: string;
};

type DynamicMatcherSpec = {
  idx: number;
  source: string;
  flags: string;
};

type SearchMatchPayload = {
  handle: any;
  name: string;
  lowerName: string;
  path: string;
  rowIndices: number[];
};

type ActiveSearchState = {
  searchId: number;
  targetMap: Map<string, number[]>;
  dynamicMatchers: { idx: number; regex: RegExp }[];
  pending: SearchMatchPayload[];
  lastFlush: number;
};

type IncomingMessage =
  | { type: 'START'; seeds: SeedDir[]; concurrency?: number }
  | {
      type: 'SEARCH';
      searchId: number;
      exactEntries: [string, number[]][];
      dynamicSpecs: DynamicMatcherSpec[];
    }
  | { type: 'CANCEL_SEARCH'; searchId: number }
  | { type: 'COLLECT_PATHS'; requestId: number }
  | { type: 'PAUSE' }
  | { type: 'RESUME' }
  | { type: 'SET_CONCURRENCY'; concurrency: number }
  | { type: 'CANCEL' };

const indexedFiles: WorkerFileEntry[] = [];
const byLowerName = new Map<string, WorkerFileEntry[]>();
const activeSearches = new Map<number, ActiveSearchState>();

const queue: SeedDir[] = [];
let activeDirs = 0;
let desiredConcurrency = 16;
let cancelled = false;
let paused = false;
let scanComplete = false;
let scanStarted = false;

const pauseWaiters: (() => void)[] = [];

function wakePauseWaiters() {
  while (pauseWaiters.length > 0) {
    pauseWaiters.pop()?.();
  }
}

async function waitIfPaused() {
  while (paused && !cancelled) {
    await new Promise<void>((resolve) => pauseWaiters.push(resolve));
  }
}

function flushSearchMatches(state: ActiveSearchState) {
  if (state.pending.length === 0) return;
  const matches = state.pending;
  state.pending = [];
  state.lastFlush = performance.now();
  (self as any).postMessage({
    type: 'SEARCH_MATCHES',
    searchId: state.searchId,
    matches,
  });
}

function matchFileAgainstSearch(fileEntry: WorkerFileEntry, state: ActiveSearchState) {
  const exactIndices = state.targetMap.get(fileEntry.lowerName);
  let matchedRowIndices: number[] | null = null;

  if (exactIndices && exactIndices.length > 0) {
    matchedRowIndices = exactIndices.length === 1 ? [exactIndices[0]] : [...exactIndices];
  }

  if (state.dynamicMatchers.length > 0) {
    for (let i = 0; i < state.dynamicMatchers.length; i++) {
      const m = state.dynamicMatchers[i];
      if (m.regex.test(fileEntry.name)) {
        if (!matchedRowIndices) {
          matchedRowIndices = [m.idx];
        } else if (!matchedRowIndices.includes(m.idx)) {
          matchedRowIndices.push(m.idx);
        }
      }
    }
  }

  if (matchedRowIndices && matchedRowIndices.length > 0) {
    state.pending.push({
      handle: fileEntry.handle,
      name: fileEntry.name,
      lowerName: fileEntry.lowerName,
      path: fileEntry.path,
      rowIndices: matchedRowIndices,
    });

    if (state.pending.length >= 48 || performance.now() - state.lastFlush >= 24) {
      flushSearchMatches(state);
    }
  }
}

function finalizeScan() {
  if (scanComplete || cancelled) return;
  scanComplete = true;

  // Complete all active searches that were waiting for the scan to finish
  for (const [searchId, state] of activeSearches.entries()) {
    flushSearchMatches(state);
    (self as any).postMessage({ type: 'SEARCH_DONE', searchId });
  }
  activeSearches.clear();

  (self as any).postMessage({
    type: 'SCAN_DONE',
    fileCount: indexedFiles.length,
  });
}

function pump() {
  if (cancelled || scanComplete || !scanStarted) return;
  if (paused) return;

  while (activeDirs < desiredConcurrency && queue.length > 0 && !paused && !cancelled) {
    const task = queue.pop()!;
    activeDirs++;
    void processDir(task);
  }

  if (activeDirs === 0 && queue.length === 0) {
    finalizeScan();
  }
}

async function processDir(task: SeedDir) {
  try {
    for await (const entry of task.handle.values()) {
      if (cancelled) break;
      if (paused) {
        for (const state of activeSearches.values()) {
          flushSearchMatches(state);
        }
        await waitIfPaused();
        if (cancelled) break;
      }

      if (entry.kind === 'file') {
        const name: string = entry.name;
        const lowerName = name.toLowerCase();
        const fileEntry: WorkerFileEntry = {
          handle: entry,
          name,
          lowerName,
          path: `${task.path}/${name}`,
        };

        indexedFiles.push(fileEntry);
        const bucket = byLowerName.get(lowerName);
        if (bucket) {
          bucket.push(fileEntry);
        } else {
          byLowerName.set(lowerName, [fileEntry]);
        }

        if (activeSearches.size > 0) {
          for (const state of activeSearches.values()) {
            matchFileAgainstSearch(fileEntry, state);
          }
        }
      } else if (entry.kind === 'directory') {
        queue.push({ handle: entry, path: `${task.path}/${entry.name}` });
        if (!paused && !cancelled && activeDirs < desiredConcurrency) {
          pump();
        }
      }
    }
  } catch {
    // Ignore unreadable systemic or permission-restricted subdirectories
  } finally {
    activeDirs--;
    if (!cancelled) {
      pump();
    }
  }
}

function handleSearchRequest(
  searchId: number,
  exactEntries: [string, number[]][],
  dynamicSpecs: DynamicMatcherSpec[]
) {
  const targetMap = new Map<string, number[]>(exactEntries);
  const dynamicMatchers: { idx: number; regex: RegExp }[] = [];

  for (const spec of dynamicSpecs) {
    try {
      // Strip stateful global/sticky flags so regex.test() is always deterministic
      const safeFlags = spec.flags.replace(/[gy]/g, '');
      dynamicMatchers.push({
        idx: spec.idx,
        regex: new RegExp(spec.source, safeFlags),
      });
    } catch {
      // Skip malformed regex specs
    }
  }

  const state: ActiveSearchState = {
    searchId,
    targetMap,
    dynamicMatchers,
    pending: [],
    lastFlush: performance.now(),
  };

  if (dynamicMatchers.length === 0) {
    // Ultra-fast O(Q) hash lookup against all files indexed so far
    for (const [lowerKey, rowIndices] of targetMap.entries()) {
      const hits = byLowerName.get(lowerKey);
      if (hits) {
        for (let i = 0; i < hits.length; i++) {
          const hit = hits[i];
          state.pending.push({
            handle: hit.handle,
            name: hit.name,
            lowerName: hit.lowerName,
            path: hit.path,
            rowIndices,
          });
          if (state.pending.length >= 64) {
            flushSearchMatches(state);
          }
        }
      }
    }
  } else {
    // Scan already-indexed files in worker RAM
    for (let i = 0; i < indexedFiles.length; i++) {
      matchFileAgainstSearch(indexedFiles[i], state);
    }
  }

  flushSearchMatches(state);

  if (scanComplete) {
    (self as any).postMessage({ type: 'SEARCH_DONE', searchId });
  } else {
    activeSearches.set(searchId, state);
  }
}

self.onmessage = (event: MessageEvent<IncomingMessage>) => {
  const msg = event.data;
  if (!msg) return;

  if (msg.type === 'START') {
    cancelled = false;
    paused = false;
    scanComplete = false;
    scanStarted = true;
    desiredConcurrency = Math.max(2, Math.min(32, msg.concurrency ?? 16));

    if (Array.isArray(msg.seeds)) {
      for (let i = 0; i < msg.seeds.length; i++) {
        queue.push(msg.seeds[i]);
      }
    }

    if (queue.length === 0) {
      finalizeScan();
    } else {
      pump();
    }
  } else if (msg.type === 'SEARCH') {
    handleSearchRequest(msg.searchId, msg.exactEntries, msg.dynamicSpecs);
  } else if (msg.type === 'CANCEL_SEARCH') {
    activeSearches.delete(msg.searchId);
  } else if (msg.type === 'COLLECT_PATHS') {
    const paths = new Array<string>(indexedFiles.length);
    for (let i = 0; i < indexedFiles.length; i++) {
      paths[i] = indexedFiles[i].path;
    }
    (self as any).postMessage({
      type: 'PATHS_COLLECTED',
      requestId: msg.requestId,
      paths,
    });
  } else if (msg.type === 'PAUSE') {
    paused = true;
  } else if (msg.type === 'RESUME') {
    paused = false;
    wakePauseWaiters();
    pump();
  } else if (msg.type === 'SET_CONCURRENCY') {
    desiredConcurrency = Math.max(2, Math.min(32, msg.concurrency));
    pump();
  } else if (msg.type === 'CANCEL') {
    cancelled = true;
    paused = false;
    queue.length = 0;
    activeSearches.clear();
    wakePauseWaiters();
  }
};
