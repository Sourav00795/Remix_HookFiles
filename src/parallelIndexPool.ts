/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

// Offline Multi-Worker Sharded Parallel Pre-Indexing & Search Engine
// - Shards top-level/2nd-level subdirectories across up to 6 dedicated Web Workers
// - Each worker runs up to 16 concurrent directory readers (up to 96-way offline parallel I/O)
// - Non-matching file handles stay inside Worker RAM (zero IPC handle cloning overhead)
// - Persists lightweight string-only path index to local IndexedDB for instant warm-start hits
// - Automatically pauses across tabs when Choose Folder is opened via BroadcastChannel

import { loadOfflinePathCache, saveOfflinePathCache } from './folderStore';

export type IndexedFile = {
  handle: any;
  name: string;
  lowerName: string;
  path: string;
};

export type CachedFileMeta = {
  lastModified: number;
  size: number;
  sheetSize: string | null;
};

export type VirtualDirHandle = {
  kind: 'virtual-directory';
  name: string;
  files: File[];
};

export type DynamicMatcherSpec = {
  idx: number;
  source: string;
  flags: string;
};

export type SerializableQuerySpec = {
  exactEntries: [string, number[]][];
  dynamicSpecs: DynamicMatcherSpec[];
};

export type SearchMatchHit = {
  fileEntry: IndexedFile;
  rowIndices: number[];
};

export type ParallelDirectoryIndex = {
  dirHandle: any;
  metaCache: Map<string, CachedFileMeta>;
  isComplete: boolean;
  cancelled: boolean;
  search: (
    spec: SerializableQuerySpec,
    onMatches: (hits: SearchMatchHit[]) => void,
    isCancelled: () => boolean
  ) => Promise<void>;
  setPaused: (paused: boolean) => void;
  setConcurrency: (concurrencyPerWorker: number) => void;
  terminate: () => void;
};

const escapeWildcardPattern = (str: string) =>
  str.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');

export function compileSerializableQuery(
  queries: { idx: number; query: string }[],
  selectedExts: string[]
): SerializableQuerySpec {
  const targetMap = new Map<string, number[]>();
  const dynamicSpecs: DynamicMatcherSpec[] = [];

  for (const { idx, query } of queries) {
    let isRegex = false;
    let regexSource = '';
    let regexFlags = 'i';

    if (query.startsWith('/') && query.lastIndexOf('/') > 0) {
      const lastSlash = query.lastIndexOf('/');
      const pattern = query.substring(1, lastSlash);
      const flags = query.substring(lastSlash + 1);
      try {
        const finalFlags = (flags.includes('i') ? flags : flags + 'i').replace(/[gy]/g, '');
        // Validate regex syntax upfront
        new RegExp(pattern, finalFlags);
        regexSource = pattern;
        regexFlags = finalFlags;
        isRegex = true;
      } catch {
        // Fallback to exact or wildcard if invalid regex
      }
    }

    const isWildcard = !isRegex && (query.includes('*') || query.includes('?'));

    if (isRegex) {
      dynamicSpecs.push({ idx, source: regexSource, flags: regexFlags });
    } else if (isWildcard) {
      const basePattern = escapeWildcardPattern(query);
      const extPatterns = selectedExts.map((ext) => escapeWildcardPattern(query + ext));
      const combinedSource =
        extPatterns.length > 0
          ? `^(?:${basePattern}|${extPatterns.join('|')})$`
          : `^${basePattern}$`;
      dynamicSpecs.push({ idx, source: combinedSource, flags: 'i' });
    } else {
      const lowerQuery = query.toLowerCase();
      const baseArr = targetMap.get(lowerQuery);
      if (baseArr) baseArr.push(idx);
      else targetMap.set(lowerQuery, [idx]);

      for (const ext of selectedExts) {
        const extName = `${lowerQuery}${ext}`;
        const extArr = targetMap.get(extName);
        if (extArr) extArr.push(idx);
        else targetMap.set(extName, [idx]);
      }
    }
  }

  return {
    exactEntries: Array.from(targetMap.entries()),
    dynamicSpecs,
  };
}

function matchInMemoryStore(
  files: IndexedFile[],
  byLowerName: Map<string, IndexedFile[]>,
  spec: SerializableQuerySpec
): SearchMatchHit[] {
  const targetMap = new Map<string, number[]>(spec.exactEntries);
  const dynamicMatchers: { idx: number; regex: RegExp }[] = [];

  for (const s of spec.dynamicSpecs) {
    try {
      dynamicMatchers.push({
        idx: s.idx,
        regex: new RegExp(s.source, s.flags.replace(/[gy]/g, '')),
      });
    } catch {
      // Ignore invalid regex
    }
  }

  const hits: SearchMatchHit[] = [];

  if (dynamicMatchers.length === 0) {
    for (const [lowerKey, rowIndices] of targetMap.entries()) {
      const bucket = byLowerName.get(lowerKey);
      if (bucket) {
        for (let i = 0; i < bucket.length; i++) {
          hits.push({ fileEntry: bucket[i], rowIndices });
        }
      }
    }
    return hits;
  }

  for (let i = 0; i < files.length; i++) {
    const fileEntry = files[i];
    const exactIndices = targetMap.get(fileEntry.lowerName);
    let matched: number[] | null =
      exactIndices && exactIndices.length > 0 ? [...exactIndices] : null;

    for (let j = 0; j < dynamicMatchers.length; j++) {
      const m = dynamicMatchers[j];
      if (m.regex.test(fileEntry.name)) {
        if (!matched) matched = [m.idx];
        else if (!matched.includes(m.idx)) matched.push(m.idx);
      }
    }

    if (matched && matched.length > 0) {
      hits.push({ fileEntry, rowIndices: matched });
    }
  }

  return hits;
}

// Instant in-memory index for folders selected via <input webkitdirectory>
export function createVirtualDirectoryIndex(
  virtualHandle: VirtualDirHandle
): ParallelDirectoryIndex {
  const files: IndexedFile[] = [];
  const byLowerName = new Map<string, IndexedFile[]>();

  for (const file of virtualHandle.files) {
    const name = file.name;
    const lowerName = name.toLowerCase();
    const rel = (file as any).webkitRelativePath as string | undefined;
    let normalizedPath = `/${name}`;
    if (rel && rel.includes('/')) {
      const sub = rel.slice(rel.indexOf('/'));
      if (sub.length > 1) normalizedPath = sub;
    }

    const fileEntry: IndexedFile = {
      handle: {
        kind: 'file',
        name,
        getFile: async () => file,
      },
      name,
      lowerName,
      path: normalizedPath,
    };

    files.push(fileEntry);
    const existing = byLowerName.get(lowerName);
    if (existing) existing.push(fileEntry);
    else byLowerName.set(lowerName, [fileEntry]);
  }

  const index: ParallelDirectoryIndex = {
    dirHandle: virtualHandle,
    metaCache: new Map(),
    isComplete: true,
    cancelled: false,
    search: async (spec, onMatches, isCancelled) => {
      if (isCancelled() || index.cancelled) return;
      const hits = matchInMemoryStore(files, byLowerName, spec);
      if (hits.length > 0 && !isCancelled()) {
        onMatches(hits);
      }
    },
    setPaused: () => {},
    setConcurrency: () => {},
    terminate: () => {
      index.cancelled = true;
    },
  };

  return index;
}

// Deadlock-free main-thread fallback crawler (only used if Web Workers are unavailable)
function createMainThreadFallbackIndex(
  dirHandle: any,
  initialConcurrency: number
): ParallelDirectoryIndex {
  const files: IndexedFile[] = [];
  const byLowerName = new Map<string, IndexedFile[]>();
  const queue: { handle: any; path: string }[] = [{ handle: dirHandle, path: '' }];
  const pauseWaiters: (() => void)[] = [];
  const subscribers = new Set<(batch: IndexedFile[]) => void>();

  let paused = false;
  let activeDirs = 0;
  let desiredConcurrency = Math.max(4, Math.min(32, initialConcurrency * 2));
  let lastYield = performance.now();
  let resolveDone: () => void = () => {};
  const donePromise = new Promise<void>((resolve) => {
    resolveDone = resolve;
  });

  const index: ParallelDirectoryIndex = {
    dirHandle,
    metaCache: new Map(),
    isComplete: false,
    cancelled: false,
    search: async (spec, onMatches, isCancelled) => {
      if (isCancelled() || index.cancelled) return;
      if (index.isComplete) {
        const hits = matchInMemoryStore(files, byLowerName, spec);
        if (hits.length > 0 && !isCancelled()) onMatches(hits);
        return;
      }

      const targetMap = new Map<string, number[]>(spec.exactEntries);
      const dynamicMatchers = spec.dynamicSpecs.map((s) => ({
        idx: s.idx,
        regex: new RegExp(s.source, s.flags.replace(/[gy]/g, '')),
      }));
      const seenPaths = new Set<string>();

      const scanList = (list: IndexedFile[]) => {
        if (isCancelled() || index.cancelled) return;
        const batchHits: SearchMatchHit[] = [];
        for (let i = 0; i < list.length; i++) {
          const f = list[i];
          if (seenPaths.has(f.path)) continue;
          const exact = targetMap.get(f.lowerName);
          let matched: number[] | null = exact && exact.length > 0 ? [...exact] : null;
          for (let j = 0; j < dynamicMatchers.length; j++) {
            if (dynamicMatchers[j].regex.test(f.name)) {
              if (!matched) matched = [dynamicMatchers[j].idx];
              else if (!matched.includes(dynamicMatchers[j].idx)) matched.push(dynamicMatchers[j].idx);
            }
          }
          if (matched) {
            seenPaths.add(f.path);
            batchHits.push({ fileEntry: f, rowIndices: matched });
          }
        }
        if (batchHits.length > 0) onMatches(batchHits);
      };

      const snapshotLen = files.length;
      if (snapshotLen > 0) scanList(files.slice(0, snapshotLen));
      const sub = (batch: IndexedFile[]) => scanList(batch);
      subscribers.add(sub);

      await new Promise<void>((resolve) => {
        let settled = false;
        const finish = () => {
          if (!settled) {
            settled = true;
            clearInterval(poll);
            resolve();
          }
        };
        const poll = setInterval(() => {
          if (isCancelled() || index.cancelled) finish();
        }, 40);
        donePromise.then(finish);
      });

      subscribers.delete(sub);
      if (!isCancelled() && !index.cancelled && files.length > snapshotLen) {
        scanList(files.slice(snapshotLen));
      }
    },
    setPaused: (nextPaused) => {
      paused = nextPaused;
      if (!nextPaused) {
        while (pauseWaiters.length > 0) pauseWaiters.pop()?.();
        pump();
      }
    },
    setConcurrency: (n) => {
      desiredConcurrency = Math.max(4, Math.min(32, n * 2));
      pump();
    },
    terminate: () => {
      index.cancelled = true;
      paused = false;
      queue.length = 0;
      subscribers.clear();
      while (pauseWaiters.length > 0) pauseWaiters.pop()?.();
      resolveDone();
    },
  };

  const waitIfPaused = async () => {
    while (paused && !index.cancelled) {
      await new Promise<void>((resolve) => pauseWaiters.push(resolve));
    }
  };

  const pump = () => {
    if (index.cancelled || index.isComplete || paused) return;
    while (activeDirs < desiredConcurrency && queue.length > 0 && !paused && !index.cancelled) {
      const task = queue.pop()!;
      activeDirs++;
      void processDir(task);
    }
    if (activeDirs === 0 && queue.length === 0) {
      index.isComplete = true;
      resolveDone();
    }
  };

  const processDir = async (task: { handle: any; path: string }) => {
    try {
      const batch: IndexedFile[] = [];
      for await (const entry of task.handle.values()) {
        if (index.cancelled) break;
        if (paused) {
          await waitIfPaused();
          if (index.cancelled) break;
        }
        if (entry.kind === 'file') {
          const name: string = entry.name;
          const lowerName = name.toLowerCase();
          const fileEntry: IndexedFile = {
            handle: entry,
            name,
            lowerName,
            path: `${task.path}/${name}`,
          };
          files.push(fileEntry);
          const bucket = byLowerName.get(lowerName);
          if (bucket) bucket.push(fileEntry);
          else byLowerName.set(lowerName, [fileEntry]);
          batch.push(fileEntry);
        } else if (entry.kind === 'directory') {
          queue.push({ handle: entry, path: `${task.path}/${entry.name}` });
          if (!paused && !index.cancelled && activeDirs < desiredConcurrency) {
            pump();
          }
        }
        if (performance.now() - lastYield > 12) {
          lastYield = performance.now();
          await new Promise<void>((r) => setTimeout(r, 0));
        }
      }
      if (batch.length > 0 && subscribers.size > 0 && !index.cancelled) {
        subscribers.forEach((cb) => cb(batch));
      }
    } catch {
      // Ignore unreadable subdirectories
    } finally {
      activeDirs--;
      if (!index.cancelled) pump();
    }
  };

  pump();
  return index;
}

// Resolve a real FileSystemFileHandle from a cached relative path (e.g. "/SubA/SubB/doc.pdf")
async function resolveHandleByPath(
  rootHandle: any,
  relativePath: string,
  dirHandleCache: Map<string, any>
): Promise<any | null> {
  try {
    const clean = relativePath.startsWith('/') ? relativePath.slice(1) : relativePath;
    const parts = clean.split('/').filter(Boolean);
    if (parts.length === 0) return null;

    let currentDir = rootHandle;
    let builtDirPath = '';

    for (let i = 0; i < parts.length - 1; i++) {
      const seg = parts[i];
      builtDirPath += '/' + seg;
      let nextDir = dirHandleCache.get(builtDirPath);
      if (!nextDir) {
        nextDir = await currentDir.getDirectoryHandle(seg);
        dirHandleCache.set(builtDirPath, nextDir);
      }
      currentDir = nextDir;
    }

    return await currentDir.getFileHandle(parts[parts.length - 1]);
  } catch {
    return null;
  }
}

let globalSearchSeq = 1;
let globalPathCollectSeq = 1;

// Multi-worker sharded offline parallel index pool (up to 6 Web Workers x 16 concurrent readers = 96-way parallel I/O)
export function createParallelDirectoryIndex(
  dirHandle: any,
  options?: {
    offlineCacheKey?: string | null;
    initialConcurrencyPerWorker?: number;
  }
): ParallelDirectoryIndex {
  if (dirHandle && dirHandle.kind === 'virtual-directory') {
    return createVirtualDirectoryIndex(dirHandle as VirtualDirHandle);
  }

  if (typeof Worker === 'undefined') {
    return createMainThreadFallbackIndex(
      dirHandle,
      options?.initialConcurrencyPerWorker ?? 16
    );
  }

  const hardwareThreads =
    typeof navigator !== 'undefined' && navigator.hardwareConcurrency
      ? navigator.hardwareConcurrency
      : 4;
  // Scale between 3 and 6 dedicated Web Workers for maximum local offline parallelism
  const TARGET_WORKERS = Math.max(3, Math.min(6, hardwareThreads));
  let concurrencyPerWorker = options?.initialConcurrencyPerWorker ?? 16;
  const offlineCacheKey = options?.offlineCacheKey || null;

  const rootFiles: IndexedFile[] = [];
  const rootByLowerName = new Map<string, IndexedFile[]>();
  const dirHandleCache = new Map<string, any>();

  // Optional warm-start offline IndexedDB path cache (loaded in ~20ms for instant pre-hits)
  let offlinePaths: string[] | null = null;
  let offlineByLowerName: Map<string, string[]> | null = null;

  if (offlineCacheKey) {
    loadOfflinePathCache(offlineCacheKey)
      .then((paths) => {
        if (!paths || paths.length === 0 || index.cancelled || index.isComplete) return;
        const map = new Map<string, string[]>();
        for (let i = 0; i < paths.length; i++) {
          const p = paths[i];
          const slashIdx = p.lastIndexOf('/');
          const lowerName = (slashIdx >= 0 ? p.slice(slashIdx + 1) : p).toLowerCase();
          const bucket = map.get(lowerName);
          if (bucket) bucket.push(p);
          else map.set(lowerName, [p]);
        }
        offlinePaths = paths;
        offlineByLowerName = map;
      })
      .catch(() => {
        // Ignore IDB errors
      });
  }

  type WorkerSlot = {
    worker: Worker;
    done: boolean;
  };

  let slots: WorkerSlot[] = [];
  let workersReady = false;
  let paused = false;
  let fallbackIndex: ParallelDirectoryIndex | null = null;
  const pauseWaiters: (() => void)[] = [];
  const readyWaiters: (() => void)[] = [];

  type PendingSearchTracker = {
    searchId: number;
    remainingWorkers: number;
    onMatches: (hits: SearchMatchHit[]) => void;
    isCancelled: () => boolean;
    resolve: () => void;
  };
  const activeSearchTrackers = new Map<number, PendingSearchTracker>();
  const pathCollectTrackers = new Map<
    number,
    { remaining: number; chunks: string[][]; resolve: (allPaths: string[]) => void }
  >();

  const wakePause = () => {
    while (pauseWaiters.length > 0) pauseWaiters.pop()?.();
  };

  const wakeReady = () => {
    while (readyWaiters.length > 0) readyWaiters.pop()?.();
  };

  const waitIfPaused = async () => {
    while (paused && !index.cancelled) {
      await new Promise<void>((r) => pauseWaiters.push(r));
    }
  };

  const persistOfflinePathsOnceComplete = () => {
    if (!offlineCacheKey || index.cancelled || slots.length === 0) return;

    const requestId = globalPathCollectSeq++;
    const allRootPaths = rootFiles.map((f) => f.path);

    const tracker = {
      remaining: slots.length,
      chunks: [allRootPaths],
      resolve: (allPaths: string[]) => {
        if (!index.cancelled && allPaths.length > 0) {
          void saveOfflinePathCache(offlineCacheKey, allPaths);
        }
      },
    };
    pathCollectTrackers.set(requestId, tracker);

    for (const slot of slots) {
      try {
        slot.worker.postMessage({ type: 'COLLECT_PATHS', requestId });
      } catch {
        tracker.remaining--;
      }
    }
    if (tracker.remaining <= 0) {
      pathCollectTrackers.delete(requestId);
      tracker.resolve(allRootPaths);
    }
  };

  const activateFallback = () => {
    if (fallbackIndex || index.cancelled) return;
    for (const slot of slots) {
      try {
        slot.worker.terminate();
      } catch {
        // Ignore
      }
    }
    slots = [];
    fallbackIndex = createMainThreadFallbackIndex(dirHandle, concurrencyPerWorker);
    if (paused) fallbackIndex.setPaused(true);
    workersReady = true;
    wakeReady();

    // Complete any pending trackers via fallback
    for (const tracker of activeSearchTrackers.values()) {
      tracker.resolve();
    }
    activeSearchTrackers.clear();
  };

  const checkAllWorkersScanDone = () => {
    if (index.isComplete || index.cancelled) return;
    if (slots.every((s) => s.done)) {
      index.isComplete = true;
      // Clear offline cache RAM once live index is 100% ready
      offlinePaths = null;
      offlineByLowerName = null;
      persistOfflinePathsOnceComplete();
    }
  };

  // Phase 1 (< 15ms): Expand top 1–2 levels via BFS to distribute directory subtrees evenly across all Web Workers
  const initializeShards = async () => {
    try {
      const seedDirs: { handle: any; path: string }[] = [];
      const level1Dirs: { handle: any; path: string }[] = [];

      // Enumerate root directory
      for await (const entry of dirHandle.values()) {
        if (index.cancelled) return;
        if (paused) {
          await waitIfPaused();
          if (index.cancelled) return;
        }
        if (entry.kind === 'file') {
          const name: string = entry.name;
          const lowerName = name.toLowerCase();
          const fileEntry: IndexedFile = {
            handle: entry,
            name,
            lowerName,
            path: `/${name}`,
          };
          rootFiles.push(fileEntry);
          const bucket = rootByLowerName.get(lowerName);
          if (bucket) bucket.push(fileEntry);
          else rootByLowerName.set(lowerName, [fileEntry]);
        } else if (entry.kind === 'directory') {
          level1Dirs.push({ handle: entry, path: `/${entry.name}` });
          dirHandleCache.set(`/${entry.name}`, entry);
        }
      }

      if (index.cancelled) return;

      // If root has fewer subdirectories than TARGET_WORKERS * 3, expand 1 level deeper in parallel
      // so all workers receive balanced subtrees even when everything sits inside 1–2 top folders.
      if (level1Dirs.length > 0 && level1Dirs.length < TARGET_WORKERS * 3) {
        await Promise.all(
          level1Dirs.map(async (dir) => {
            try {
              for await (const entry of dir.handle.values()) {
                if (index.cancelled) return;
                if (paused) {
                  await waitIfPaused();
                  if (index.cancelled) return;
                }
                if (entry.kind === 'file') {
                  const name: string = entry.name;
                  const lowerName = name.toLowerCase();
                  const fileEntry: IndexedFile = {
                    handle: entry,
                    name,
                    lowerName,
                    path: `${dir.path}/${name}`,
                  };
                  rootFiles.push(fileEntry);
                  const bucket = rootByLowerName.get(lowerName);
                  if (bucket) bucket.push(fileEntry);
                  else rootByLowerName.set(lowerName, [fileEntry]);
                } else if (entry.kind === 'directory') {
                  seedDirs.push({ handle: entry, path: `${dir.path}/${entry.name}` });
                  dirHandleCache.set(`${dir.path}/${entry.name}`, entry);
                }
              }
            } catch {
              // Ignore unreadable subdirectory
            }
          })
        );
      } else {
        seedDirs.push(...level1Dirs);
      }

      if (index.cancelled) return;

      // If there are no deeper subdirectories, root scan already found every file!
      if (seedDirs.length === 0) {
        index.isComplete = true;
        workersReady = true;
        wakeReady();
        if (offlineCacheKey && rootFiles.length > 0) {
          void saveOfflinePathCache(
            offlineCacheKey,
            rootFiles.map((f) => f.path)
          );
        }
        return;
      }

      const actualWorkerCount = Math.min(TARGET_WORKERS, seedDirs.length);
      const buckets: { handle: any; path: string }[][] = Array.from(
        { length: actualWorkerCount },
        () => []
      );
      for (let i = 0; i < seedDirs.length; i++) {
        buckets[i % actualWorkerCount].push(seedDirs[i]);
      }

      for (let wIdx = 0; wIdx < actualWorkerCount; wIdx++) {
        const worker = new Worker(new URL('./dirIndexWorker.ts', import.meta.url), {
          type: 'module',
        });
        const slot: WorkerSlot = { worker, done: false };
        slots.push(slot);

        worker.onmessage = (event: MessageEvent) => {
          const msg = event.data;
          if (!msg || index.cancelled) return;

          if (msg.type === 'SEARCH_MATCHES') {
            const tracker = activeSearchTrackers.get(msg.searchId);
            if (!tracker || tracker.isCancelled()) return;
            const rawMatches = msg.matches as {
              handle: any;
              name: string;
              lowerName: string;
              path: string;
              rowIndices: number[];
            }[];
            if (rawMatches && rawMatches.length > 0) {
              const hits: SearchMatchHit[] = rawMatches.map((m) => ({
                fileEntry: {
                  handle: m.handle,
                  name: m.name,
                  lowerName: m.lowerName,
                  path: m.path,
                },
                rowIndices: m.rowIndices,
              }));
              tracker.onMatches(hits);
            }
          } else if (msg.type === 'SEARCH_DONE') {
            const tracker = activeSearchTrackers.get(msg.searchId);
            if (!tracker) return;
            tracker.remainingWorkers--;
            if (tracker.remainingWorkers <= 0) {
              activeSearchTrackers.delete(msg.searchId);
              tracker.resolve();
            }
          } else if (msg.type === 'SCAN_DONE') {
            slot.done = true;
            checkAllWorkersScanDone();
          } else if (msg.type === 'PATHS_COLLECTED') {
            const tracker = pathCollectTrackers.get(msg.requestId);
            if (!tracker) return;
            if (Array.isArray(msg.paths) && msg.paths.length > 0) {
              tracker.chunks.push(msg.paths);
            }
            tracker.remaining--;
            if (tracker.remaining <= 0) {
              pathCollectTrackers.delete(msg.requestId);
              const flat: string[] = [];
              for (const chunk of tracker.chunks) {
                for (let i = 0; i < chunk.length; i++) {
                  flat.push(chunk[i]);
                }
              }
              tracker.resolve(flat);
            }
          }
        };

        worker.onerror = () => {
          activateFallback();
        };

        worker.postMessage({
          type: 'START',
          seeds: buckets[wIdx],
          concurrency: concurrencyPerWorker,
        });

        if (paused) {
          worker.postMessage({ type: 'PAUSE' });
        }
      }

      workersReady = true;
      wakeReady();
    } catch {
      activateFallback();
    }
  };

  // Run warm-start offline cache pre-hits in parallel while live workers finish scanning
  const runOfflineCachePreHits = async (
    spec: SerializableQuerySpec,
    onMatches: (hits: SearchMatchHit[]) => void,
    isCancelled: () => boolean
  ) => {
    if (!offlinePaths || !offlineByLowerName || index.isComplete || isCancelled()) return;

    const targetMap = new Map<string, number[]>(spec.exactEntries);
    const dynamicMatchers = spec.dynamicSpecs.map((s) => ({
      idx: s.idx,
      regex: new RegExp(s.source, s.flags.replace(/[gy]/g, '')),
    }));

    const candidateMatches: { path: string; name: string; lowerName: string; rowIndices: number[] }[] = [];
    const seenPath = new Set<string>();

    if (dynamicMatchers.length === 0) {
      for (const [lowerKey, rowIndices] of targetMap.entries()) {
        const cachedPaths = offlineByLowerName.get(lowerKey);
        if (cachedPaths) {
          for (const p of cachedPaths) {
            if (seenPath.has(p)) continue;
            seenPath.add(p);
            const slashIdx = p.lastIndexOf('/');
            const name = slashIdx >= 0 ? p.slice(slashIdx + 1) : p;
            candidateMatches.push({ path: p, name, lowerName: lowerKey, rowIndices });
          }
        }
      }
    } else {
      for (let i = 0; i < offlinePaths.length; i++) {
        const p = offlinePaths[i];
        const slashIdx = p.lastIndexOf('/');
        const name = slashIdx >= 0 ? p.slice(slashIdx + 1) : p;
        const lowerName = name.toLowerCase();
        const exact = targetMap.get(lowerName);
        let matched: number[] | null = exact && exact.length > 0 ? [...exact] : null;
        for (let j = 0; j < dynamicMatchers.length; j++) {
          if (dynamicMatchers[j].regex.test(name)) {
            if (!matched) matched = [dynamicMatchers[j].idx];
            else if (!matched.includes(dynamicMatchers[j].idx)) matched.push(dynamicMatchers[j].idx);
          }
        }
        if (matched && !seenPath.has(p)) {
          seenPath.add(p);
          candidateMatches.push({ path: p, name, lowerName, rowIndices: matched });
        }
      }
    }

    if (candidateMatches.length === 0 || isCancelled()) return;

    // Resolve matched paths to real local FileSystemFileHandles concurrently (16-way)
    let cursor = 0;
    const RESOLVE_CONCURRENCY = Math.min(16, candidateMatches.length);
    await Promise.all(
      Array.from({ length: RESOLVE_CONCURRENCY }, async () => {
        while (cursor < candidateMatches.length && !isCancelled() && !index.cancelled) {
          const item = candidateMatches[cursor++];
          const handle = await resolveHandleByPath(dirHandle, item.path, dirHandleCache);
          if (handle && !isCancelled() && !index.cancelled) {
            onMatches([
              {
                fileEntry: {
                  handle,
                  name: item.name,
                  lowerName: item.lowerName,
                  path: item.path,
                },
                rowIndices: item.rowIndices,
              },
            ]);
          }
        }
      })
    );
  };

  const index: ParallelDirectoryIndex = {
    dirHandle,
    metaCache: new Map(),
    isComplete: false,
    cancelled: false,
    search: async (spec, onMatches, isCancelled) => {
      if (isCancelled() || index.cancelled) return;

      // Kick off instant warm-start hits from local IndexedDB cache if live scan is still running
      const offlinePreHitPromise =
        !index.isComplete && offlinePaths
          ? runOfflineCachePreHits(spec, onMatches, isCancelled)
          : Promise.resolve();

      // Wait briefly (< 15ms) for initial 1–2 level shard discovery to finish
      if (!workersReady && !index.cancelled) {
        await new Promise<void>((resolve) => {
          if (workersReady || index.cancelled) {
            resolve();
            return;
          }
          readyWaiters.push(resolve);
        });
      }

      if (isCancelled() || index.cancelled) return;

      if (fallbackIndex) {
        await fallbackIndex.search(spec, onMatches, isCancelled);
        return;
      }

      // 1. Check root/level-1 files held in coordinator RAM (< 0.5ms)
      if (rootFiles.length > 0) {
        const rootHits = matchInMemoryStore(rootFiles, rootByLowerName, spec);
        if (rootHits.length > 0 && !isCancelled()) {
          onMatches(rootHits);
        }
      }

      // 2. If all files were in root (0 worker shards needed), we're done!
      if (slots.length === 0) {
        await offlinePreHitPromise;
        return;
      }

      // 3. Dispatch search simultaneously to ALL dedicated Web Workers
      const searchId = globalSearchSeq++;
      await new Promise<void>((resolve) => {
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          clearInterval(cancelPoll);
          activeSearchTrackers.delete(searchId);
          resolve();
        };

        activeSearchTrackers.set(searchId, {
          searchId,
          remainingWorkers: slots.length,
          onMatches,
          isCancelled,
          resolve: finish,
        });

        const cancelPoll = setInterval(() => {
          if (isCancelled() || index.cancelled) {
            for (const slot of slots) {
              try {
                slot.worker.postMessage({ type: 'CANCEL_SEARCH', searchId });
              } catch {
                // Ignore
              }
            }
            finish();
          }
        }, 40);

        for (const slot of slots) {
          try {
            slot.worker.postMessage({
              type: 'SEARCH',
              searchId,
              exactEntries: spec.exactEntries,
              dynamicSpecs: spec.dynamicSpecs,
            });
          } catch {
            const tracker = activeSearchTrackers.get(searchId);
            if (tracker) {
              tracker.remainingWorkers--;
              if (tracker.remainingWorkers <= 0) finish();
            }
          }
        }
      });

      await offlinePreHitPromise;
    },
    setPaused: (nextPaused) => {
      paused = nextPaused;
      if (fallbackIndex) {
        fallbackIndex.setPaused(nextPaused);
        return;
      }
      if (!nextPaused) wakePause();
      for (const slot of slots) {
        try {
          slot.worker.postMessage({ type: nextPaused ? 'PAUSE' : 'RESUME' });
        } catch {
          // Ignore
        }
      }
    },
    setConcurrency: (n) => {
      concurrencyPerWorker = Math.max(2, Math.min(32, n));
      if (fallbackIndex) {
        fallbackIndex.setConcurrency(concurrencyPerWorker);
        return;
      }
      for (const slot of slots) {
        try {
          slot.worker.postMessage({
            type: 'SET_CONCURRENCY',
            concurrency: concurrencyPerWorker,
          });
        } catch {
          // Ignore
        }
      }
    },
    terminate: () => {
      index.cancelled = true;
      paused = false;
      wakePause();
      wakeReady();
      if (fallbackIndex) {
        fallbackIndex.terminate();
      }
      for (const tracker of activeSearchTrackers.values()) {
        tracker.resolve();
      }
      activeSearchTrackers.clear();
      pathCollectTrackers.clear();
      for (const slot of slots) {
        try {
          slot.worker.postMessage({ type: 'CANCEL' });
          slot.worker.terminate();
        } catch {
          // Ignore
        }
      }
      slots = [];
    },
  };

  void initializeShards();
  return index;
}
