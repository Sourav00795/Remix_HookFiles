/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useRef, useCallback, useEffect } from 'react';
import {
  FolderOpen, ClipboardPaste, Search, Play, Moon, Sun, Zap,
  Undo2, Redo2, Trash2, Eye, ExternalLink, ChevronDown, ChevronUp, X,
  ArrowUpDown, Filter, XCircle, Info, Edit2, Check, GripVertical, Plus,
  CheckCircle2, Loader2, Layers, Copy, Printer, Archive, Download, FileText,
  Clock, AlertCircle, RefreshCw
} from 'lucide-react';
import { PDFDocument } from 'pdf-lib';
import JSZip from 'jszip';
import { saveAs } from 'file-saver';
import { motion, AnimatePresence } from 'motion/react';
import {
  RecentFolderEntry,
  MultiTabMessage,
  getTabIdentity,
  loadRecentFolders,
  saveRecentFolder,
  removeRecentFolder,
  verifyFolderPermission,
  createMultiTabChannel,
} from './folderStore';
import {
  IndexedFile,
  CachedFileMeta,
  VirtualDirHandle,
  ParallelDirectoryIndex,
  SearchMatchHit,
  compileSerializableQuery,
  createVirtualDirectoryIndex,
  createParallelDirectoryIndex,
} from './parallelIndexPool';

const EXTENSIONS = [
  ".pdf", ".dwg", ".dxf", ".xls", ".xlsx", ".csv", ".doc", ".docx",
  ".sldprt", ".sldasm", ".slddrw", ".prt", ".asm", ".drw", ".step", ".stp"
];

const THEMES = ['light', 'dark', 'neon'] as const;
type Theme = typeof THEMES[number];

type MatchData = {
  handle: any;
  path: string;
  lastModified: number;
  size: number;
};

type ResultRow = {
  id: number;
  query: string;
  status: 'Searching...' | 'Found' | 'File Not Found';
  duplicates: number;
  matches: MatchData[];
  sheetSize: string;
  foundInSecondary?: boolean;
  secondaryFolderName?: string;
};

// Cohesive 3-theme design token helper
const getStyles = (
  theme: Theme,
  type:
    | 'bg'
    | 'header'
    | 'panel'
    | 'panelSubtle'
    | 'divider'
    | 'text'
    | 'textMuted'
    | 'btn'
    | 'btnPrimary'
    | 'input'
    | 'tableBorder'
    | 'th'
    | 'theadBg'
) => {
  if (theme === 'neon') {
    switch (type) {
      case 'bg':
        return 'bg-drafting-neon text-cyan-50';
      case 'header':
        return 'bg-[#05080f]/85 border-cyan-400/20 text-cyan-50';
      case 'panel':
        return 'bg-[#0a101d]/95 border border-cyan-400/25 shadow-[0_0_32px_-12px_rgba(34,211,238,0.22)] rounded-2xl';
      case 'panelSubtle':
        return 'bg-[#070c16]/90';
      case 'divider':
        return 'border-cyan-400/15';
      case 'text':
        return 'text-cyan-50';
      case 'textMuted':
        return 'text-cyan-200/60';
      case 'btn':
        return 'bg-cyan-950/35 border border-cyan-400/25 text-cyan-200 hover:bg-cyan-400/15 hover:border-cyan-300/60 hover:text-cyan-50 transition-all duration-150 rounded-xl';
      case 'btnPrimary':
        return 'bg-cyan-400 text-[#041017] border border-cyan-300 hover:bg-cyan-300 shadow-[0_0_24px_-4px_rgba(34,211,238,0.55)] transition-all duration-150 rounded-xl font-semibold';
      case 'input':
        return 'bg-[#05080f] border border-cyan-400/20 text-cyan-50 placeholder-cyan-300/35 focus:outline-none focus:border-cyan-300 focus:ring-2 focus:ring-cyan-400/20 transition-all duration-150 rounded-xl';
      case 'tableBorder':
        return 'border-b border-cyan-400/12';
      case 'th':
        return 'text-cyan-200/70 font-medium text-xs tracking-wide text-left select-none';
      case 'theadBg':
        return 'bg-cyan-950/30 border-b border-cyan-400/20';
    }
  }
  if (theme === 'dark') {
    switch (type) {
      case 'bg':
        return 'bg-drafting-dark text-zinc-100';
      case 'header':
        return 'bg-[#090b0f]/85 border-white/[0.08] text-zinc-100';
      case 'panel':
        return 'bg-[#12151c] border border-white/[0.08] shadow-[0_12px_40px_-16px_rgba(0,0,0,0.65)] rounded-2xl';
      case 'panelSubtle':
        return 'bg-[#0d1016]';
      case 'divider':
        return 'border-white/[0.07]';
      case 'text':
        return 'text-zinc-100 tracking-[0.005em]';
      case 'textMuted':
        return 'text-zinc-400';
      case 'btn':
        return 'bg-white/[0.04] border border-white/[0.09] text-zinc-200 hover:bg-white/[0.09] hover:border-white/[0.16] hover:text-white transition-all duration-150 rounded-xl';
      case 'btnPrimary':
        return 'bg-[#e0b84c] text-[#090b0f] border border-[#f0cf70]/40 hover:bg-[#ebc65f] shadow-[0_8px_24px_-8px_rgba(224,184,76,0.4)] transition-all duration-150 rounded-xl font-semibold';
      case 'input':
        return 'bg-[#0b0e14] border border-white/[0.08] text-zinc-100 placeholder-zinc-500 focus:bg-[#0d1118] focus:outline-none focus:border-[#e0b84c]/60 focus:ring-2 focus:ring-[#e0b84c]/20 transition-all duration-150 rounded-xl';
      case 'tableBorder':
        return 'border-b border-white/[0.06]';
      case 'th':
        return 'text-zinc-400 font-medium text-xs tracking-wide text-left select-none';
      case 'theadBg':
        return 'bg-white/[0.025] border-b border-white/[0.08]';
    }
  }
  // Light mode — Crisp Architectural Vellum
  switch (type) {
    case 'bg':
      return 'bg-drafting-light text-slate-900';
    case 'header':
      return 'bg-white/85 border-slate-200/80 text-slate-900';
    case 'panel':
      return 'bg-white border border-slate-200/90 shadow-[0_1px_2px_rgba(15,23,42,0.04),0_12px_32px_-16px_rgba(15,23,42,0.08)] rounded-2xl';
    case 'panelSubtle':
      return 'bg-slate-50/80';
    case 'divider':
      return 'border-slate-200/80';
    case 'text':
      return 'text-slate-900';
    case 'textMuted':
      return 'text-slate-500';
    case 'btn':
      return 'bg-white border border-slate-200/90 text-slate-700 hover:bg-slate-50 hover:border-slate-300 hover:text-slate-950 shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition-all duration-150 rounded-xl';
    case 'btnPrimary':
      return 'bg-slate-900 text-white border border-slate-900 hover:bg-slate-800 shadow-[0_8px_20px_-8px_rgba(15,23,42,0.45)] transition-all duration-150 rounded-xl font-semibold';
    case 'input':
      return 'bg-slate-50/75 border border-slate-200/90 text-slate-900 placeholder-slate-400 focus:bg-white focus:outline-none focus:border-blue-600/70 focus:ring-2 focus:ring-blue-600/15 transition-all duration-150 rounded-xl';
    case 'tableBorder':
      return 'border-b border-slate-100';
    case 'th':
      return 'text-slate-500 font-medium text-xs tracking-wide text-left select-none';
    case 'theadBg':
      return 'bg-slate-50/90 border-b border-slate-200/80';
  }
};

const ISO_SHEET_SIZES = [
  { name: 'A0', w: 2384, h: 3370 },
  { name: 'A1', w: 1684, h: 2384 },
  { name: 'A2', w: 1191, h: 1684 },
  { name: 'A3', w: 842, h: 1191 },
  { name: 'A4', w: 595, h: 842 },
  { name: 'A5', w: 420, h: 595 },
] as const;

const PDF_MEDIABOX_REGEX =
  /\/MediaBox\s*\[\s*(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s*\]/;

const LATIN1_DECODER = new TextDecoder('latin1');

function matchClosestSheetSize(width: number, height: number): string {
  const maxDim = Math.max(width, height);
  const minDim = Math.min(width, height);

  let closestSize = 'A4';
  let minDiff = Infinity;
  for (const size of ISO_SHEET_SIZES) {
    const diff = Math.abs(maxDim - size.h) + Math.abs(minDim - size.w);
    if (diff < minDiff) {
      minDiff = diff;
      closestSize = size.name;
    }
  }

  if (minDiff > 200) return 'A4';
  return closestSize;
}

function parseMediaBoxFromText(text: string): string | null {
  const match = PDF_MEDIABOX_REGEX.exec(text);
  if (!match) return null;
  const x1 = parseFloat(match[1]);
  const y1 = parseFloat(match[2]);
  const x2 = parseFloat(match[3]);
  const y2 = parseFloat(match[4]);
  const width = Math.abs(x2 - x1);
  const height = Math.abs(y2 - y1);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 50 || height <= 50) {
    return null;
  }
  return matchClosestSheetSize(width, height);
}

// Fast PDF sheet size detection: reads only 64KB head/tail slices for /MediaBox (<0.3ms),
// falling back to full pdf-lib parsing only for compressed object-stream PDFs.
async function detectPdfSize(file: File): Promise<string> {
  try {
    const SLICE_BYTES = 65536;

    if (file.size <= SLICE_BYTES * 2) {
      const fullBuffer = await file.arrayBuffer();
      const fastSize = parseMediaBoxFromText(LATIN1_DECODER.decode(fullBuffer));
      if (fastSize) return fastSize;

      const pdfDoc = await PDFDocument.load(fullBuffer, {
        updateMetadata: false,
        ignoreEncryption: true,
      });
      const pages = pdfDoc.getPages();
      if (pages.length === 0) return 'A4';
      const { width, height } = pages[0].getSize();
      return matchClosestSheetSize(width, height);
    }

    const [headBuf, tailBuf] = await Promise.all([
      file.slice(0, SLICE_BYTES).arrayBuffer(),
      file.slice(file.size - SLICE_BYTES, file.size).arrayBuffer(),
    ]);

    const headSize = parseMediaBoxFromText(LATIN1_DECODER.decode(headBuf));
    if (headSize) return headSize;

    const tailSize = parseMediaBoxFromText(LATIN1_DECODER.decode(tailBuf));
    if (tailSize) return tailSize;

    // Fallback for compressed object streams
    const arrayBuffer = await file.arrayBuffer();
    const pdfDoc = await PDFDocument.load(arrayBuffer, {
      updateMetadata: false,
      ignoreEncryption: true,
    });
    const pages = pdfDoc.getPages();
    if (pages.length === 0) return 'A4';
    const { width, height } = pages[0].getSize();
    return matchClosestSheetSize(width, height);
  } catch (err) {
    return 'A4';
  }
}

// Bounded concurrent worker pool preserving input order
async function runWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  if (items.length === 0) return [];
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  const workerCount = Math.min(limit, items.length);

  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (nextIndex < items.length) {
        const current = nextIndex++;
        results[current] = await worker(items[current], current);
      }
    })
  );

  return results;
}

async function fetchFileMetaFast(
  fileEntry: IndexedFile,
  index: ParallelDirectoryIndex
): Promise<CachedFileMeta> {
  const cached = index.metaCache.get(fileEntry.path);
  if (cached) return cached;

  let lastModified = 0;
  let size = 0;
  let sheetSize: string | null = null;
  try {
    const file = await fileEntry.handle.getFile();
    lastModified = file.lastModified;
    size = file.size;
    if (fileEntry.lowerName.endsWith('.pdf')) {
      sheetSize = await detectPdfSize(file);
    }
  } catch (err) {
    console.error('Failed to read file metadata for:', fileEntry.path, err);
  }

  const meta: CachedFileMeta = { lastModified, size, sheetSize };
  index.metaCache.set(fileEntry.path, meta);
  return meta;
}

const AnimatedDots = () => {
  const [dots, setDots] = useState('');
  useEffect(() => {
    const interval = setInterval(() => {
      setDots(prev => prev.length >= 3 ? '.' : prev + '.');
    }, 400);
    return () => clearInterval(interval);
  }, []);
  return <span className="inline-block w-4 text-left">{dots}</span>;
}

const SetPrimaryIcon = ({ size = 16, className = '' }) => (
  <svg 
    xmlns="http://www.w3.org/2000/svg" 
    width={size} 
    height={size} 
    viewBox="0 0 24 24" 
    fill="none" 
    stroke="currentColor" 
    strokeWidth="2.5" 
    strokeLinecap="round" 
    strokeLinejoin="round"
    className={className}
  >
    <rect x="2" y="2" width="8" height="8" rx="2.5" fill="currentColor" stroke="none" />
    <rect x="14" y="14" width="8" height="8" rx="2.5" fill="currentColor" stroke="none" />
    
    <path d="M16 3l-4 4 4 4" />
    <path d="M12 7h8a2 2 0 0 1 2 2v3" />

    <path d="M8 21l4-4-4-4" />
    <path d="M12 17H4a2 2 0 0 1-2-2v-3" />
  </svg>
);

const AnimatedLogo = ({ theme }: { theme: Theme }) => {
  const loopDuration = 3.2;

  // Lift Group (handles the bounce and the upward lift)
  const liftGroupAnimation = {
    y: [0, 0, 2, 0, -60, -120, -120],
    rotate: [0, 0, 0, 0, 2, 0, 0]
  };
  const liftGroupTransition = {
    duration: loopDuration,
    ease: "easeInOut",
    times: [0, 0.4, 0.43, 0.46, 0.55, 0.65, 1],
    repeat: Infinity,
  };

  // Hook Drop (relative to Lift Group)
  const hookDropAnimation = {
    y: [-120, 0, 0]
  };
  const hookDropTransition = {
    duration: loopDuration,
    ease: "easeInOut",
    times: [0, 0.16, 1],
    repeat: Infinity,
  };

  // Hook Swing (relative to Hook Drop)
  const hookSwingAnimation = {
    rotate: [0, 0, 5, -4, 2, -1, 0, 0]
  };
  const hookSwingTransition = {
    duration: loopDuration,
    ease: "easeInOut",
    times: [0, 0.16, 0.21, 0.26, 0.31, 0.35, 0.4, 1],
    repeat: Infinity,
  };

  // Hooked Folder Scale (the squash/stretch during catch)
  const hookedFolderAnimation = {
    scale: [1, 1, 0.98, 1, 1]
  };
  const hookedFolderTransition = {
    duration: loopDuration,
    ease: "easeInOut",
    times: [0, 0.4, 0.43, 0.46, 1],
    repeat: Infinity,
  };

  // Fresh Folder (appears after lift)
  const freshFolderAnimation = {
    scale: [0.95, 0.95, 0.95, 1, 1],
    opacity: [0, 0, 0, 1, 1]
  };
  const freshFolderTransition = {
    duration: loopDuration,
    ease: "easeOut",
    times: [0, 0.65, 0.651, 0.8, 1],
    repeat: Infinity,
  };

  // Pierce Hole Opacity
  const pierceOpacityAnimation = {
    opacity: [0, 0, 1, 1, 1]
  };
  const pierceOpacityTransition = {
    duration: loopDuration,
    ease: "easeInOut",
    times: [0, 0.4, 0.43, 0.65, 1],
    repeat: Infinity,
  };

  return (
    <svg width={38} height={38} viewBox="0 0 100 100" className={theme === 'neon' ? 'drop-shadow-[0_0_8px_rgba(34,211,238,0.45)]' : theme === 'dark' ? 'drop-shadow-[0_2px_6px_rgba(0,0,0,0.45)]' : 'drop-shadow-sm'}>
      <defs>
        <linearGradient id="folderBack" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#1e293b" />
          <stop offset="100%" stopColor="#020617" />
        </linearGradient>
        <linearGradient id="folderGlossy" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#334155" />
          <stop offset="20%" stopColor="#1e293b" />
          <stop offset="100%" stopColor="#0f172a" />
        </linearGradient>
        <linearGradient id="silverHook" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#f8fafc" />
          <stop offset="30%" stopColor="#cbd5e1" />
          <stop offset="50%" stopColor="#94a3b8" />
          <stop offset="80%" stopColor="#e2e8f0" />
          <stop offset="100%" stopColor="#64748b" />
        </linearGradient>
        <filter id="shadow">
          <feDropShadow dx="0" dy="2" stdDeviation="2" floodOpacity="0.4" />
        </filter>
        <filter id="innerGlow" x="-20%" y="-20%" width="140%" height="140%">
          <feGaussianBlur stdDeviation="2" result="blur" />
          <feComposite in2="SourceAlpha" operator="arithmetic" k2="-1" k3="1" result="shadowDiff" />
          <feFlood floodColor="white" floodOpacity="0.15" />
          <feComposite in2="shadowDiff" operator="in" />
          <feComposite in2="SourceGraphic" operator="over" />
        </filter>
        <clipPath id="pierceClip">
          <rect x="0" y="0" width="44" height="100" />
        </clipPath>
      </defs>

      {/* Fresh Folder (Fades in at the end) */}
      <motion.g animate={freshFolderAnimation} transition={freshFolderTransition} style={{ transformOrigin: '50px 50px' }}>
        <path d="M12,28 C12,26 14,24 16,24 L38,24 C39.5,24 41,25 42,26.5 L46,33 L84,33 C86,33 88,35 88,37 L88,80 C88,82 86,84 84,84 L12,84 Z" fill="url(#folderBack)" />
        <path d="M8,38 C8,36 10,34 12,34 L88,34 C90,34 92,36 92,38 L88,84 C88,86 86,88 84,88 L12,88 C10,88 8,86 8,84 Z" fill="url(#folderGlossy)" filter="url(#innerGlow)" stroke="#475569" strokeWidth="1.5" />
      </motion.g>

      {/* Lift Group (Handles the bounce and lift for both hook and folder) */}
      <motion.g animate={liftGroupAnimation} transition={liftGroupTransition} style={{ transformOrigin: '50px -100px' }}>
        
        {/* Hooked Folder Back Flap */}
        <motion.g animate={hookedFolderAnimation} transition={hookedFolderTransition} style={{ transformOrigin: '50px 50px' }}>
          <path d="M12,28 C12,26 14,24 16,24 L38,24 C39.5,24 41,25 42,26.5 L46,33 L84,33 C86,33 88,35 88,37 L88,80 C88,82 86,84 84,84 L12,84 Z" fill="url(#folderBack)" />
        </motion.g>

        {/* Hook Drop & Swing */}
        <motion.g animate={hookDropAnimation} transition={hookDropTransition}>
          <motion.g animate={hookSwingAnimation} transition={hookSwingTransition} style={{ transformOrigin: '50px -100px' }}>
            <line x1="50" y1="-100" x2="50" y2="12" stroke="#94a3b8" strokeWidth="1.5" />
            <circle cx="50" cy="16" r="4" fill="none" stroke="url(#silverHook)" strokeWidth="3" />
            <rect x="47" y="20" width="6" height="3" rx="1" fill="url(#silverHook)" />
            <rect x="47" y="24" width="6" height="3" rx="1" fill="url(#silverHook)" />
            <path d="M50,27 L50,60 C50,75 34,75 34,66 C34,60 38,57 42,61" fill="none" stroke="url(#silverHook)" strokeWidth="3.5" strokeLinecap="round" />
            <path d="M42,61 L38,64 L44,66 Z" fill="url(#silverHook)" />
          </motion.g>
        </motion.g>

        {/* Hooked Folder Front Flap */}
        <motion.g animate={hookedFolderAnimation} transition={hookedFolderTransition} style={{ transformOrigin: '50px 50px' }}>
          <path d="M8,38 C8,36 10,34 12,34 L88,34 C90,34 92,36 92,38 L88,84 C88,86 86,88 84,88 L12,88 C10,88 8,86 8,84 Z" fill="url(#folderGlossy)" filter="url(#innerGlow)" stroke="#475569" strokeWidth="1.5" />
          <motion.g animate={pierceOpacityAnimation} transition={pierceOpacityTransition}>
            <ellipse cx="44" cy="71" rx="4" ry="2" fill="#020617" opacity="0.6" transform="rotate(-15 44 71)" />
            <path d="M41,72 C43,70 45,70 47,71" fill="none" stroke="#1e293b" strokeWidth="1" />
          </motion.g>
        </motion.g>

        {/* Hook Pierce Front */}
        <motion.g animate={hookDropAnimation} transition={hookDropTransition}>
          <motion.g animate={hookSwingAnimation} transition={hookSwingTransition} style={{ transformOrigin: '50px -100px' }}>
            <motion.g animate={pierceOpacityAnimation} transition={pierceOpacityTransition} clipPath="url(#pierceClip)">
              <path d="M50,27 L50,60 C50,75 34,75 34,66 C34,60 38,57 42,61" fill="none" stroke="url(#silverHook)" strokeWidth="3.5" strokeLinecap="round" filter="url(#shadow)" />
              <path d="M42,61 L38,64 L44,66 Z" fill="url(#silverHook)" filter="url(#shadow)" />
            </motion.g>
          </motion.g>
        </motion.g>

      </motion.g>
    </svg>
  );
};


const ResultRowItem = React.memo(({
  row,
  theme,
  toggleExpand,
  expandedRows,
  handleDragStart,
  handleDragOver,
  handleDrop,
  handleDragEnd,
  draggedRowId,
  dragOverRowId,
  searchSingleRow,
  handleOpenPreview,
  handleOpenFile,
  setResults,
  handleSetPrimary,
  handleRemoveRow,
  selectedRows,
  toggleRowSelection
}: any) => {
  const [isEditing, setIsEditing] = useState(false);
  const [editingQuery, setEditingQuery] = useState(row.query);
  const holdTimerRef = useRef<any>(null);
  const isHoldingRef = useRef(false);

  const onPreviewPointerDown = (handle: any, e: any) => {
    isHoldingRef.current = false;
    e.currentTarget.setPointerCapture(e.pointerId);
    holdTimerRef.current = setTimeout(() => {
      isHoldingRef.current = true;
      handleOpenPreview(handle, true); // true indicates quick preview
    }, 200);
  };

  const onPreviewPointerUp = (handle: any, e: any) => {
    e.preventDefault();
    clearTimeout(holdTimerRef.current);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (!isHoldingRef.current) {
      handleOpenPreview(handle, false); // normal open
    } else {
      // dispatch a custom event to notify parent to close in case it didn't catch the bubble
      window.dispatchEvent(new CustomEvent('closeQuickPreview'));
    }
  };

  const startEditing = () => {
    setIsEditing(true);
    setEditingQuery(row.query);
  };

  const stopEditingAndSearch = () => {
    setIsEditing(false);
    if (editingQuery.trim() && editingQuery.trim() !== row.query) {
      searchSingleRow(row.id, editingQuery.trim());
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      stopEditingAndSearch();
    } else if (e.key === 'Escape') {
      setIsEditing(false);
      setEditingQuery(row.query);
    }
  };

  const isSelected = selectedRows?.has(row.id);
  const isSecondaryFound = Boolean(row.foundInSecondary && row.status === 'Found');

  const rowHoverBg = isSecondaryFound && !isSelected
    ? theme === 'neon'
      ? 'hover:bg-emerald-400/[0.13]'
      : theme === 'dark'
      ? 'hover:bg-emerald-500/[0.12]'
      : 'hover:bg-emerald-50/95'
    : theme === 'neon'
    ? 'hover:bg-cyan-400/[0.06]'
    : theme === 'dark'
    ? 'hover:bg-white/[0.03]'
    : 'hover:bg-slate-50/90';

  const rowSelectedBg =
    theme === 'neon'
      ? 'bg-cyan-400/[0.08]'
      : theme === 'dark'
      ? 'bg-[#e0b84c]/[0.06]'
      : 'bg-blue-50/50';

  const rowSecondaryBg =
    theme === 'neon'
      ? 'bg-emerald-400/[0.08] shadow-[inset_3px_0_0_rgba(52,211,153,0.65)]'
      : theme === 'dark'
      ? 'bg-emerald-500/[0.08] shadow-[inset_3px_0_0_rgba(52,211,153,0.55)]'
      : 'bg-emerald-50/65 shadow-[inset_3px_0_0_rgba(16,185,129,0.55)]';

  const rowSecondaryAccentOnly =
    theme === 'neon'
      ? 'shadow-[inset_3px_0_0_rgba(52,211,153,0.75)]'
      : theme === 'dark'
      ? 'shadow-[inset_3px_0_0_rgba(52,211,153,0.65)]'
      : 'shadow-[inset_3px_0_0_rgba(16,185,129,0.65)]';

  const actionIconBtn =
    theme === 'neon'
      ? 'h-8 w-8 rounded-lg border border-cyan-400/20 text-cyan-200/80 hover:border-cyan-300/60 hover:bg-cyan-400/15 hover:text-cyan-50'
      : theme === 'dark'
      ? 'h-8 w-8 rounded-lg border border-white/[0.07] text-zinc-400 hover:border-white/[0.16] hover:bg-white/[0.07] hover:text-zinc-100'
      : 'h-8 w-8 rounded-lg border border-slate-200/80 text-slate-500 hover:border-slate-300 hover:bg-slate-100/80 hover:text-slate-900';

  return (
    <React.Fragment>
      <motion.tr
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.15 }}
        draggable
        onDragStart={(e: any) => handleDragStart(e, row.id)}
        onDragOver={(e: any) => handleDragOver(e, row.id)}
        onDrop={(e: any) => handleDrop(e, row.id)}
        onDragEnd={handleDragEnd}
        className={`${getStyles(theme, 'tableBorder')} ${
          isSelected
            ? `${rowSelectedBg} ${isSecondaryFound ? rowSecondaryAccentOnly : ''}`
            : isSecondaryFound
            ? rowSecondaryBg
            : ''
        } ${rowHoverBg} transition-colors duration-150 ${
          draggedRowId === row.id ? 'opacity-40' : ''
        } ${
          dragOverRowId === row.id
            ? theme === 'neon'
              ? 'border-t-2 border-t-cyan-400'
              : theme === 'dark'
              ? 'border-t-2 border-t-[#e0b84c]'
              : 'border-t-2 border-t-blue-600'
            : ''
        }`}
      >
        <td className="py-3 pl-4 pr-1 w-8 cursor-grab active:cursor-grabbing">
          <GripVertical
            size={15}
            className={
              theme === 'neon'
                ? 'text-cyan-400/40 hover:text-cyan-300'
                : theme === 'dark'
                ? 'text-zinc-600 hover:text-zinc-300'
                : 'text-slate-300 hover:text-slate-500'
            }
          />
        </td>
        <td className="py-3 px-2 w-10">
          <input
            type="checkbox"
            checked={isSelected}
            onChange={() => toggleRowSelection(row.id)}
            aria-label={`Select ${row.query}`}
            className={`w-4 h-4 rounded cursor-pointer align-middle ${
              theme === 'neon'
                ? 'accent-cyan-400'
                : theme === 'dark'
                ? 'accent-[#e0b84c]'
                : 'accent-slate-900'
            }`}
          />
        </td>
        <td className="py-3 px-3 font-mono text-[13px] font-medium group max-w-[280px]">
          {isEditing ? (
            <div className="flex items-center gap-1.5">
              <input
                autoFocus
                value={editingQuery}
                onChange={(e) => setEditingQuery(e.target.value)}
                className={`px-2.5 py-1 w-full max-w-[220px] text-[13px] font-mono ${getStyles(theme, 'input')}`}
                onKeyDown={handleKeyDown}
              />
              <button
                onClick={stopEditingAndSearch}
                className={`p-1.5 rounded-lg transition-colors ${
                  theme === 'neon'
                    ? 'text-emerald-400 hover:bg-emerald-400/15'
                    : 'text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10'
                }`}
                title="Save & Search"
              >
                <Check size={16} />
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-2 min-w-0">
              <span className="truncate" title={row.query}>
                {row.query}
              </span>
              <button
                onClick={startEditing}
                className={`opacity-0 group-hover:opacity-100 focus:opacity-100 p-1 rounded-md transition-all shrink-0 ${
                  theme === 'neon'
                    ? 'text-cyan-300 hover:bg-cyan-400/15'
                    : theme === 'dark'
                    ? 'text-zinc-400 hover:text-[#e0b84c] hover:bg-white/5'
                    : 'text-slate-400 hover:text-blue-600 hover:bg-slate-100'
                }`}
                title="Rename drawing & search again"
              >
                <Edit2 size={13} />
              </button>
            </div>
          )}
        </td>
        <td className="py-3 px-3 whitespace-nowrap">
          {row.status === 'Found' && (
            <span
              title={
                isSecondaryFound && row.secondaryFolderName
                  ? `Found in /${row.secondaryFolderName}`
                  : undefined
              }
              className={`inline-flex items-center gap-1.5 text-[13px] font-medium ${
                theme === 'neon'
                  ? 'text-emerald-400'
                  : theme === 'dark'
                  ? 'text-emerald-400'
                  : 'text-emerald-700'
              }`}
            >
              <CheckCircle2 size={15} className="shrink-0" />
              <span>Found</span>
            </span>
          )}
          {row.status === 'File Not Found' && (
            <span
              className={`inline-flex items-center gap-1.5 text-[13px] font-medium ${
                theme === 'neon'
                  ? 'text-rose-400'
                  : theme === 'dark'
                  ? 'text-rose-400'
                  : 'text-rose-600'
              }`}
            >
              <XCircle size={15} className="shrink-0" />
              <span>Not Found</span>
            </span>
          )}
          {row.status === 'Searching...' && (
            <span
              className={`inline-flex items-center gap-1.5 text-[13px] font-medium ${
                theme === 'neon'
                  ? 'text-cyan-300'
                  : theme === 'dark'
                  ? 'text-[#e0b84c]'
                  : 'text-blue-600'
              }`}
            >
              <Loader2 size={15} className="shrink-0 animate-spin" />
              <span>Searching...</span>
            </span>
          )}
        </td>
        <td className="py-3 px-3">
          <select
            value={row.sheetSize || 'A4'}
            onChange={(e) => {
              setResults((prev: any[]) => {
                const next = [...prev];
                next[row.id] = { ...next[row.id], sheetSize: e.target.value };
                return next;
              });
            }}
            aria-label={`Sheet size for ${row.query}`}
            className={`h-8 px-2.5 text-xs font-mono font-medium rounded-lg cursor-pointer outline-none transition-colors ${
              theme === 'neon'
                ? 'bg-[#05080f] border border-cyan-400/25 text-cyan-100 focus:border-cyan-300'
                : theme === 'dark'
                ? 'bg-[#0b0e14] border border-white/[0.1] text-zinc-200 focus:border-[#e0b84c]/60'
                : 'bg-slate-50 border border-slate-200 text-slate-700 hover:border-slate-300 focus:border-blue-600'
            }`}
          >
            <option value="A0">A0</option>
            <option value="A1">A1</option>
            <option value="A2">A2</option>
            <option value="A3">A3</option>
            <option value="A4">A4</option>
            <option value="A5">A5</option>
          </select>
        </td>
        <td className={`py-3 px-3 font-mono text-xs tabular-nums whitespace-nowrap ${getStyles(theme, 'textMuted')}`}>
          {row.matches.length > 0 ? (
            <div className="flex items-center gap-2">
              <span className={getStyles(theme, 'text')}>
                {new Date(row.matches[0].lastModified).toLocaleDateString()}
              </span>
              <span className="opacity-65">
                {new Date(row.matches[0].lastModified).toLocaleTimeString([], {
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </span>
            </div>
          ) : (
            <span className="opacity-40">—</span>
          )}
        </td>
        <td className="py-3 px-3 text-center font-mono tabular-nums">
          {row.status === 'Searching...' ? (
            <span className="opacity-40">—</span>
          ) : (
            <div className="inline-flex items-center justify-center gap-1.5">
              <span
                className={`text-[13px] font-semibold ${
                  row.duplicates > 1
                    ? theme === 'neon'
                      ? 'text-fuchsia-400'
                      : theme === 'dark'
                      ? 'text-amber-400'
                      : 'text-amber-600'
                    : getStyles(theme, 'textMuted')
                }`}
              >
                {row.duplicates}
              </span>
              {row.duplicates > 1 && (
                <button
                  onClick={() => toggleExpand(row.id)}
                  className={`p-1 rounded-md transition-colors ${
                    theme === 'neon'
                      ? 'text-fuchsia-300 hover:bg-fuchsia-400/15'
                      : theme === 'dark'
                      ? 'text-amber-400 hover:bg-amber-400/10'
                      : 'text-amber-600 hover:bg-amber-50'
                  }`}
                  title="Expand Duplicates"
                >
                  {expandedRows.has(row.id) ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                </button>
              )}
            </div>
          )}
        </td>
        <td className="py-3 pl-3 pr-4">
          <div className="flex items-center justify-end gap-1.5">
            <button
              onPointerDown={(e) => {
                e.preventDefault();
                if (row.matches.length > 0 && row.status !== 'Searching...')
                  onPreviewPointerDown(row.matches[0].handle, e);
              }}
              onPointerUp={(e) => {
                if (row.matches.length > 0 && row.status !== 'Searching...')
                  onPreviewPointerUp(row.matches[0].handle, e);
              }}
              onPointerCancel={(e) => {
                if (row.matches.length > 0 && row.status !== 'Searching...')
                  onPreviewPointerUp(row.matches[0].handle, e);
              }}
              onPointerLeave={() => {
                clearTimeout(holdTimerRef.current);
              }}
              disabled={row.matches.length === 0 || row.status === 'Searching...'}
              title="Preview (Hold for quick peek)"
              className={`flex items-center justify-center transition-all duration-150 ${actionIconBtn} disabled:opacity-25 disabled:cursor-not-allowed select-none`}
            >
              <Eye size={15} />
            </button>
            <button
              onClick={() => row.matches.length > 0 && handleOpenFile(row.matches[0].handle)}
              disabled={row.matches.length === 0 || row.status === 'Searching...'}
              title="Open in new tab"
              className={`flex items-center justify-center transition-all duration-150 ${actionIconBtn} disabled:opacity-25 disabled:cursor-not-allowed`}
            >
              <ExternalLink size={15} />
            </button>
            <button
              onClick={() => handleRemoveRow(row.id)}
              title="Remove row"
              className={`flex items-center justify-center transition-all duration-150 ${actionIconBtn} hover:!text-rose-500 hover:!border-rose-500/40`}
            >
              <Trash2 size={15} />
            </button>
          </div>
        </td>
      </motion.tr>

      <AnimatePresence>
        {expandedRows.has(row.id) && row.duplicates > 1 && (
          <tr className={`${getStyles(theme, 'panelSubtle')} ${getStyles(theme, 'tableBorder')}`}>
            <td colSpan={8} className="p-0 border-b-0">
              <motion.div
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: 'auto', opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: 0.18 }}
                className="overflow-hidden"
              >
                <div className="py-3.5 pl-14 pr-6">
                  <div className="flex items-center justify-between mb-2.5">
                    <span className={`text-xs font-medium ${getStyles(theme, 'textMuted')}`}>
                      Alternate matches ({row.matches.length - 1})
                    </span>
                  </div>
                  <div
                    className={`divide-y rounded-xl border overflow-hidden ${
                      theme === 'neon'
                        ? 'divide-cyan-400/12 border-cyan-400/20 bg-[#05080f]/80'
                        : theme === 'dark'
                        ? 'divide-white/[0.06] border-white/[0.07] bg-[#12151c]'
                        : 'divide-slate-100 border-slate-200/80 bg-white'
                    }`}
                  >
                    {row.matches.slice(1).map((match: any, idx: number) => (
                      <div
                        key={idx}
                        className="flex items-center justify-between gap-4 px-3.5 py-2.5"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <FolderOpen
                            size={14}
                            className={`shrink-0 ${
                              theme === 'neon'
                                ? 'text-fuchsia-400'
                                : theme === 'dark'
                                ? 'text-amber-400/80'
                                : 'text-amber-600'
                            }`}
                          />
                          <div className="flex flex-col min-w-0">
                            <span
                              className="font-mono text-xs font-medium truncate"
                              title={match.path}
                            >
                              {match.path}
                            </span>
                            <span
                              className={`text-[11px] font-mono tabular-nums ${getStyles(
                                theme,
                                'textMuted'
                              )}`}
                            >
                              {new Date(match.lastModified).toLocaleString()} ·{' '}
                              {(match.size / 1024).toFixed(1)} KB
                            </span>
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            onClick={() => handleSetPrimary(row.id, idx + 1)}
                            title="Set as Primary"
                            className={`h-7 px-2.5 flex items-center gap-1.5 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap ${
                              theme === 'neon'
                                ? 'border-cyan-400/35 text-cyan-300 hover:bg-cyan-400/15'
                                : theme === 'dark'
                                ? 'border-[#e0b84c]/35 text-[#e0b84c] hover:bg-[#e0b84c]/10'
                                : 'border-blue-200 text-blue-700 hover:bg-blue-50'
                            }`}
                          >
                            <SetPrimaryIcon size={12} />
                            <span>Primary</span>
                          </button>
                          <button
                            onPointerDown={(e) => {
                              e.preventDefault();
                              onPreviewPointerDown(match.handle, e);
                            }}
                            onPointerUp={(e) => {
                              onPreviewPointerUp(match.handle, e);
                            }}
                            onPointerCancel={(e) => {
                              onPreviewPointerUp(match.handle, e);
                            }}
                            onPointerLeave={() => {
                              clearTimeout(holdTimerRef.current);
                            }}
                            className={`h-7 w-7 flex items-center justify-center transition-colors ${actionIconBtn} select-none`}
                            title="Preview Duplicate"
                          >
                            <Eye size={13} />
                          </button>
                          <button
                            onClick={() => handleOpenFile(match.handle)}
                            className={`h-7 w-7 flex items-center justify-center transition-colors ${actionIconBtn}`}
                            title="Open Duplicate"
                          >
                            <ExternalLink size={13} />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </motion.div>
            </td>
          </tr>
        )}
      </AnimatePresence>
    </React.Fragment>
  );
});

export default function App() {
  const [theme, setTheme] = useState<Theme>(
    () => (localStorage.getItem('hookfiles_theme') as Theme) || 'light'
  );
  const [dirHandle, setDirHandle] = useState<any | null>(null);
  
  // File names history
  const [fileNamesText, setFileNamesText] = useState('');
  const [history, setHistory] = useState<string[]>(['']);
  const [historyIdx, setHistoryIdx] = useState(0);

  const [selectedExts, setSelectedExts] = useState<string[]>(['.pdf']);
  
  const [results, setResults] = useState<ResultRow[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [timerMs, setTimerMs] = useState(0);

  // Sorting and Filtering
  type SortField = 'query' | 'status' | 'duplicates';
  type SortOrder = 'asc' | 'desc';
  const [sortConfig, setSortConfig] = useState<{key: SortField, dir: SortOrder} | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>('All');
  
  // Expanded rows and Preview
  const [expandedRows, setExpandedRows] = useState<Set<number>>(new Set());
  const [previewModal, setPreviewModal] = useState<{url: string, file: File, quickPreview?: boolean} | null>(null);
  const [showInfo, setShowInfo] = useState(false);
  
  const [draggedRowId, setDraggedRowId] = useState<number | null>(null);
  const [dragOverRowId, setDragOverRowId] = useState<number | null>(null);

  const [selectedRows, setSelectedRows] = useState<Set<number>>(new Set());
  const [showPrintSettings, setShowPrintSettings] = useState(false);

  // Multi-tab folder coordination, recent folders & non-blocking notifications
  const [recentFolders, setRecentFolders] = useState<RecentFolderEntry[]>([]);
  const [isPickingFolder, setIsPickingFolder] = useState(false);
  const [folderNotice, setFolderNotice] = useState<{
    message: string;
    tone: 'info' | 'warning' | 'error';
    showFallbackBtn?: boolean;
  } | null>(null);
  const [toast, setToast] = useState<{
    message: string;
    tone: 'info' | 'success' | 'error';
  } | null>(null);

  // Secondary ("Still Not Found?") recovery folder search state
  const [secondaryDirHandle, setSecondaryDirHandle] = useState<any | null>(null);
  const [isPickingSecondaryFolder, setIsPickingSecondaryFolder] = useState(false);
  const [isSecondarySearching, setIsSecondarySearching] = useState(false);
  const [secondaryNotice, setSecondaryNotice] = useState<{
    message: string;
    tone: 'info' | 'warning' | 'error';
    showFallbackBtn?: boolean;
  } | null>(null);

  const tabIdRef = useRef<string>(getTabIdentity().tabId);
  const channelRef = useRef<BroadcastChannel | null>(null);
  const isPickingFolderRef = useRef<boolean>(false);
  const fallbackFolderInputRef = useRef<HTMLInputElement | null>(null);
  const secondaryFallbackInputRef = useRef<HTMLInputElement | null>(null);
  const secondaryDirIndexRef = useRef<ParallelDirectoryIndex | null>(null);
  const secondaryFolderKeyRef = useRef<string | null>(null);
  const secondaryPreIndexTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const secondarySearchIdRef = useRef<number>(0);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pauseSafetyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback(
    (message: string, tone: 'info' | 'success' | 'error' = 'info') => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      setToast({ message, tone });
      toastTimerRef.current = setTimeout(() => {
        setToast(null);
      }, 4000);
    },
    []
  );

  const toggleRowSelection = useCallback((id: number) => {
    setSelectedRows(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const toggleAllSelection = () => {
    if (selectedRows.size === results.length && results.length > 0) {
      setSelectedRows(new Set());
    } else {
      setSelectedRows(new Set(results.map(r => r.id)));
    }
  };

  const getSelectedValidFiles = async (): Promise<{ row: ResultRow; file: File }[]> => {
    const valid: ResultRow[] = results.filter(
      (r: ResultRow) => selectedRows.has(r.id) && r.matches.length > 0
    );
    return runWithConcurrency<ResultRow, { row: ResultRow; file: File }>(
      valid,
      16,
      async (row) => {
        const handle = row.matches[0].handle;
        const file: File = await handle.getFile();
        return { row, file };
      }
    );
  };

  const executePrintJob = async (layoutStr: string, paperSizeStr: string) => {
    try {
      const items = await getSelectedValidFiles();
      if (items.length === 0) return;

      const mergedPdf = await PDFDocument.create();

      const getDims = (size: string) => {
         switch(size) {
           case 'A0': return [2384, 3370];
           case 'A1': return [1684, 2384];
           case 'A2': return [1191, 1684];
           case 'A3': return [842, 1191];
           case 'A5': return [420, 595];
           case 'A4':
           default: return [595, 842];
         }
      };

      const pdfItems = items.filter(item => item.file.name.toLowerCase().endsWith('.pdf'));
      const loadedBuffers = await runWithConcurrency(pdfItems, 8, async (item) => ({
        item,
        arrayBuffer: await item.file.arrayBuffer(),
      }));

      for (const { item, arrayBuffer } of loadedBuffers) {
        const pdf = await PDFDocument.load(arrayBuffer);
        const pageCount = pdf.getPageCount();
        const pageIndices = Array.from({length: pageCount}, (_, i) => i);

        const embeddedPages = await mergedPdf.embedPdf(pdf, pageIndices);

        for (let i = 0; i < embeddedPages.length; i++) {
          const embeddedPage = embeddedPages[i];
          const originalWidth = embeddedPage.width;
          const originalHeight = embeddedPage.height;
          const isLandscape = originalWidth > originalHeight;

          let targetSize = paperSizeStr === 'Auto' ? (item.row.sheetSize || 'A4') : paperSizeStr;
          let dims = getDims(targetSize);
          let targetWidth = dims[0];
          let targetHeight = dims[1];

          if (layoutStr === 'Auto') {
             if (isLandscape && targetWidth < targetHeight) {
                targetWidth = dims[1];
                targetHeight = dims[0];
             } else if (!isLandscape && targetWidth > targetHeight) {
                targetWidth = dims[1];
                targetHeight = dims[0];
             }
          } else if (layoutStr === 'Landscape') {
             if (targetWidth < targetHeight) {
                targetWidth = dims[1];
                targetHeight = dims[0];
             }
          } else if (layoutStr === 'Portrait') {
             if (targetWidth > targetHeight) {
                targetWidth = dims[1];
                targetHeight = dims[0];
             }
          }

          const page = mergedPdf.addPage([targetWidth, targetHeight]);
          const scale = Math.min(targetWidth / originalWidth, targetHeight / originalHeight);
          const scaledWidth = originalWidth * scale;
          const scaledHeight = originalHeight * scale;

          page.drawPage(embeddedPage, {
            x: (targetWidth - scaledWidth) / 2,
            y: (targetHeight - scaledHeight) / 2,
            width: scaledWidth,
            height: scaledHeight
          });
        }
      }

      if (mergedPdf.getPageCount() === 0) {
         showToast("No printable pages found.", "error");
         return;
      }

      const pdfBytes = await mergedPdf.save();
      const blob = new Blob([pdfBytes], { type: 'application/pdf' });
      const url = URL.createObjectURL(blob);

      const iframe = document.createElement('iframe');
      iframe.style.position = 'fixed';
      iframe.style.right = '0';
      iframe.style.bottom = '0';
      iframe.style.width = '0';
      iframe.style.height = '0';
      iframe.style.border = '0';
      iframe.src = url;
      document.body.appendChild(iframe);

      iframe.onload = () => {
         try {
            iframe.contentWindow?.print();
         } catch(e) {
            console.error(e);
            showToast("Could not trigger print automatically. Please allow popups or download the file instead.", "error");
         }
      };

    } catch (e) {
      showToast("Error preparing print job: " + e, "error");
    }
  };

  const handleCombineFiles = async () => {
    try {
      const items = await getSelectedValidFiles();
      if (items.length === 0) return;

      const mergedPdf = await PDFDocument.create();
      const pdfItems = items.filter(item => item.file.name.toLowerCase().endsWith('.pdf'));
      const loadedBuffers = await runWithConcurrency(pdfItems, 8, async (item) =>
        item.file.arrayBuffer()
      );

      for (const arrayBuffer of loadedBuffers) {
        const pdf = await PDFDocument.load(arrayBuffer);
        const copiedPages = await mergedPdf.copyPages(pdf, pdf.getPageIndices());
        copiedPages.forEach(page => mergedPdf.addPage(page));
      }

      const pdfBytes = await mergedPdf.save();
      const blob = new Blob([pdfBytes], { type: 'application/pdf' });
      saveAs(blob, 'Combined_Files.pdf');
    } catch (e) {
      showToast("Error combining files: " + e, "error");
    }
  };

  const handleDownloadZip = async () => {
    try {
      const items = await getSelectedValidFiles();
      if (items.length === 0) return;

      const zip = new JSZip();
      const loadedFiles = await runWithConcurrency(items, 12, async (item) => ({
        name: item.file.name,
        arrayBuffer: await item.file.arrayBuffer(),
      }));

      for (const fileItem of loadedFiles) {
        zip.file(fileItem.name, fileItem.arrayBuffer);
      }

      const content = await zip.generateAsync({
        type: 'blob',
        compression: 'DEFLATE',
        compressionOptions: { level: 1 },
      });
      saveAs(content, 'Search_Results.zip');
    } catch (e) {
      showToast("Error creating zip: " + e, "error");
    }
  };

  const handleCopyAll = async () => {
    try {
      const items = await getSelectedValidFiles();
      if (items.length === 0) return;
      
      const names = items.map(i => i.file.name).join('\n');
      await navigator.clipboard.writeText(names);
      showToast(`Copied ${items.length} file names to clipboard.`, "success");
    } catch (e) {
      showToast("Error copying files: " + e, "error");
    }
  };

  const handlePrintAll = () => {
    setShowPrintSettings(prev => !prev);
  };


  const startTimeRef = useRef<number>(0);
  const isSearchingRef = useRef<boolean>(false);
  const searchIdRef = useRef<number>(0);
  const rafRef = useRef<number>(0);
  const dirIndexRef = useRef<ParallelDirectoryIndex | null>(null);
  const activeFolderKeyRef = useRef<string | null>(null);
  const preIndexTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const ensureDirectoryIndex = useCallback(
    (handle: any, forceRefresh = false, offlineKey?: string | null): ParallelDirectoryIndex => {
      if (preIndexTimerRef.current) {
        clearTimeout(preIndexTimerRef.current);
        preIndexTimerRef.current = null;
      }
      const existing = dirIndexRef.current;
      const isVirtual = handle?.kind === 'virtual-directory';
      if (
        (!forceRefresh || isVirtual) &&
        existing &&
        existing.dirHandle === handle &&
        !existing.cancelled
      ) {
        return existing;
      }
      if (existing) {
        existing.terminate();
      }
      const initialConcurrencyPerWorker =
        typeof document !== 'undefined' && document.hidden ? 4 : 16;
      const fresh = createParallelDirectoryIndex(handle, {
        offlineCacheKey: offlineKey ?? activeFolderKeyRef.current,
        initialConcurrencyPerWorker,
      });
      dirIndexRef.current = fresh;
      return fresh;
    },
    []
  );

  const searchSingleRow = async (rowId: number, newQuery: string) => {
    if (!dirHandle) return;
    if (dirHandle.kind === 'directory') {
      const granted = await verifyFolderPermission(dirHandle, true);
      if (!granted) {
        setFolderNotice({
          message: 'Folder access expired. Please re-select the folder.',
          tone: 'warning',
          showFallbackBtn: true,
        });
        return;
      }
    }

    // safely update text area and history without stale closures
    setFileNamesText(prev => {
      const lines = prev.split('\n').filter(Boolean);
      if (lines[rowId] !== undefined && lines[rowId] !== newQuery) {
        lines[rowId] = newQuery;
        const newText = lines.join('\n');

        // Use setTimeout to call the functional updates to avoid React warning about setting state during render/other state update
        setTimeout(() => {
          setHistory(prevHist => {
             const newHist = [...prevHist, newText];
             setHistoryIdx(newHist.length - 1);
             return newHist;
          });
        }, 0);
        return newText;
      }
      return prev;
    });

    setResults(prev => {
      const next = [...prev];
      next[rowId] = {
        ...next[rowId],
        query: newQuery,
        status: 'Searching...',
        matches: [],
        duplicates: 0,
        foundInSecondary: false,
        secondaryFolderName: undefined,
      };
      return next;
    });

    const querySpec = compileSerializableQuery(
      [{ idx: rowId, query: newQuery }],
      selectedExts
    );

    const index = ensureDirectoryIndex(dirHandle, false);
    const matchedFiles: IndexedFile[] = [];
    const seenPaths = new Set<string>();

    try {
      await index.search(
        querySpec,
        (hits: SearchMatchHit[]) => {
          for (const hit of hits) {
            if (!seenPaths.has(hit.fileEntry.path)) {
              seenPaths.add(hit.fileEntry.path);
              matchedFiles.push(hit.fileEntry);
            }
          }
        },
        () => false
      );

      if (matchedFiles.length > 0) {
        const metas = await runWithConcurrency(matchedFiles, 24, (fileEntry) =>
          fetchFileMetaFast(fileEntry, index)
        );

        const builtMatches: MatchData[] = matchedFiles.map((fileEntry, i) => ({
          handle: fileEntry.handle,
          path: fileEntry.path,
          lastModified: metas[i].lastModified,
          size: metas[i].size,
        }));
        builtMatches.sort((a, b) => b.lastModified - a.lastModified);

        const detectedSize = metas.find(m => m.sheetSize && m.sheetSize !== 'A4')?.sheetSize
          ?? metas.find(m => m.sheetSize)?.sheetSize
          ?? null;

        setResults(prev => {
          const next = [...prev];
          if (next[rowId] && next[rowId].query === newQuery) {
            const row = { ...next[rowId] };
            row.status = 'Found';
            row.duplicates = builtMatches.length;
            row.matches = builtMatches;
            if (detectedSize && row.sheetSize === 'A4') {
              row.sheetSize = detectedSize;
            }
            next[rowId] = row;
          }
          return next;
        });
      }
    } catch (err) {
      console.error("Single search iteration error", err);
    }

    setResults(prev => {
      const next = [...prev];
      if (next[rowId] && next[rowId].status === 'Searching...' && next[rowId].query === newQuery) {
        next[rowId] = { ...next[rowId], status: 'File Not Found' };
      }
      return next;
    });
  };

  const handleClosePreview = useCallback(() => {
    setPreviewModal(prev => {
      if (prev) {
        URL.revokeObjectURL(prev.url.split('#')[0]);
      }
      return null;
    });
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark' || theme === 'neon');
    document.body.className = theme === 'neon' ? 'bg-[#05080f]' : theme === 'dark' ? 'bg-[#090b0f]' : 'bg-[#f4f5f7]';
    localStorage.setItem('hookfiles_theme', theme);
  }, [theme]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && previewModal) {
        handleClosePreview();
      }
    };
    const handlePointerUp = () => {
      if (previewModal?.quickPreview) {
        handleClosePreview();
      }
    };
    const handleCustomClose = () => {
      if (previewModal?.quickPreview) {
        handleClosePreview();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('closeQuickPreview', handleCustomClose);
    return () => {
       window.removeEventListener('keydown', handleKeyDown);
       window.removeEventListener('pointerup', handlePointerUp);
       window.removeEventListener('closeQuickPreview', handleCustomClose);
    };
  }, [previewModal, handleClosePreview]);

  const updateTimer = useCallback(() => {
    setTimerMs(performance.now() - startTimeRef.current);
    if (isSearchingRef.current) {
      rafRef.current = requestAnimationFrame(updateTimer);
    }
  }, []);

  const changeFileNamesText = (val: string) => {
    if (val !== history[historyIdx]) {
       const newHist = history.slice(0, historyIdx + 1);
       newHist.push(val);
       setHistory(newHist);
       setHistoryIdx(newHist.length - 1);
       setFileNamesText(val);
    }
  };

  const handleUndo = () => {
    if (historyIdx > 0) {
        setHistoryIdx(historyIdx - 1);
        setFileNamesText(history[historyIdx - 1]);
    }
  };

  const handleRedo = () => {
    if (historyIdx < history.length - 1) {
        setHistoryIdx(historyIdx + 1);
        setFileNamesText(history[historyIdx + 1]);
    }
  };

  const handleClear = () => {
    changeFileNamesText('');
  };

  const [copiedPath, setCopiedPath] = useState<string | null>(null);

  const handleCopyPath = (path: string) => {
    navigator.clipboard.writeText(path);
    setCopiedPath(path);
    setTimeout(() => setCopiedPath(null), 2000);
  };

  const handleSetPrimary = (rowId: number, matchIndex: number) => {
    setResults(prevResults => {
      const newResults = [...prevResults];
      const rowIndex = newResults.findIndex(r => r.id === rowId);
      if (rowIndex === -1) return prevResults;
      
      const row = { ...newResults[rowIndex] };
      const matches = [...row.matches];
      
      const temp = matches[0];
      matches[0] = matches[matchIndex];
      matches[matchIndex] = temp;
      
      row.matches = matches;
      newResults[rowIndex] = row;
      return newResults;
    });
  };

  // Multi-tab BroadcastChannel coordination, IndexedDB recent folders & visibility throttling
  useEffect(() => {
    let active = true;

    loadRecentFolders().then(async (list) => {
      if (!active) return;
      setRecentFolders(list);

      // Silently restore this tab's last folder on reload if permission is already granted
      try {
        const savedKey = sessionStorage.getItem('hookfiles_tab_folder_key');
        if (savedKey) {
          const match = list.find(item => item.key === savedKey);
          if (match) {
            const granted = await verifyFolderPermission(match.handle, false);
            if (active && granted) {
              activeFolderKeyRef.current = match.key;
              setDirHandle(match.handle);
              // Kick off high-speed off-main-thread parallel background pre-indexing
              preIndexTimerRef.current = setTimeout(() => {
                if (active) {
                  ensureDirectoryIndex(match.handle, false, match.key);
                }
              }, 200);
            }
          }
        }
      } catch {
        // Ignore sessionStorage restrictions
      }
    });

    const channel = createMultiTabChannel();
    channelRef.current = channel;

    if (channel) {
      channel.onmessage = (event: MessageEvent<MultiTabMessage>) => {
        const msg = event.data;
        if (!msg || msg.tabId === tabIdRef.current) return;

        if (msg.type === 'PICKER_OPENING') {
          // Pause background directory indexing across all workers while another tab holds Chromium's OS picker
          dirIndexRef.current?.setPaused(true);
          secondaryDirIndexRef.current?.setPaused(true);
          if (pauseSafetyTimerRef.current) clearTimeout(pauseSafetyTimerRef.current);
          pauseSafetyTimerRef.current = setTimeout(() => {
            dirIndexRef.current?.setPaused(false);
            secondaryDirIndexRef.current?.setPaused(false);
          }, 20000);
        } else if (msg.type === 'PICKER_CLOSED') {
          if (pauseSafetyTimerRef.current) {
            clearTimeout(pauseSafetyTimerRef.current);
            pauseSafetyTimerRef.current = null;
          }
          dirIndexRef.current?.setPaused(false);
          secondaryDirIndexRef.current?.setPaused(false);
        } else if (msg.type === 'FOLDERS_UPDATED') {
          loadRecentFolders().then((list) => {
            if (active) setRecentFolders(list);
          });
        }
      };
    }

    const handleVisibilityChange = () => {
      const targetConcurrency = document.hidden ? 4 : 16;
      const idx = dirIndexRef.current;
      if (idx && !idx.isComplete) {
        idx.setConcurrency(targetConcurrency);
      }
      const secIdx = secondaryDirIndexRef.current;
      if (secIdx && !secIdx.isComplete) {
        secIdx.setConcurrency(targetConcurrency);
      }
    };

    const handleBeforeUnload = () => {
      if (isPickingFolderRef.current) {
        try {
          channel?.postMessage({ type: 'PICKER_CLOSED', tabId: tabIdRef.current });
        } catch {
          // Ignore
        }
      }
      dirIndexRef.current?.terminate();
      secondaryDirIndexRef.current?.terminate();
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('beforeunload', handleBeforeUnload);

    return () => {
      active = false;
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('beforeunload', handleBeforeUnload);
      if (preIndexTimerRef.current) clearTimeout(preIndexTimerRef.current);
      if (secondaryPreIndexTimerRef.current) clearTimeout(secondaryPreIndexTimerRef.current);
      if (pauseSafetyTimerRef.current) clearTimeout(pauseSafetyTimerRef.current);
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      if (isPickingFolderRef.current) {
        try {
          channel?.postMessage({ type: 'PICKER_CLOSED', tabId: tabIdRef.current });
        } catch {
          // Ignore
        }
      }
      dirIndexRef.current?.terminate();
      secondaryDirIndexRef.current?.terminate();
      channel?.close();
      channelRef.current = null;
    };
  }, [ensureDirectoryIndex]);

  // Per-tab browser title so multiple open tabs are instantly distinguishable
  useEffect(() => {
    if (isSearching && dirHandle?.name) {
      document.title = `Searching /${dirHandle.name} — HookFiles`;
    } else if (dirHandle?.name) {
      document.title = `/${dirHandle.name} — HookFiles`;
    } else {
      document.title = 'HookFiles';
    }
  }, [dirHandle, isSearching]);

  const activateDirectoryHandle = useCallback(
    async (handle: any, savedKey?: string) => {
      if (preIndexTimerRef.current) {
        clearTimeout(preIndexTimerRef.current);
        preIndexTimerRef.current = null;
      }

      // Cancel any previous folder's worker pool so it never leaks I/O across selections
      if (dirIndexRef.current && dirIndexRef.current.dirHandle !== handle) {
        dirIndexRef.current.terminate();
        dirIndexRef.current = null;
      }

      setDirHandle(handle);
      setFolderNotice(null);

      // For compatibility-picked virtual directories, build the O(1) index immediately in RAM (<5ms)
      if (handle?.kind === 'virtual-directory') {
        activeFolderKeyRef.current = null;
        dirIndexRef.current = createVirtualDirectoryIndex(handle as VirtualDirHandle);
        try {
          sessionStorage.removeItem('hookfiles_tab_folder_key');
        } catch {
          // Ignore
        }
        return;
      }

      // Native handles: save to IndexedDB for 1-click multi-tab reuse & offline path caching
      let resolvedKey: string | null = savedKey || null;
      try {
        const updated = await saveRecentFolder(handle);
        setRecentFolders(updated);
        resolvedKey = savedKey || updated[0]?.key || null;
        if (resolvedKey) {
          try {
            sessionStorage.setItem('hookfiles_tab_folder_key', resolvedKey);
          } catch {
            // Ignore
          }
        }
        channelRef.current?.postMessage({
          type: 'FOLDERS_UPDATED',
          tabId: tabIdRef.current,
        } satisfies MultiTabMessage);
      } catch {
        // IndexedDB unavailable in private mode; folder still works normally
      }

      activeFolderKeyRef.current = resolvedKey;

      // Launch high-speed off-main-thread multi-worker parallel background pre-indexing
      // after a brief 200ms settle delay so the picker closes cleanly across all tabs.
      preIndexTimerRef.current = setTimeout(() => {
        ensureDirectoryIndex(handle, false, resolvedKey);
      }, 200);
    },
    [ensureDirectoryIndex]
  );

  const handleRefreshFolderIndex = useCallback(async () => {
    if (!dirHandle || dirHandle.kind !== 'directory') return;
    const granted = await verifyFolderPermission(dirHandle, true);
    if (!granted) {
      setFolderNotice({
        message: 'Folder access expired. Please re-select the folder.',
        tone: 'warning',
        showFallbackBtn: true,
      });
      return;
    }
    ensureDirectoryIndex(dirHandle, true, activeFolderKeyRef.current);
    showToast(`Rescanning /${dirHandle.name} offline in background...`, 'info');
  }, [dirHandle, ensureDirectoryIndex, showToast]);

  const openCompatibilityFolderPicker = useCallback(() => {
    const input = fallbackFolderInputRef.current;
    if (!input) return;
    input.value = '';
    setFolderNotice(null);
    input.click();
  }, []);

  const handleFallbackFolderChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const fileList = e.target.files;
      if (!fileList || fileList.length === 0) {
        return;
      }
      const files = Array.from(fileList) as File[];
      const firstRel = (files[0] as any).webkitRelativePath as string | undefined;
      const folderName =
        firstRel && firstRel.includes('/')
          ? firstRel.slice(0, firstRel.indexOf('/'))
          : 'Selected Folder';

      const virtualHandle: VirtualDirHandle = {
        kind: 'virtual-directory',
        name: folderName,
        files,
      };
      activateDirectoryHandle(virtualHandle);
      e.target.value = '';
    },
    [activateDirectoryHandle]
  );

  const handleSelectRecentFolder = useCallback(
    async (entry: RecentFolderEntry) => {
      setFolderNotice(null);
      const granted = await verifyFolderPermission(entry.handle, true);
      if (granted) {
        await activateDirectoryHandle(entry.handle, entry.key);
      } else {
        setFolderNotice({
          message: `Permission needed for /${entry.name}. Click Choose Folder or use the compatibility picker.`,
          tone: 'warning',
          showFallbackBtn: true,
        });
      }
    },
    [activateDirectoryHandle]
  );

  const handleRemoveRecentFolder = useCallback(
    async (e: React.MouseEvent, key: string) => {
      e.stopPropagation();
      const updated = await removeRecentFolder(key);
      setRecentFolders(updated);
      try {
        if (sessionStorage.getItem('hookfiles_tab_folder_key') === key) {
          sessionStorage.removeItem('hookfiles_tab_folder_key');
        }
      } catch {
        // Ignore
      }
      channelRef.current?.postMessage({
        type: 'FOLDERS_UPDATED',
        tabId: tabIdRef.current,
      } satisfies MultiTabMessage);
    },
    []
  );

  const handleSelectFolder = async () => {
    if (isPickingFolderRef.current) return;

    setFolderNotice(null);

    const hasNativePicker =
      typeof window !== 'undefined' && typeof (window as any).showDirectoryPicker === 'function';
    let isEmbeddedIframe = false;
    try {
      isEmbeddedIframe = window.self !== window.top;
    } catch {
      isEmbeddedIframe = true;
    }

    // In embedded iframes or browsers without File System Access API, open the compatibility picker directly
    if (!hasNativePicker || isEmbeddedIframe) {
      openCompatibilityFolderPicker();
      return;
    }

    // Synchronously pause local & sibling-tab workers BEFORE invoking showDirectoryPicker
    // (no await before showDirectoryPicker so transient user activation is never lost)
    isPickingFolderRef.current = true;
    setIsPickingFolder(true);
    dirIndexRef.current?.setPaused(true);
    secondaryDirIndexRef.current?.setPaused(true);
    try {
      channelRef.current?.postMessage({
        type: 'PICKER_OPENING',
        tabId: tabIdRef.current,
        ts: Date.now(),
      } satisfies MultiTabMessage);
    } catch {
      // Ignore broadcast errors
    }

    const startedAt = performance.now();
    try {
      const handle = await (window as any).showDirectoryPicker({ mode: 'read' });
      await activateDirectoryHandle(handle);
    } catch (err: any) {
      const elapsed = performance.now() - startedAt;
      const errName = err?.name || '';
      const errMsg = String(err?.message || '');

      const isPickerBusyOrBlocked =
        errName === 'SecurityError' ||
        errName === 'NotAllowedError' ||
        errName === 'InvalidStateError' ||
        /already active/i.test(errMsg);

      // Chromium can reject showDirectoryPicker with an instant AbortError (<250ms) when
      // switching tabs or when another tab's OS dialog contends with focus/occlusion checks.
      const isInstantSyntheticAbort = errName === 'AbortError' && elapsed < 250;

      if (isPickerBusyOrBlocked || isInstantSyntheticAbort) {
        // Trigger compatibility folder picker immediately while transient user activation is still valid
        openCompatibilityFolderPicker();
      } else if (errName === 'AbortError') {
        setFolderNotice({
          message: 'No folder selected. If the dialog closed unexpectedly, try the compatibility picker.',
          tone: 'info',
          showFallbackBtn: true,
        });
      } else {
        setFolderNotice({
          message: `Could not open native picker (${errMsg || errName || 'unknown error'}). Use the compatibility picker instead.`,
          tone: 'warning',
          showFallbackBtn: true,
        });
        console.error(err);
      }
    } finally {
      isPickingFolderRef.current = false;
      setIsPickingFolder(false);
      dirIndexRef.current?.setPaused(false);
      secondaryDirIndexRef.current?.setPaused(false);
      try {
        channelRef.current?.postMessage({
          type: 'PICKER_CLOSED',
          tabId: tabIdRef.current,
        } satisfies MultiTabMessage);
      } catch {
        // Ignore
      }
    }
  };

  // Secondary ("Still Not Found?") folder index, picker & targeted missing-file search
  const ensureSecondaryDirectoryIndex = useCallback(
    (handle: any, forceRefresh = false, offlineKey?: string | null): ParallelDirectoryIndex => {
      if (secondaryPreIndexTimerRef.current) {
        clearTimeout(secondaryPreIndexTimerRef.current);
        secondaryPreIndexTimerRef.current = null;
      }
      const existing = secondaryDirIndexRef.current;
      const isVirtual = handle?.kind === 'virtual-directory';
      if (
        (!forceRefresh || isVirtual) &&
        existing &&
        existing.dirHandle === handle &&
        !existing.cancelled
      ) {
        return existing;
      }
      if (existing) {
        existing.terminate();
      }
      const initialConcurrencyPerWorker =
        typeof document !== 'undefined' && document.hidden ? 4 : 16;
      const fresh = createParallelDirectoryIndex(handle, {
        offlineCacheKey: offlineKey ?? secondaryFolderKeyRef.current,
        initialConcurrencyPerWorker,
      });
      secondaryDirIndexRef.current = fresh;
      return fresh;
    },
    []
  );

  const activateSecondaryDirectoryHandle = useCallback(
    async (handle: any) => {
      if (secondaryPreIndexTimerRef.current) {
        clearTimeout(secondaryPreIndexTimerRef.current);
        secondaryPreIndexTimerRef.current = null;
      }
      if (secondaryDirIndexRef.current && secondaryDirIndexRef.current.dirHandle !== handle) {
        secondaryDirIndexRef.current.terminate();
        secondaryDirIndexRef.current = null;
      }

      setSecondaryDirHandle(handle);
      setSecondaryNotice(null);

      if (handle?.kind === 'virtual-directory') {
        secondaryFolderKeyRef.current = null;
        secondaryDirIndexRef.current = createVirtualDirectoryIndex(handle as VirtualDirHandle);
        return;
      }

      let resolvedKey: string | null = null;
      try {
        const updated = await saveRecentFolder(handle);
        setRecentFolders(updated);
        resolvedKey = updated[0]?.key || null;
        channelRef.current?.postMessage({
          type: 'FOLDERS_UPDATED',
          tabId: tabIdRef.current,
        } satisfies MultiTabMessage);
      } catch {
        // Ignore IndexedDB errors
      }

      secondaryFolderKeyRef.current = resolvedKey;

      // Pre-index the newly chosen secondary folder in parallel off the main thread
      secondaryPreIndexTimerRef.current = setTimeout(() => {
        ensureSecondaryDirectoryIndex(handle, false, resolvedKey);
      }, 200);
    },
    [ensureSecondaryDirectoryIndex]
  );

  const openSecondaryCompatibilityPicker = useCallback(() => {
    const input = secondaryFallbackInputRef.current;
    if (!input) return;
    input.value = '';
    setSecondaryNotice(null);
    input.click();
  }, []);

  const handleSecondaryFallbackChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const fileList = e.target.files;
      if (!fileList || fileList.length === 0) return;
      const files = Array.from(fileList) as File[];
      const firstRel = (files[0] as any).webkitRelativePath as string | undefined;
      const folderName =
        firstRel && firstRel.includes('/')
          ? firstRel.slice(0, firstRel.indexOf('/'))
          : 'Selected Folder';

      const virtualHandle: VirtualDirHandle = {
        kind: 'virtual-directory',
        name: folderName,
        files,
      };
      void activateSecondaryDirectoryHandle(virtualHandle);
      e.target.value = '';
    },
    [activateSecondaryDirectoryHandle]
  );

  const handleSelectSecondaryFolder = async () => {
    if (isPickingFolderRef.current) return;

    setSecondaryNotice(null);

    const hasNativePicker =
      typeof window !== 'undefined' && typeof (window as any).showDirectoryPicker === 'function';
    let isEmbeddedIframe = false;
    try {
      isEmbeddedIframe = window.self !== window.top;
    } catch {
      isEmbeddedIframe = true;
    }

    if (!hasNativePicker || isEmbeddedIframe) {
      openSecondaryCompatibilityPicker();
      return;
    }

    isPickingFolderRef.current = true;
    setIsPickingSecondaryFolder(true);
    dirIndexRef.current?.setPaused(true);
    secondaryDirIndexRef.current?.setPaused(true);
    try {
      channelRef.current?.postMessage({
        type: 'PICKER_OPENING',
        tabId: tabIdRef.current,
        ts: Date.now(),
      } satisfies MultiTabMessage);
    } catch {
      // Ignore
    }

    const startedAt = performance.now();
    try {
      const handle = await (window as any).showDirectoryPicker({ mode: 'read' });
      await activateSecondaryDirectoryHandle(handle);
    } catch (err: any) {
      const elapsed = performance.now() - startedAt;
      const errName = err?.name || '';
      const errMsg = String(err?.message || '');

      const isPickerBusyOrBlocked =
        errName === 'SecurityError' ||
        errName === 'NotAllowedError' ||
        errName === 'InvalidStateError' ||
        /already active/i.test(errMsg);

      const isInstantSyntheticAbort = errName === 'AbortError' && elapsed < 250;

      if (isPickerBusyOrBlocked || isInstantSyntheticAbort) {
        openSecondaryCompatibilityPicker();
      } else if (errName === 'AbortError') {
        setSecondaryNotice({
          message: 'No folder selected. If the dialog closed unexpectedly, try the compatibility picker.',
          tone: 'info',
          showFallbackBtn: true,
        });
      } else {
        setSecondaryNotice({
          message: `Could not open native picker (${errMsg || errName || 'unknown error'}). Use the compatibility picker instead.`,
          tone: 'warning',
          showFallbackBtn: true,
        });
        console.error(err);
      }
    } finally {
      isPickingFolderRef.current = false;
      setIsPickingSecondaryFolder(false);
      dirIndexRef.current?.setPaused(false);
      secondaryDirIndexRef.current?.setPaused(false);
      try {
        channelRef.current?.postMessage({
          type: 'PICKER_CLOSED',
          tabId: tabIdRef.current,
        } satisfies MultiTabMessage);
      } catch {
        // Ignore
      }
    }
  };

  const executeSecondarySearch = async () => {
    if (isSecondarySearching) {
      secondarySearchIdRef.current = 0;
      setIsSecondarySearching(false);
      return;
    }

    if (!secondaryDirHandle) {
      setSecondaryNotice({
        message: 'Please select a folder to search missing files in.',
        tone: 'warning',
      });
      return;
    }

    if (secondaryDirHandle.kind === 'directory') {
      const granted = await verifyFolderPermission(secondaryDirHandle, true);
      if (!granted) {
        setSecondaryNotice({
          message: 'Folder permission was revoked. Please select the folder again.',
          tone: 'warning',
          showFallbackBtn: true,
        });
        return;
      }
    }

    // Target ONLY rows currently marked as Not Found (keeping all Found rows untouched)
    const missingRows: ResultRow[] = results.filter(
      (r: ResultRow) => r.status === 'File Not Found' && r.matches.length === 0
    );
    if (missingRows.length === 0) {
      showToast('All files in the table are already found.', 'info');
      return;
    }

    const missingQueryById = new Map<number, string>();
    const missingTargets: { idx: number; query: string }[] = [];
    for (const r of missingRows) {
      missingQueryById.set(r.id, r.query);
      missingTargets.push({ idx: r.id, query: r.query });
    }

    // Mark only targeted missing rows as Searching...
    setResults((prev: ResultRow[]) =>
      prev.map((row) =>
        missingQueryById.has(row.id) && row.query === missingQueryById.get(row.id)
          ? { ...row, status: 'Searching...' as const }
          : row
      )
    );

    const currentSecSearchId = Date.now();
    secondarySearchIdRef.current = currentSecSearchId;
    setIsSecondarySearching(true);
    setSecondaryNotice(null);

    const querySpec = compileSerializableQuery(missingTargets, selectedExts);
    const index = ensureSecondaryDirectoryIndex(
      secondaryDirHandle,
      false,
      secondaryFolderKeyRef.current
    );
    const secondaryFolderLabel: string = secondaryDirHandle.name || 'Selected Folder';

    const pendingRowUpdates = new Map<
      number,
      { matches: MatchData[]; detectedSize: string | null }
    >();
    const recoveredIds = new Set<number>();
    let flushTimer: ReturnType<typeof setTimeout> | null = null;
    let hasFlushedFirst = false;

    const flushUpdates = () => {
      if (flushTimer !== null) {
        clearTimeout(flushTimer);
        flushTimer = null;
      }
      if (pendingRowUpdates.size === 0) return;

      const batchSnapshot = new Map(pendingRowUpdates);
      pendingRowUpdates.clear();

      setResults((prev: ResultRow[]) => {
        let changed = false;
        const next = prev.map((row) => {
          const update = batchSnapshot.get(row.id);
          if (!update || row.query !== missingQueryById.get(row.id)) {
            return row;
          }
          const merged = [...row.matches, ...update.matches];
          merged.sort((a, b) => b.lastModified - a.lastModified);
          changed = true;
          return {
            ...row,
            status: 'Found' as const,
            matches: merged,
            duplicates: merged.length,
            sheetSize:
              update.detectedSize && row.sheetSize === 'A4'
                ? update.detectedSize
                : row.sheetSize,
            foundInSecondary: true,
            secondaryFolderName: secondaryFolderLabel,
          };
        });
        return changed ? next : prev;
      });
    };

    const scheduleFlush = () => {
      if (!hasFlushedFirst) {
        hasFlushedFirst = true;
        flushUpdates();
        return;
      }
      if (flushTimer === null) {
        flushTimer = setTimeout(flushUpdates, 35);
      }
    };

    const METADATA_CONCURRENCY = 24;
    const seenPairs = new Set<string>();
    const fetchQueue: { fileEntry: IndexedFile; rowIds: number[] }[] = [];
    let activeMetaWorkers = 0;
    const idleResolvers: (() => void)[] = [];

    const checkMetaIdle = () => {
      if (fetchQueue.length === 0 && activeMetaWorkers === 0) {
        while (idleResolvers.length > 0) {
          idleResolvers.pop()?.();
        }
      }
    };

    const pumpMetaWorkers = () => {
      while (activeMetaWorkers < METADATA_CONCURRENCY && fetchQueue.length > 0) {
        if (secondarySearchIdRef.current !== currentSecSearchId) {
          fetchQueue.length = 0;
          checkMetaIdle();
          return;
        }
        const job = fetchQueue.shift()!;
        activeMetaWorkers++;
        fetchFileMetaFast(job.fileEntry, index)
          .then((meta) => {
            if (secondarySearchIdRef.current !== currentSecSearchId) return;
            const matchData: MatchData = {
              handle: job.fileEntry.handle,
              path: job.fileEntry.path,
              lastModified: meta.lastModified,
              size: meta.size,
            };
            for (const rowId of job.rowIds) {
              recoveredIds.add(rowId);
              let entry = pendingRowUpdates.get(rowId);
              if (!entry) {
                entry = { matches: [], detectedSize: null };
                pendingRowUpdates.set(rowId, entry);
              }
              entry.matches.push(matchData);
              if (meta.sheetSize && (!entry.detectedSize || entry.detectedSize === 'A4')) {
                entry.detectedSize = meta.sheetSize;
              }
            }
            scheduleFlush();
          })
          .finally(() => {
            activeMetaWorkers--;
            pumpMetaWorkers();
            checkMetaIdle();
          });
      }
    };

    const enqueueMatchedFile = (fileEntry: IndexedFile, rawRowIds: Iterable<number>) => {
      const rowIds: number[] = [];
      for (const rowId of rawRowIds) {
        if (!missingQueryById.has(rowId)) continue;
        const pairKey = `${rowId}:${fileEntry.path}`;
        if (!seenPairs.has(pairKey)) {
          seenPairs.add(pairKey);
          rowIds.push(rowId);
        }
      }
      if (rowIds.length > 0) {
        fetchQueue.push({ fileEntry, rowIds });
        pumpMetaWorkers();
      }
    };

    try {
      await index.search(
        querySpec,
        (hits: SearchMatchHit[]) => {
          if (secondarySearchIdRef.current !== currentSecSearchId) return;
          for (let i = 0; i < hits.length; i++) {
            enqueueMatchedFile(hits[i].fileEntry, hits[i].rowIndices);
          }
        },
        () => secondarySearchIdRef.current !== currentSecSearchId
      );

      if (
        secondarySearchIdRef.current === currentSecSearchId &&
        (fetchQueue.length > 0 || activeMetaWorkers > 0)
      ) {
        await new Promise<void>((resolve) => {
          idleResolvers.push(resolve);
          checkMetaIdle();
        });
      }
    } catch (err) {
      console.error('Secondary search error', err);
    }

    flushUpdates();

    // Restore still-unfound targeted rows back to File Not Found; keep all other rows untouched
    setResults((prev: ResultRow[]) =>
      prev.map((row) => {
        if (
          missingQueryById.has(row.id) &&
          row.query === missingQueryById.get(row.id) &&
          row.status === 'Searching...'
        ) {
          return { ...row, status: 'File Not Found' as const };
        }
        return row;
      })
    );

    setIsSecondarySearching(false);
    if (secondarySearchIdRef.current === currentSecSearchId) {
      secondarySearchIdRef.current = 0;
      if (recoveredIds.size > 0) {
        showToast(
          `Found ${recoveredIds.size} previously missing ${
            recoveredIds.size === 1 ? 'file' : 'files'
          } in /${secondaryFolderLabel}.`,
          'success'
        );
      } else {
        showToast(`No missing files found in /${secondaryFolderLabel}.`, 'info');
      }
    }
  };

  const handlePaste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      // Only split by newline, comma, semicolon, or tabs. 
      // Do NOT split by spaces because valid filenames often contain spaces.
      const splitLines = text.split(/[\n\r,;\t]+/).map(l => l.trim()).filter(Boolean).join('\n');
      const newVal = fileNamesText ? fileNamesText + '\n' + splitLines : splitLines;
      changeFileNamesText(newVal);
    } catch (err) {
      showToast("Unable to read clipboard. Please ensure clipboard permission is granted.", "error");
    }
  };

  const toggleExtension = (ext: string) => {
    setSelectedExts(prev => 
      prev.includes(ext) ? prev.filter(e => e !== ext) : [...prev, ext]
    );
  };

  const handleOpenFile = async (handle: any) => {
    if (!handle) return;
    try {
      const file = await handle.getFile();
      const url = URL.createObjectURL(file);
      const link = document.createElement('a');
      link.href = url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      
      // Delay revocation to allow the new tab to load the blob
      setTimeout(() => URL.revokeObjectURL(url), 15000);
    } catch (error) {
      showToast("Failed to open file. Permissions may have been revoked.", "error");
      console.error(error);
    }
  };

  const handleOpenPreview = async (handle: any, quickPreview: boolean = false) => {
    if (!handle) return;
    try {
      let file = await handle.getFile();
      
      let urlSuffix = '';
      if (file.name.toLowerCase().endsWith('.pdf')) {
        file = new File([file], file.name, { type: 'application/pdf' });
        urlSuffix = '#view=Fit&pagemode=thumbs&toolbar=0';
      }
      const url = URL.createObjectURL(file);
      setPreviewModal({url: url + urlSuffix, file, quickPreview});
    } catch (error) {
      showToast("Failed to preview file.", "error");
    }
  };

  const executeSearch = async () => {
    if (isSearching) {
      isSearchingRef.current = false;
      searchIdRef.current = 0;
      return;
    }
    if (!dirHandle) {
      setFolderNotice({
        message: 'Please select a target folder before starting a search.',
        tone: 'warning',
      });
      return;
    }

    if (dirHandle.kind === 'directory') {
      const granted = await verifyFolderPermission(dirHandle, true);
      if (!granted) {
        setFolderNotice({
          message: 'Folder permission was revoked. Please re-select the folder.',
          tone: 'warning',
          showFallbackBtn: true,
        });
        return;
      }
    }

    const lines = fileNamesText.split('\n').map(l => l.trim()).filter(Boolean);
    if (lines.length === 0) {
      showToast("Please enter at least one file name to search.", "error");
      return;
    }

    // Reset any active secondary recovery search when starting a new initial search
    if (secondaryPreIndexTimerRef.current) {
      clearTimeout(secondaryPreIndexTimerRef.current);
      secondaryPreIndexTimerRef.current = null;
    }
    secondarySearchIdRef.current = 0;
    setIsSecondarySearching(false);
    setSecondaryNotice(null);
    if (secondaryDirIndexRef.current) {
      secondaryDirIndexRef.current.terminate();
      secondaryDirIndexRef.current = null;
    }
    setSecondaryDirHandle(null);

    const newResults: ResultRow[] = lines.map((name, idx) => ({
      id: idx,
      query: name,
      status: 'Searching...' as const,
      duplicates: 0,
      matches: [],
      sheetSize: 'A4',
      foundInSecondary: false,
    }));

    setResults(newResults);

    const currentSearchId = Date.now();
    searchIdRef.current = currentSearchId;
    isSearchingRef.current = true;
    setIsSearching(true);
    startTimeRef.current = performance.now();
    rafRef.current = requestAnimationFrame(updateTimer);

    const querySpec = compileSerializableQuery(
      lines.map((query, idx) => ({ idx, query })),
      selectedExts
    );

    const originalQueries = [...lines];
    // Always reuse the hot offline multi-worker directory index so repeat searches execute in milliseconds.
    // Users can trigger a fresh disk rescan anytime via the Refresh button in Step 01.
    const index = ensureDirectoryIndex(dirHandle, false, activeFolderKeyRef.current);

    // Batched UI state updater (flushes at most every ~35ms to prevent React re-render thrashing)
    const pendingRowUpdates = new Map<
      number,
      { matches: MatchData[]; detectedSize: string | null }
    >();
    let flushTimer: ReturnType<typeof setTimeout> | null = null;
    let hasFlushedFirst = false;

    const flushUpdates = () => {
      if (flushTimer !== null) {
        clearTimeout(flushTimer);
        flushTimer = null;
      }
      if (pendingRowUpdates.size === 0) return;

      const batchSnapshot = new Map(pendingRowUpdates);
      pendingRowUpdates.clear();

      setResults(prev => {
        const next = [...prev];
        let changed = false;

        batchSnapshot.forEach((update, idx) => {
          if (next[idx] && next[idx].query === originalQueries[idx]) {
            const row = { ...next[idx] };
            if (row.status === 'Searching...') row.status = 'Found';
            const merged = [...row.matches, ...update.matches];
            merged.sort((a, b) => b.lastModified - a.lastModified);
            row.matches = merged;
            row.duplicates = merged.length;
            if (update.detectedSize && row.sheetSize === 'A4') {
              row.sheetSize = update.detectedSize;
            }
            next[idx] = row;
            changed = true;
          }
        });

        return changed ? next : prev;
      });
    };

    const scheduleFlush = () => {
      if (!hasFlushedFirst) {
        hasFlushedFirst = true;
        flushUpdates();
        return;
      }
      if (flushTimer === null) {
        flushTimer = setTimeout(flushUpdates, 35);
      }
    };

    // High-throughput concurrent metadata & PDF sheet-size fetch pool (24 workers)
    const METADATA_CONCURRENCY = 24;
    const seenPairs = new Set<string>();
    const fetchQueue: { fileEntry: IndexedFile; indices: number[] }[] = [];
    let activeMetaWorkers = 0;
    const idleResolvers: (() => void)[] = [];

    const checkMetaIdle = () => {
      if (fetchQueue.length === 0 && activeMetaWorkers === 0) {
        while (idleResolvers.length > 0) {
          idleResolvers.pop()?.();
        }
      }
    };

    const pumpMetaWorkers = () => {
      while (activeMetaWorkers < METADATA_CONCURRENCY && fetchQueue.length > 0) {
        if (searchIdRef.current !== currentSearchId) {
          fetchQueue.length = 0;
          checkMetaIdle();
          return;
        }
        const job = fetchQueue.shift()!;
        activeMetaWorkers++;
        fetchFileMetaFast(job.fileEntry, index)
          .then((meta) => {
            if (searchIdRef.current !== currentSearchId) return;
            const matchData: MatchData = {
              handle: job.fileEntry.handle,
              path: job.fileEntry.path,
              lastModified: meta.lastModified,
              size: meta.size,
            };
            for (const idx of job.indices) {
              let entry = pendingRowUpdates.get(idx);
              if (!entry) {
                entry = { matches: [], detectedSize: null };
                pendingRowUpdates.set(idx, entry);
              }
              entry.matches.push(matchData);
              if (meta.sheetSize && (!entry.detectedSize || entry.detectedSize === 'A4')) {
                entry.detectedSize = meta.sheetSize;
              }
            }
            scheduleFlush();
          })
          .finally(() => {
            activeMetaWorkers--;
            pumpMetaWorkers();
            checkMetaIdle();
          });
      }
    };

    const enqueueMatchedFile = (fileEntry: IndexedFile, rawIndices: Iterable<number>) => {
      const indices: number[] = [];
      for (const idx of rawIndices) {
        const pairKey = `${idx}:${fileEntry.path}`;
        if (!seenPairs.has(pairKey)) {
          seenPairs.add(pairKey);
          indices.push(idx);
        }
      }
      if (indices.length > 0) {
        fetchQueue.push({ fileEntry, indices });
        pumpMetaWorkers();
      }
    };

    try {
      await index.search(
        querySpec,
        (hits: SearchMatchHit[]) => {
          if (searchIdRef.current !== currentSearchId) return;
          for (let i = 0; i < hits.length; i++) {
            enqueueMatchedFile(hits[i].fileEntry, hits[i].rowIndices);
          }
        },
        () => searchIdRef.current !== currentSearchId
      );

      // Wait for all in-flight concurrent metadata & PDF size fetches to complete
      if (searchIdRef.current === currentSearchId && (fetchQueue.length > 0 || activeMetaWorkers > 0)) {
        await new Promise<void>(resolve => {
          idleResolvers.push(resolve);
          checkMetaIdle();
        });
      }
    } catch (err) {
      console.error("Search iteration error", err);
    }

    flushUpdates();

    setResults(prev => prev.map((row, idx) => {
      // Only set to Not Found if it hasn't been edited
      if (row.status === 'Searching...' && row.query === originalQueries[idx]) {
        return { ...row, status: 'File Not Found' };
      }
      return row;
    }));

    isSearchingRef.current = false;
    cancelAnimationFrame(rafRef.current);
    updateTimer();
    setIsSearching(false);
  };

  const cycleFilter = (e: React.MouseEvent) => {
    e.stopPropagation();
    const filters = ['All', 'Found', 'File Not Found', 'Searching...'];
    const idx = filters.indexOf(statusFilter);
    setStatusFilter(filters[(idx + 1) % filters.length]);
  };

  const toggleSort = (key: SortField) => {
    if (sortConfig?.key === key) {
      if (sortConfig.dir === 'asc') setSortConfig({ key, dir: 'desc' });
      else setSortConfig(null);
    } else {
      setSortConfig({ key, dir: 'asc' });
    }
  };

  const toggleExpand = (id: number) => {
    const newSet = new Set(expandedRows);
    if (newSet.has(id)) newSet.delete(id);
    else newSet.add(id);
    setExpandedRows(newSet);
  };

  const handleDragStart = (e: React.DragEvent, id: number) => {
    setDraggedRowId(id);
    setSortConfig(null); // Reset sort when user manually reorders
    e.dataTransfer.effectAllowed = 'move';
  };

  const handleDragOver = (e: React.DragEvent, id: number) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (dragOverRowId !== id) {
      setDragOverRowId(id);
    }
  };

  const handleDrop = (e: React.DragEvent, id: number) => {
    e.preventDefault();
    if (draggedRowId !== null && draggedRowId !== id) {
      setResults(prev => {
        const newResults = [...prev];
        const draggedIndex = newResults.findIndex(r => r.id === draggedRowId);
        const targetIndex = newResults.findIndex(r => r.id === id);
        if (draggedIndex === -1 || targetIndex === -1) return prev;
        
        const [draggedItem] = newResults.splice(draggedIndex, 1);
        newResults.splice(targetIndex, 0, draggedItem);
        
        // Re-index and sync text
        const reindexed = newResults.map((r, idx) => ({ ...r, id: idx }));
        
        // Sync text area in the background
        const newText = reindexed.map(r => r.query).join('\n');
        setTimeout(() => {
          changeFileNamesText(newText);
        }, 0);
        
        return reindexed;
      });
    }
    setDraggedRowId(null);
    setDragOverRowId(null);
  };

  const handleRemoveRow = (rowId: number) => {
    setResults(prev => {
      const next = prev.filter(r => r.id !== rowId);
      const reindexed = next.map((r, idx) => ({ ...r, id: idx }));
      const newText = reindexed.map(r => r.query).join('\n');
      setTimeout(() => {
        changeFileNamesText(newText);
      }, 0);
      return reindexed;
    });
  };

  const handleAddRow = () => {
    const newId = results.length;
    setResults(prev => {
      const next = [...prev, {
        id: prev.length,
        query: 'New File',
        status: 'Searching...',
        duplicates: 0,
        matches: [],
        sheetSize: 'A4'
      } as any];
      
      const newText = next.map(r => r.query).join('\n');
      setTimeout(() => {
        changeFileNamesText(newText);
      }, 0);
      
      return next;
    });
    setTimeout(() => {
      searchSingleRow(newId, 'New File');
    }, 100);
  };

  const handleDragEnd = () => {
    setDraggedRowId(null);
    setDragOverRowId(null);
  };

  let displayResults = [...results];
  if (statusFilter !== 'All') {
    displayResults = displayResults.filter(r => r.status === statusFilter);
  }
  if (sortConfig) {
    displayResults.sort((a, b) => {
      let aVal: any = a[sortConfig.key];
      let bVal: any = b[sortConfig.key];
      if (a.status === 'Searching...') return 1;
      if (aVal < bVal) return sortConfig.dir === 'asc' ? -1 : 1;
      if (aVal > bVal) return sortConfig.dir === 'asc' ? 1 : -1;
      return 0;
    });
  }

  // Derived display counts for UI presentation only
  const queryLineCount = fileNamesText.split('\n').map(l => l.trim()).filter(Boolean).length;
  const foundCount = results.filter(r => r.matches.length > 0 || r.status === 'Found').length;
  const notFoundCount = results.filter(r => r.status === 'File Not Found' && r.matches.length === 0).length;
  const successRate = results.length > 0 ? ((foundCount / results.length) * 100).toFixed(1) : '0.0';
  const hasValidSelection = results.some(r => selectedRows.has(r.id) && r.matches.length > 0);

  const selectFieldClass = `h-9 px-3 text-sm rounded-lg border outline-none transition-colors ${
    theme === 'neon'
      ? 'bg-[#05080f] border-cyan-400/25 text-cyan-50 focus:border-cyan-300'
      : theme === 'dark'
      ? 'bg-[#0b0e14] border-white/[0.1] text-zinc-100 focus:border-[#e0b84c]/60'
      : 'bg-white border-slate-200 text-slate-800 focus:border-blue-600'
  }`;

  return (
    <div className={`min-h-screen transition-colors duration-300 font-sans ${getStyles(theme, 'bg')} flex flex-col`}>
      {/* Top Workstation Header */}
      <header className={`sticky top-0 z-30 border-b backdrop-blur-md transition-colors duration-300 ${getStyles(theme, 'header')}`}>
        <div className="max-w-[1360px] mx-auto h-16 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-8">
          {/* Zone 1: Brand Mark */}
          <div className="flex items-center gap-3 whitespace-nowrap shrink-0">
            <motion.div initial={{ y: -8, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ duration: 0.35 }}>
              <AnimatedLogo theme={theme} />
            </motion.div>
            <h1 className="font-display text-[22px] tracking-tight leading-none whitespace-nowrap shrink-0">
              <span className={`font-extrabold ${theme === 'neon' ? 'text-cyan-300' : theme === 'dark' ? 'text-white' : 'text-slate-950'}`}>
                Hook
              </span>
              <span className={`font-medium ${theme === 'neon' ? 'text-cyan-100/70' : theme === 'dark' ? 'text-zinc-400' : 'text-slate-500'}`}>
                Files
              </span>
            </h1>
          </div>

          {/* Zone 2: Clean Theme Segmented Control */}
          <div
            role="group"
            aria-label="Theme selection"
            className={`inline-flex items-center p-1 rounded-xl border shrink-0 ${
              theme === 'neon'
                ? 'bg-[#08101c] border-cyan-400/25'
                : theme === 'dark'
                ? 'bg-[#12151c] border-white/[0.08]'
                : 'bg-slate-100/90 border-slate-200/80'
            }`}
          >
            <button
              onClick={() => setTheme('light')}
              title="Light theme"
              aria-label="Light theme"
              className={`h-8 px-2.5 flex items-center gap-1.5 rounded-lg text-xs font-medium transition-all duration-150 whitespace-nowrap shrink-0 ${
                theme === 'light'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : theme === 'neon'
                  ? 'text-cyan-300/60 hover:text-cyan-100'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Sun size={15} className={theme === 'light' ? 'text-amber-500' : ''} />
              <span className="hidden sm:inline">Light</span>
            </button>
            <button
              onClick={() => setTheme('dark')}
              title="Dark theme"
              aria-label="Dark theme"
              className={`h-8 px-2.5 flex items-center gap-1.5 rounded-lg text-xs font-medium transition-all duration-150 whitespace-nowrap shrink-0 ${
                theme === 'dark'
                  ? 'bg-white/[0.1] text-[#e0b84c] shadow-sm'
                  : theme === 'neon'
                  ? 'text-cyan-300/60 hover:text-cyan-100'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              <Moon size={15} />
              <span className="hidden sm:inline">Dark</span>
            </button>
            <button
              onClick={() => setTheme('neon')}
              title="Neon terminal theme"
              aria-label="Neon theme"
              className={`h-8 px-2.5 flex items-center gap-1.5 rounded-lg text-xs font-medium transition-all duration-150 whitespace-nowrap shrink-0 ${
                theme === 'neon'
                  ? 'bg-cyan-400/20 text-cyan-200 border border-cyan-400/40'
                  : theme === 'dark'
                  ? 'text-zinc-400 hover:text-cyan-300'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              <Zap size={15} />
              <span className="hidden sm:inline">Neon</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content Container */}
      <main className="max-w-[1360px] mx-auto w-full flex-1 px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-6">
        {/* Compact Workspace Title Row */}
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-2">
          <div>
            <h2 className={`font-display text-2xl sm:text-[26px] font-bold tracking-tight text-balance ${getStyles(theme, 'text')}`}>
              Local Batch File &amp; Drawing Finder
            </h2>
            <p className={`text-sm mt-1 ${getStyles(theme, 'textMuted')}`}>
              Scan local folders against drawing lists, resolve duplicates, and package print-ready PDFs.
            </p>
          </div>
          <div className={`flex items-center gap-2 text-xs whitespace-nowrap ${getStyles(theme, 'textMuted')}`}>
            <span>Client-side execution</span>
            <span aria-hidden="true">·</span>
            <span>Files stay on your device</span>
          </div>
        </div>

        {/* Unified Precision Setup Workbench */}
        <section className={`${getStyles(theme, 'panel')} overflow-hidden`}>
          <div className="grid grid-cols-1 lg:grid-cols-12">
            {/* Left Column: Step 01 (Directory) + Step 03 (Extensions) */}
            <div className={`lg:col-span-5 flex flex-col divide-y ${getStyles(theme, 'divider')} lg:border-r ${getStyles(theme, 'divider')}`}>
              {/* Step 01: Target Directory */}
              <div className="p-6 sm:p-7 space-y-4">
                <div className="flex items-baseline justify-between gap-3">
                  <div>
                    <h3 className={`font-display text-[15px] font-semibold ${getStyles(theme, 'text')}`}>
                      <span className={`font-mono text-xs mr-2 ${theme === 'neon' ? 'text-cyan-400' : theme === 'dark' ? 'text-[#e0b84c]' : 'text-blue-600'}`}>
                        01.
                      </span>
                      Select Target Directory
                    </h3>
                    <p className={`text-xs mt-1 ${getStyles(theme, 'textMuted')}`}>
                      Pick the root folder to recursively scan locally.
                    </p>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
                  <input
                    ref={fallbackFolderInputRef}
                    type="file"
                    multiple
                    className="hidden"
                    onChange={handleFallbackFolderChange}
                    {...({ webkitdirectory: '', directory: '' } as any)}
                  />
                  <button
                    onClick={handleSelectFolder}
                    disabled={isPickingFolder}
                    className={`${getStyles(theme, 'btn')} h-10 px-4 inline-flex items-center justify-center gap-2 text-sm font-medium whitespace-nowrap shrink-0 disabled:opacity-60 disabled:cursor-wait`}
                  >
                    {isPickingFolder ? (
                      <Loader2 size={17} className="animate-spin" />
                    ) : (
                      <FolderOpen size={17} />
                    )}
                    <span>{isPickingFolder ? 'Opening...' : 'Choose Folder'}</span>
                  </button>

                  <div
                    className={`flex-1 min-w-0 h-10 px-3.5 rounded-xl border flex items-center ${
                      theme === 'neon'
                        ? 'bg-[#05080f] border-cyan-400/20'
                        : theme === 'dark'
                        ? 'bg-[#0b0e14] border-white/[0.08]'
                        : 'bg-slate-50/80 border-slate-200/80'
                    }`}
                  >
                    {dirHandle ? (
                      <div className="relative flex-1 min-w-0 flex items-center justify-between gap-2">
                        <span
                          onClick={() => handleCopyPath(`/${dirHandle.name}`)}
                          className={`font-mono text-xs font-medium max-w-full truncate cursor-pointer hover:opacity-75 transition-opacity ${
                            theme === 'neon' ? 'text-cyan-300' : getStyles(theme, 'text')
                          }`}
                          title="Click to copy folder path"
                        >
                          /{dirHandle.name}
                        </span>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <AnimatePresence>
                            {copiedPath === `/${dirHandle.name}` && (
                              <motion.div
                                initial={{ opacity: 0, y: 4 }}
                                animate={{ opacity: 1, y: 0 }}
                                exit={{ opacity: 0, y: 4 }}
                                transition={{ duration: 0.15 }}
                                className={`shrink-0 px-2 py-0.5 rounded-md text-[11px] font-medium whitespace-nowrap inline-flex items-center gap-1 ${
                                  theme === 'neon'
                                    ? 'bg-cyan-400 text-[#041017]'
                                    : theme === 'dark'
                                    ? 'bg-[#e0b84c] text-[#090b0f]'
                                    : 'bg-slate-900 text-white'
                                }`}
                              >
                                <Check size={11} /> Copied
                              </motion.div>
                            )}
                          </AnimatePresence>
                          {dirHandle.kind === 'directory' && (
                            <button
                              type="button"
                              onClick={handleRefreshFolderIndex}
                              title="Rescan folder for newly added files"
                              aria-label="Rescan folder"
                              className={`p-1 rounded-lg transition-colors ${
                                theme === 'neon'
                                  ? 'text-cyan-300/70 hover:text-cyan-200 hover:bg-cyan-400/10'
                                  : theme === 'dark'
                                  ? 'text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06]'
                                  : 'text-slate-400 hover:text-slate-800 hover:bg-slate-200/60'
                              }`}
                            >
                              <RefreshCw size={13} />
                            </button>
                          )}
                        </div>
                      </div>
                    ) : (
                      <span className={`text-xs truncate ${getStyles(theme, 'textMuted')}`}>
                        No folder selected
                      </span>
                    )}
                  </div>
                </div>

                {/* Non-blocking inline folder notice with 1-click compatibility picker escape hatch */}
                <AnimatePresence>
                  {folderNotice && (
                    <motion.div
                      initial={{ opacity: 0, y: -4 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -4 }}
                      transition={{ duration: 0.15 }}
                      className={`px-3 py-2.5 rounded-xl border text-xs flex flex-wrap items-center justify-between gap-2 ${
                        folderNotice.tone === 'error'
                          ? theme === 'neon'
                            ? 'bg-rose-950/40 border-rose-400/35 text-rose-200'
                            : theme === 'dark'
                            ? 'bg-rose-500/10 border-rose-400/25 text-rose-200'
                            : 'bg-rose-50 border-rose-200 text-rose-800'
                          : folderNotice.tone === 'warning'
                          ? theme === 'neon'
                            ? 'bg-amber-950/40 border-amber-400/35 text-amber-200'
                            : theme === 'dark'
                            ? 'bg-amber-500/10 border-amber-400/25 text-amber-200'
                            : 'bg-amber-50 border-amber-200 text-amber-800'
                          : theme === 'neon'
                          ? 'bg-cyan-950/40 border-cyan-400/25 text-cyan-200'
                          : theme === 'dark'
                          ? 'bg-white/[0.04] border-white/[0.1] text-zinc-300'
                          : 'bg-slate-50 border-slate-200 text-slate-700'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0 flex-1">
                        <AlertCircle size={14} className="shrink-0 opacity-80" />
                        <span className="leading-snug">{folderNotice.message}</span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {folderNotice.showFallbackBtn && (
                          <button
                            type="button"
                            onClick={openCompatibilityFolderPicker}
                            className={`px-2.5 py-1 rounded-lg border text-[11px] font-medium transition-colors whitespace-nowrap ${
                              theme === 'neon'
                                ? 'border-cyan-400/40 bg-cyan-400/15 text-cyan-100 hover:bg-cyan-400/25'
                                : theme === 'dark'
                                ? 'border-[#e0b84c]/40 bg-[#e0b84c]/15 text-[#e0b84c] hover:bg-[#e0b84c]/25'
                                : 'border-slate-300 bg-white text-slate-900 hover:bg-slate-100'
                            }`}
                          >
                            Use compatibility picker
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setFolderNotice(null)}
                          className="p-0.5 opacity-60 hover:opacity-100 transition-opacity"
                          aria-label="Dismiss notice"
                        >
                          <X size={13} />
                        </button>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>

                {/* Cross-tab recent folders (instant 1-click reuse without OS picker contention) */}
                {recentFolders.length > 0 && (
                  <div className="space-y-1.5 pt-0.5">
                    <div className={`flex items-center gap-1.5 text-[11px] font-medium ${getStyles(theme, 'textMuted')}`}>
                      <Clock size={11} />
                      <span>Recent folders</span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {recentFolders.map((entry) => {
                        const isActive = dirHandle?.name === entry.name && dirHandle?.kind === 'directory';
                        return (
                          <div
                            key={entry.key}
                            onClick={() => handleSelectRecentFolder(entry)}
                            role="button"
                            tabIndex={0}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                handleSelectRecentFolder(entry);
                              }
                            }}
                            title={`Switch to /${entry.name}`}
                            className={`group inline-flex items-center gap-1.5 max-w-[180px] pl-2.5 pr-1.5 py-1 rounded-lg border text-xs font-mono cursor-pointer transition-all duration-150 ${
                              isActive
                                ? theme === 'neon'
                                  ? 'bg-cyan-400/15 border-cyan-300/60 text-cyan-100'
                                  : theme === 'dark'
                                  ? 'bg-[#e0b84c]/15 border-[#e0b84c]/50 text-[#e0b84c]'
                                  : 'bg-slate-900 text-white border-slate-900'
                                : theme === 'neon'
                                ? 'bg-[#05080f] border-cyan-400/20 text-cyan-200/80 hover:border-cyan-300/50 hover:text-cyan-50'
                                : theme === 'dark'
                                ? 'bg-white/[0.03] border-white/[0.08] text-zinc-300 hover:bg-white/[0.07] hover:text-white'
                                : 'bg-slate-50 border-slate-200/90 text-slate-700 hover:bg-slate-100 hover:text-slate-950'
                            }`}
                          >
                            <span className="truncate">/{entry.name}</span>
                            <button
                              type="button"
                              onClick={(e) => handleRemoveRecentFolder(e, entry.key)}
                              className="p-0.5 rounded opacity-50 hover:opacity-100 transition-opacity shrink-0"
                              title="Remove from recent folders"
                              aria-label={`Remove ${entry.name}`}
                            >
                              <X size={11} />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* Step 03: Refine Extensions */}
              <div className="p-6 sm:p-7 space-y-4 flex-1">
                <div className="flex items-baseline justify-between gap-3">
                  <div>
                    <h3 className={`font-display text-[15px] font-semibold ${getStyles(theme, 'text')}`}>
                      <span className={`font-mono text-xs mr-2 ${theme === 'neon' ? 'text-cyan-400' : theme === 'dark' ? 'text-[#e0b84c]' : 'text-blue-600'}`}>
                        03.
                      </span>
                      Refine Extensions
                    </h3>
                    <p className={`text-xs mt-1 ${getStyles(theme, 'textMuted')}`}>
                      Extensions appended automatically to plain queries.
                    </p>
                  </div>
                  <span className={`text-xs font-mono tabular-nums shrink-0 ${getStyles(theme, 'textMuted')}`}>
                    {selectedExts.length} active
                  </span>
                </div>

                <div className="flex flex-wrap gap-2">
                  {EXTENSIONS.map(ext => {
                    const isSelected = selectedExts.includes(ext);
                    return (
                      <button
                        key={ext}
                        onClick={() => toggleExtension(ext)}
                        className={`px-3 py-1.5 text-xs font-mono font-medium rounded-lg border transition-all duration-150 whitespace-nowrap shrink-0 ${
                          isSelected
                            ? theme === 'neon'
                              ? 'bg-cyan-400 text-[#041017] border-cyan-300 shadow-[0_0_12px_-2px_rgba(34,211,238,0.6)]'
                              : theme === 'dark'
                              ? 'bg-[#e0b84c] text-[#090b0f] border-[#e0b84c]'
                              : 'bg-slate-900 text-white border-slate-900 shadow-xs'
                            : theme === 'neon'
                            ? 'bg-[#05080f] border-cyan-400/20 text-cyan-200/75 hover:border-cyan-300/60 hover:text-cyan-50'
                            : theme === 'dark'
                            ? 'bg-white/[0.03] border-white/[0.08] text-zinc-400 hover:bg-white/[0.07] hover:text-zinc-100'
                            : 'bg-slate-50 border-slate-200/90 text-slate-600 hover:bg-slate-100 hover:text-slate-950'
                        }`}
                      >
                        {ext}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Right Column: Step 02 (File Names Editor) */}
            <div className="lg:col-span-7 p-6 sm:p-7 flex flex-col space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <h3 className={`font-display text-[15px] font-semibold whitespace-nowrap ${getStyles(theme, 'text')}`}>
                    <span className={`font-mono text-xs mr-2 ${theme === 'neon' ? 'text-cyan-400' : theme === 'dark' ? 'text-[#e0b84c]' : 'text-blue-600'}`}>
                      02.
                    </span>
                    File Names
                  </h3>
                  <button
                    onClick={() => setShowInfo(true)}
                    title="Supported Search Types"
                    className={`inline-flex items-center gap-1 text-xs font-medium px-2 py-1 rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      theme === 'neon'
                        ? 'text-cyan-300/80 hover:text-cyan-200 hover:bg-cyan-400/10'
                        : theme === 'dark'
                        ? 'text-zinc-400 hover:text-[#e0b84c] hover:bg-white/5'
                        : 'text-slate-500 hover:text-blue-600 hover:bg-slate-100'
                    }`}
                  >
                    <Info size={14} />
                    <span>Syntax</span>
                  </button>
                </div>

                {/* Editor Action Controls */}
                <div className="flex items-center gap-1.5 flex-wrap sm:flex-nowrap">
                  <button
                    title="Undo"
                    onClick={handleUndo}
                    disabled={historyIdx === 0}
                    className={`h-8 w-8 inline-flex items-center justify-center rounded-lg border transition-colors shrink-0 ${
                      historyIdx === 0 ? 'opacity-30 cursor-not-allowed' : ''
                    } ${getStyles(theme, 'btn')}`}
                  >
                    <Undo2 size={15} />
                  </button>
                  <button
                    title="Redo"
                    onClick={handleRedo}
                    disabled={historyIdx === history.length - 1}
                    className={`h-8 w-8 inline-flex items-center justify-center rounded-lg border transition-colors shrink-0 ${
                      historyIdx === history.length - 1 ? 'opacity-30 cursor-not-allowed' : ''
                    } ${getStyles(theme, 'btn')}`}
                  >
                    <Redo2 size={15} />
                  </button>
                  <div className={`w-px h-5 mx-1 ${theme === 'neon' ? 'bg-cyan-400/20' : theme === 'dark' ? 'bg-white/10' : 'bg-slate-200'}`} />
                  <button
                    title="Clear all names"
                    onClick={handleClear}
                    className={`h-8 w-8 inline-flex items-center justify-center rounded-lg border transition-colors shrink-0 hover:!text-rose-500 hover:!border-rose-500/40 ${getStyles(theme, 'btn')}`}
                  >
                    <Trash2 size={15} />
                  </button>
                  <button
                    onClick={handlePaste}
                    className={`h-8 px-3 inline-flex items-center gap-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      theme === 'neon'
                        ? 'bg-cyan-400/15 text-cyan-200 border border-cyan-400/35 hover:bg-cyan-400/25'
                        : theme === 'dark'
                        ? 'bg-[#e0b84c]/15 text-[#e0b84c] border border-[#e0b84c]/30 hover:bg-[#e0b84c]/25'
                        : 'bg-blue-50 text-blue-700 border border-blue-200/80 hover:bg-blue-100/80'
                    }`}
                  >
                    <ClipboardPaste size={14} />
                    <span>Paste</span>
                  </button>
                </div>
              </div>

              <div className="relative flex-1 flex flex-col">
                <textarea
                  value={fileNamesText}
                  onChange={(e) => changeFileNamesText(e.target.value)}
                  placeholder={"part_01\nassembly_02\nsketch_final.dwg"}
                  className={`w-full flex-1 min-h-[220px] lg:min-h-[260px] resize-y font-mono text-[13px] leading-6 p-4 custom-scrollbar ${getStyles(theme, 'input')}`}
                />
                <div className={`flex items-center justify-between mt-2.5 text-xs ${getStyles(theme, 'textMuted')}`}>
                  <span>One query per line · supports exact names, wildcards (*, ?), and /regex/</span>
                  <span className="font-mono tabular-nums whitespace-nowrap ml-3">
                    {queryLineCount} {queryLineCount === 1 ? 'query' : 'queries'}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Integrated Workbench Action Bar */}
          <div className={`px-6 sm:px-7 py-4 border-t ${getStyles(theme, 'divider')} ${getStyles(theme, 'panelSubtle')} flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-4`}>
            <div className="flex items-center gap-5">
              <div className="flex items-center gap-2.5">
                <Play
                  size={15}
                  className={
                    isSearching
                      ? theme === 'neon'
                        ? 'text-cyan-400'
                        : theme === 'dark'
                        ? 'text-[#e0b84c]'
                        : 'text-blue-600'
                      : getStyles(theme, 'textMuted')
                  }
                />
                <div className="flex items-baseline gap-2">
                  <span className={`text-xs ${getStyles(theme, 'textMuted')}`}>Elapsed</span>
                  <span className={`font-mono text-base font-semibold tabular-nums tracking-tight ${getStyles(theme, 'text')}`}>
                    {(timerMs / 1000).toFixed(2)}s
                  </span>
                </div>
              </div>

              {dirHandle && (
                <div className={`hidden md:flex items-center gap-2 text-xs ${getStyles(theme, 'textMuted')}`}>
                  <span aria-hidden="true">·</span>
                  <span>Directory ready</span>
                </div>
              )}
            </div>

            <button
              onClick={executeSearch}
              className={`h-11 px-7 inline-flex items-center justify-center gap-2.5 text-sm whitespace-nowrap shrink-0 cursor-pointer ${
                isSearching
                  ? 'bg-rose-600 hover:bg-rose-700 text-white border border-rose-500 rounded-xl font-semibold shadow-[0_8px_20px_-8px_rgba(225,29,72,0.55)] transition-all duration-150'
                  : getStyles(theme, 'btnPrimary')
              }`}
            >
              {isSearching ? <XCircle size={18} /> : <Search size={18} />}
              <span>{isSearching ? 'Stop Searching' : 'Search Files'}</span>
            </button>
          </div>
        </section>

        {/* Unified Architectural Summary KPI Strip */}
        {results.length > 0 && (
          <motion.section
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.2 }}
            className={`${getStyles(theme, 'panel')} overflow-hidden`}
            aria-label="File Search Summary"
          >
            <div className={`grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x ${getStyles(theme, 'divider')}`}>
              {/* Metric 1: Total Files */}
              <div className="px-6 py-4 flex flex-col justify-between gap-1">
                <span className={`text-xs font-medium ${getStyles(theme, 'textMuted')}`}>Total Files</span>
                <span className={`font-mono text-2xl font-bold tabular-nums ${getStyles(theme, 'text')}`}>
                  {results.length}
                </span>
              </div>

              {/* Metric 2: Found */}
              <div className="px-6 py-4 flex flex-col justify-between gap-1">
                <span className={`text-xs font-medium ${getStyles(theme, 'textMuted')}`}>Found</span>
                <span className={`font-mono text-2xl font-bold tabular-nums ${theme === 'neon' ? 'text-emerald-400' : theme === 'dark' ? 'text-emerald-400' : 'text-emerald-600'}`}>
                  {foundCount}
                </span>
              </div>

              {/* Metric 3: Success Rate */}
              <div className="px-6 py-4 flex flex-col justify-between gap-1">
                <span className={`text-xs font-medium ${getStyles(theme, 'textMuted')}`}>Success Rate</span>
                <span className={`font-mono text-2xl font-bold tabular-nums ${theme === 'neon' ? 'text-cyan-300' : theme === 'dark' ? 'text-[#e0b84c]' : 'text-blue-600'}`}>
                  {successRate}%
                </span>
              </div>

              {/* Metric 4: Not Found */}
              <div className="px-6 py-4 flex flex-col justify-between gap-1">
                <span className={`text-xs font-medium ${getStyles(theme, 'textMuted')}`}>Not Found</span>
                <span className={`font-mono text-2xl font-bold tabular-nums ${theme === 'neon' ? 'text-rose-400' : theme === 'dark' ? 'text-rose-400' : 'text-rose-600'}`}>
                  {notFoundCount}
                </span>
              </div>

              {/* Metric 5: Search Status */}
              <div className="px-6 py-4 flex flex-col justify-between gap-1 col-span-2 sm:col-span-2 lg:col-span-1">
                <span className={`text-xs font-medium ${getStyles(theme, 'textMuted')}`}>Search Status</span>
                <div className="pt-0.5">
                  {isSearching ? (
                    <span className={`inline-flex items-center gap-2 font-mono text-sm font-semibold ${theme === 'neon' ? 'text-cyan-300' : theme === 'dark' ? 'text-[#e0b84c]' : 'text-blue-600'}`}>
                      <Loader2 size={16} className="animate-spin shrink-0" />
                      <span>Searching<AnimatedDots /></span>
                    </span>
                  ) : (
                    <span className={`inline-flex items-center gap-1.5 font-mono text-sm font-semibold ${theme === 'neon' ? 'text-emerald-400' : theme === 'dark' ? 'text-emerald-400' : 'text-emerald-700'}`}>
                      <CheckCircle2 size={16} className="shrink-0" />
                      <span>Completed</span>
                    </span>
                  )}
                </div>
              </div>
            </div>
          </motion.section>
        )}

        {/* Realtime Results Data Grid */}
        {results.length > 0 && (
          <motion.section
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.2 }}
            className={`${getStyles(theme, 'panel')} overflow-hidden`}
          >
            {/* Table Toolbar */}
            <div className={`px-6 py-4 border-b ${getStyles(theme, 'divider')} flex flex-col xl:flex-row xl:items-center justify-between gap-4`}>
              <div className="flex items-center flex-wrap gap-3">
                <h2 className={`font-display text-base font-semibold ${getStyles(theme, 'text')}`}>
                  Search Results
                </h2>
                {selectedRows.size > 0 && (
                  <span className={`text-xs font-mono tabular-nums ${getStyles(theme, 'textMuted')}`}>
                    · {selectedRows.size} selected
                  </span>
                )}
                {(sortConfig || statusFilter !== 'All') && (
                  <button
                    onClick={() => { setSortConfig(null); setStatusFilter('All'); }}
                    className="inline-flex items-center gap-1 text-xs font-medium text-rose-500 hover:text-rose-600 transition-colors whitespace-nowrap"
                  >
                    <XCircle size={13} />
                    <span>Clear Filters &amp; Sort</span>
                  </button>
                )}
              </div>

              {/* Bulk Actions */}
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  disabled={!hasValidSelection}
                  onClick={handleCombineFiles}
                  className={`h-9 px-3.5 inline-flex items-center gap-2 text-[13px] font-medium whitespace-nowrap shrink-0 disabled:opacity-35 disabled:cursor-not-allowed ${getStyles(theme, 'btn')}`}
                >
                  <Layers size={14} />
                  <span>Combine Files</span>
                </button>
                <button
                  disabled={!hasValidSelection}
                  onClick={handleCopyAll}
                  className={`h-9 px-3.5 inline-flex items-center gap-2 text-[13px] font-medium whitespace-nowrap shrink-0 disabled:opacity-35 disabled:cursor-not-allowed ${getStyles(theme, 'btn')}`}
                >
                  <Copy size={14} />
                  <span>Copy All</span>
                </button>
                <button
                  disabled={!hasValidSelection}
                  onClick={handlePrintAll}
                  className={`h-9 px-3.5 inline-flex items-center gap-2 text-[13px] font-medium rounded-xl border transition-all duration-150 whitespace-nowrap shrink-0 disabled:opacity-35 disabled:cursor-not-allowed ${
                    showPrintSettings
                      ? theme === 'neon'
                        ? 'bg-emerald-400/20 border-emerald-400 text-emerald-300'
                        : theme === 'dark'
                        ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-300'
                        : 'bg-emerald-600 border-emerald-600 text-white'
                      : theme === 'neon'
                      ? 'bg-emerald-950/30 border-emerald-400/35 text-emerald-300 hover:bg-emerald-400/15'
                      : theme === 'dark'
                      ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-400 hover:bg-emerald-500/20'
                      : 'bg-emerald-50 border-emerald-200 text-emerald-700 hover:bg-emerald-100/80'
                  }`}
                >
                  <Printer size={14} />
                  <span>Print All</span>
                </button>
                <button
                  disabled={!hasValidSelection}
                  onClick={handleDownloadZip}
                  className={`h-9 px-3.5 inline-flex items-center gap-2 text-[13px] font-medium rounded-xl border transition-all duration-150 whitespace-nowrap shrink-0 disabled:opacity-35 disabled:cursor-not-allowed ${
                    theme === 'neon'
                      ? 'bg-fuchsia-950/30 border-fuchsia-400/35 text-fuchsia-300 hover:bg-fuchsia-400/15'
                      : theme === 'dark'
                      ? 'bg-blue-500/10 border-blue-400/25 text-blue-400 hover:bg-blue-500/20'
                      : 'bg-blue-50 border-blue-200 text-blue-700 hover:bg-blue-100/80'
                  }`}
                >
                  <Archive size={14} />
                  <span>Download as Zip</span>
                </button>
              </div>
            </div>

            {/* Print Settings Drawer */}
            <AnimatePresence>
              {showPrintSettings && (
                <motion.div
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: 'auto', opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={{ duration: 0.2 }}
                  className={`overflow-hidden border-b ${getStyles(theme, 'divider')} ${getStyles(theme, 'panelSubtle')}`}
                >
                  <div className="p-6 space-y-5">
                    <div className="flex items-center justify-between">
                      <h3 className={`font-display text-sm font-semibold ${getStyles(theme, 'text')}`}>
                        Batch Print Configuration
                      </h3>
                      <button
                        onClick={() => setShowPrintSettings(false)}
                        className={`text-xs font-medium ${getStyles(theme, 'textMuted')} hover:opacity-100`}
                      >
                        Close
                      </button>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                      <div className="flex flex-col gap-1.5">
                        <label htmlFor="print-destination" className={`text-xs font-medium ${getStyles(theme, 'textMuted')}`}>
                          Destination
                        </label>
                        <select id="print-destination" className={selectFieldClass}>
                          <option>PDF</option>
                          <option>Printer 1</option>
                        </select>
                      </div>
                      <div className="flex flex-col gap-1.5">
                        <label htmlFor="print-copies" className={`text-xs font-medium ${getStyles(theme, 'textMuted')}`}>
                          Copies
                        </label>
                        <input id="print-copies" type="number" defaultValue="1" className={`${selectFieldClass} font-mono tabular-nums`} />
                      </div>
                      <div className="flex flex-col gap-1.5">
                        <label htmlFor="print-layout" className={`text-xs font-medium ${getStyles(theme, 'textMuted')}`}>
                          Layout
                        </label>
                        <select id="print-layout" className={selectFieldClass}>
                          <option>Auto</option>
                          <option>Portrait</option>
                          <option>Landscape</option>
                        </select>
                      </div>
                      <div className="flex flex-col gap-1.5">
                        <label htmlFor="print-color" className={`text-xs font-medium ${getStyles(theme, 'textMuted')}`}>
                          Color
                        </label>
                        <select id="print-color" className={selectFieldClass}>
                          <option>Color</option>
                          <option>Black and White</option>
                        </select>
                      </div>
                      <div className="flex flex-col gap-1.5">
                        <label htmlFor="print-paper-size" className={`text-xs font-medium ${getStyles(theme, 'textMuted')}`}>
                          Paper size
                        </label>
                        <select id="print-paper-size" className={selectFieldClass}>
                          <option>Auto</option>
                          <option>A0</option>
                          <option>A1</option>
                          <option>A2</option>
                          <option>A3</option>
                          <option>A4</option>
                          <option>A5</option>
                        </select>
                      </div>
                      <div className="flex flex-col gap-1.5">
                        <label htmlFor="print-margins" className={`text-xs font-medium ${getStyles(theme, 'textMuted')}`}>
                          Margins
                        </label>
                        <select id="print-margins" className={selectFieldClass}>
                          <option>Default</option>
                          <option>None</option>
                          <option>Minimum</option>
                        </select>
                      </div>
                      <div className="flex flex-col gap-1.5">
                        <label htmlFor="print-scale" className={`text-xs font-medium ${getStyles(theme, 'textMuted')}`}>
                          Scale (%)
                        </label>
                        <input id="print-scale" type="number" defaultValue="100" className={`${selectFieldClass} font-mono tabular-nums`} />
                      </div>
                      <div className="flex flex-col gap-1.5">
                        <label htmlFor="print-two-sided" className={`text-xs font-medium ${getStyles(theme, 'textMuted')}`}>
                          Two-sided
                        </label>
                        <select id="print-two-sided" className={selectFieldClass}>
                          <option>Off</option>
                          <option>Long edge</option>
                          <option>Short edge</option>
                        </select>
                      </div>
                    </div>

                    <div className="flex items-center justify-end gap-3 pt-1">
                      <button
                        onClick={() => setShowPrintSettings(false)}
                        className={`h-9 px-4 text-xs font-medium ${getStyles(theme, 'btn')}`}
                      >
                        Cancel
                      </button>
                      <button
                        onClick={async () => {
                          const layout = (document.getElementById('print-layout') as HTMLSelectElement).value;
                          const paperSize = (document.getElementById('print-paper-size') as HTMLSelectElement).value;
                          setShowPrintSettings(false);
                          await executePrintJob(layout, paperSize);
                        }}
                        className={`h-9 px-5 inline-flex items-center gap-2 text-xs ${getStyles(theme, 'btnPrimary')}`}
                      >
                        <Printer size={14} />
                        <span>Execute Print</span>
                      </button>
                    </div>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {/* High-Density Data Table */}
            <div className="overflow-x-auto custom-scrollbar">
              <table className="w-full text-sm text-left border-collapse">
                <thead className={getStyles(theme, 'theadBg')}>
                  <tr>
                    <th className={`py-3 pl-4 pr-1 w-8 ${getStyles(theme, 'th')}`} />
                    <th className={`py-3 px-2 w-10 ${getStyles(theme, 'th')}`}>
                      <input
                        type="checkbox"
                        checked={selectedRows.size === results.length && results.length > 0}
                        onChange={toggleAllSelection}
                        aria-label="Select All"
                        title="Select All"
                        className={`w-4 h-4 rounded cursor-pointer align-middle ${
                          theme === 'neon'
                            ? 'accent-cyan-400'
                            : theme === 'dark'
                            ? 'accent-[#e0b84c]'
                            : 'accent-slate-900'
                        }`}
                      />
                    </th>
                    <th className={`py-3 px-3 ${getStyles(theme, 'th')}`}>
                      <button
                        type="button"
                        className="inline-flex items-center gap-1.5 cursor-pointer group hover:opacity-100 transition-opacity"
                        onClick={() => toggleSort('query')}
                      >
                        <span>File Name</span>
                        <ArrowUpDown
                          size={13}
                          className={
                            sortConfig?.key === 'query'
                              ? theme === 'neon'
                                ? 'text-cyan-300 opacity-100'
                                : theme === 'dark'
                                ? 'text-[#e0b84c] opacity-100'
                                : 'text-blue-600 opacity-100'
                              : 'opacity-35 group-hover:opacity-100 transition-opacity'
                          }
                        />
                      </button>
                    </th>
                    <th className={`py-3 px-3 w-44 ${getStyles(theme, 'th')}`}>
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          className="inline-flex items-center gap-1.5 cursor-pointer group"
                          onClick={() => toggleSort('status')}
                        >
                          <span className="whitespace-nowrap">
                            Status {statusFilter !== 'All' && `(${statusFilter})`}
                          </span>
                          <ArrowUpDown
                            size={13}
                            className={
                              sortConfig?.key === 'status'
                                ? theme === 'neon'
                                  ? 'text-cyan-300 opacity-100'
                                  : theme === 'dark'
                                  ? 'text-[#e0b84c] opacity-100'
                                  : 'text-blue-600 opacity-100'
                                : 'opacity-35 group-hover:opacity-100 transition-opacity'
                            }
                          />
                        </button>
                        <button
                          onClick={cycleFilter}
                          className={`p-1 rounded-md transition-colors ${
                            statusFilter !== 'All'
                              ? theme === 'neon'
                                ? 'text-cyan-300 bg-cyan-400/15'
                                : theme === 'dark'
                                ? 'text-[#e0b84c] bg-[#e0b84c]/15'
                                : 'text-blue-600 bg-blue-50'
                              : 'opacity-50 hover:opacity-100'
                          }`}
                          title="Filter by Status"
                        >
                          <Filter size={13} />
                        </button>
                      </div>
                    </th>
                    <th className={`py-3 px-3 whitespace-nowrap ${getStyles(theme, 'th')}`}>
                      Sheet Size
                    </th>
                    <th className={`py-3 px-3 whitespace-nowrap ${getStyles(theme, 'th')}`}>
                      Date Modified
                    </th>
                    <th className={`py-3 px-3 text-center whitespace-nowrap ${getStyles(theme, 'th')}`}>
                      <button
                        type="button"
                        className="inline-flex items-center justify-center gap-1.5 cursor-pointer group"
                        onClick={() => toggleSort('duplicates')}
                      >
                        <span>Duplicates</span>
                        <ArrowUpDown
                          size={13}
                          className={
                            sortConfig?.key === 'duplicates'
                              ? theme === 'neon'
                                ? 'text-cyan-300 opacity-100'
                                : theme === 'dark'
                                ? 'text-[#e0b84c] opacity-100'
                                : 'text-blue-600 opacity-100'
                              : 'opacity-35 group-hover:opacity-100 transition-opacity'
                          }
                        />
                      </button>
                    </th>
                    <th className={`py-3 pl-3 pr-4 text-right ${getStyles(theme, 'th')}`}>
                      Action
                    </th>
                  </tr>
                </thead>
                <tbody>
                  <AnimatePresence>
                    {displayResults.map((row) => (
                      <ResultRowItem
                        key={row.id}
                        row={row}
                        theme={theme}
                        toggleExpand={toggleExpand}
                        expandedRows={expandedRows}
                        handleDragStart={handleDragStart}
                        handleDragOver={handleDragOver}
                        handleDrop={handleDrop}
                        handleDragEnd={handleDragEnd}
                        draggedRowId={draggedRowId}
                        dragOverRowId={dragOverRowId}
                        searchSingleRow={searchSingleRow}
                        handleOpenPreview={handleOpenPreview}
                        handleOpenFile={handleOpenFile}
                        setResults={setResults}
                        handleSetPrimary={handleSetPrimary}
                        handleRemoveRow={handleRemoveRow}
                        selectedRows={selectedRows}
                        toggleRowSelection={toggleRowSelection}
                      />
                    ))}
                  </AnimatePresence>
                  <tr>
                    <td colSpan={8} className="p-3">
                      <button
                        onClick={handleAddRow}
                        className={`w-full py-2.5 inline-flex items-center justify-center gap-2 rounded-xl border border-dashed text-xs font-medium transition-all duration-150 ${
                          theme === 'neon'
                            ? 'border-cyan-400/25 text-cyan-300/75 hover:border-cyan-300/60 hover:text-cyan-200 hover:bg-cyan-400/[0.06]'
                            : theme === 'dark'
                            ? 'border-white/[0.12] text-zinc-400 hover:border-white/[0.25] hover:text-zinc-200 hover:bg-white/[0.03]'
                            : 'border-slate-300 text-slate-500 hover:border-slate-400 hover:text-slate-800 hover:bg-slate-50'
                        }`}
                      >
                        <Plus size={15} />
                        <span>Add New Row</span>
                      </button>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </motion.section>
        )}

        {/* Secondary Recovery Search ("Still Not Found?") — shown after initial search if any files remain Not Found */}
        {results.length > 0 && !isSearching && (notFoundCount > 0 || isSecondarySearching) && (
          <motion.section
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.18 }}
            className={`${getStyles(theme, 'panel')} px-6 py-4 space-y-3`}
            aria-label="Search Missing Files in Another Folder"
          >
            <input
              ref={secondaryFallbackInputRef}
              type="file"
              multiple
              className="hidden"
              onChange={handleSecondaryFallbackChange}
              {...({ webkitdirectory: '', directory: '' } as any)}
            />

            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div className="flex items-center flex-wrap gap-3">
                <button
                  type="button"
                  onClick={handleSelectSecondaryFolder}
                  disabled={isPickingSecondaryFolder || isSecondarySearching}
                  className={`${getStyles(theme, 'btn')} h-10 px-4 inline-flex items-center justify-center gap-2 text-sm font-medium whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60 disabled:cursor-wait`}
                >
                  {isPickingSecondaryFolder ? (
                    <Loader2 size={16} className="animate-spin" />
                  ) : (
                    <FolderOpen size={16} />
                  )}
                  <span>{isPickingSecondaryFolder ? 'Opening...' : 'Still Not Found?'}</span>
                </button>
                <span className={`text-xs ${getStyles(theme, 'textMuted')}`}>
                  {isSecondarySearching
                    ? 'Searching missing files in selected folder...'
                    : `${notFoundCount} ${notFoundCount === 1 ? 'file' : 'files'} not found — pick another folder to search only missing items.`}
                </span>
              </div>

              {secondaryDirHandle && (
                <div className="flex items-center gap-2 min-w-0 md:max-w-md w-full md:w-auto">
                  <div
                    className={`flex-1 min-w-0 h-10 px-3.5 rounded-xl border flex items-center justify-between gap-2 ${
                      theme === 'neon'
                        ? 'bg-[#05080f] border-cyan-400/20'
                        : theme === 'dark'
                        ? 'bg-[#0b0e14] border-white/[0.08]'
                        : 'bg-slate-50/80 border-slate-200/80'
                    }`}
                  >
                    <span
                      onClick={() => handleCopyPath(`/${secondaryDirHandle.name}`)}
                      className={`font-mono text-xs font-medium max-w-full truncate cursor-pointer hover:opacity-75 transition-opacity ${
                        theme === 'neon' ? 'text-cyan-300' : getStyles(theme, 'text')
                      }`}
                      title={`/${secondaryDirHandle.name} (click to copy)`}
                    >
                      /{secondaryDirHandle.name}
                    </span>
                    <AnimatePresence>
                      {copiedPath === `/${secondaryDirHandle.name}` && (
                        <motion.div
                          initial={{ opacity: 0, y: 4 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, y: 4 }}
                          transition={{ duration: 0.15 }}
                          className={`shrink-0 px-2 py-0.5 rounded-md text-[11px] font-medium whitespace-nowrap inline-flex items-center gap-1 ${
                            theme === 'neon'
                              ? 'bg-cyan-400 text-[#041017]'
                              : theme === 'dark'
                              ? 'bg-[#e0b84c] text-[#090b0f]'
                              : 'bg-slate-900 text-white'
                          }`}
                        >
                          <Check size={11} /> Copied
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>

                  <button
                    type="button"
                    onClick={executeSecondarySearch}
                    title={
                      isSecondarySearching
                        ? 'Stop secondary search'
                        : 'Search Not Found files in this folder'
                    }
                    aria-label={
                      isSecondarySearching
                        ? 'Stop secondary search'
                        : 'Search Not Found files in selected folder'
                    }
                    className={`h-10 w-10 inline-flex items-center justify-center shrink-0 cursor-pointer ${
                      isSecondarySearching
                        ? 'bg-rose-600 hover:bg-rose-700 text-white border border-rose-500 rounded-xl shadow-[0_6px_16px_-6px_rgba(225,29,72,0.55)] transition-all duration-150'
                        : getStyles(theme, 'btnPrimary')
                    }`}
                  >
                    {isSecondarySearching ? (
                      <Loader2 size={17} className="animate-spin" />
                    ) : (
                      <Search size={17} />
                    )}
                  </button>
                </div>
              )}
            </div>

            {/* Non-blocking inline notice for secondary folder picker */}
            <AnimatePresence>
              {secondaryNotice && (
                <motion.div
                  initial={{ opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.15 }}
                  className={`px-3 py-2.5 rounded-xl border text-xs flex flex-wrap items-center justify-between gap-2 ${
                    secondaryNotice.tone === 'error'
                      ? theme === 'neon'
                        ? 'bg-rose-950/40 border-rose-400/35 text-rose-200'
                        : theme === 'dark'
                        ? 'bg-rose-500/10 border-rose-400/25 text-rose-200'
                        : 'bg-rose-50 border-rose-200 text-rose-800'
                      : secondaryNotice.tone === 'warning'
                      ? theme === 'neon'
                        ? 'bg-amber-950/40 border-amber-400/35 text-amber-200'
                        : theme === 'dark'
                        ? 'bg-amber-500/10 border-amber-400/25 text-amber-200'
                        : 'bg-amber-50 border-amber-200 text-amber-800'
                      : theme === 'neon'
                      ? 'bg-cyan-950/40 border-cyan-400/25 text-cyan-200'
                      : theme === 'dark'
                      ? 'bg-white/[0.04] border-white/[0.1] text-zinc-300'
                      : 'bg-slate-50 border-slate-200 text-slate-700'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0 flex-1">
                    <AlertCircle size={14} className="shrink-0 opacity-80" />
                    <span className="leading-snug">{secondaryNotice.message}</span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {secondaryNotice.showFallbackBtn && (
                      <button
                        type="button"
                        onClick={openSecondaryCompatibilityPicker}
                        className={`px-2.5 py-1 rounded-lg border text-[11px] font-medium transition-colors whitespace-nowrap ${
                          theme === 'neon'
                            ? 'border-cyan-400/40 bg-cyan-400/15 text-cyan-100 hover:bg-cyan-400/25'
                            : theme === 'dark'
                            ? 'border-[#e0b84c]/40 bg-[#e0b84c]/15 text-[#e0b84c] hover:bg-[#e0b84c]/25'
                            : 'border-slate-300 bg-white text-slate-900 hover:bg-slate-100'
                        }`}
                      >
                        Use compatibility picker
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setSecondaryNotice(null)}
                      className="p-0.5 opacity-60 hover:opacity-100 transition-opacity"
                      aria-label="Dismiss notice"
                    >
                      <X size={13} />
                    </button>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </motion.section>
        )}
      </main>

      {/* Minimal Footer */}
      <footer className={`mt-10 border-t ${getStyles(theme, 'divider')} py-6 px-4 text-center text-xs ${getStyles(theme, 'textMuted')}`}>
        &copy; {new Date().getFullYear()} HookFiles. All rights reserved By Sourav K.
      </footer>

      {/* Preview Modal */}
      <AnimatePresence>
        {previewModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
            className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-5 bg-slate-950/75 backdrop-blur-sm"
            onClick={handleClosePreview}
          >
            <motion.div
              initial={{ scale: 0.98, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.98, opacity: 0 }}
              transition={{ duration: 0.18 }}
              onClick={e => e.stopPropagation()}
              className={`w-full h-full max-w-[1440px] flex flex-col rounded-2xl shadow-2xl overflow-hidden border ${
                theme === 'neon'
                  ? 'bg-[#070c16] border-cyan-400/40'
                  : theme === 'dark'
                  ? 'bg-[#12151c] border-white/[0.1]'
                  : 'bg-white border-slate-200'
              }`}
            >
              <div className={`flex items-center justify-between px-5 py-3.5 border-b ${getStyles(theme, 'divider')}`}>
                <div className="flex items-center gap-3 min-w-0">
                  <FileText size={17} className={getStyles(theme, 'textMuted')} />
                  <h3 className={`font-mono font-semibold truncate text-sm ${getStyles(theme, 'text')}`}>
                    {previewModal.file.name}
                  </h3>
                  <span className={`hidden sm:inline font-mono text-xs tabular-nums shrink-0 ${getStyles(theme, 'textMuted')}`}>
                    · {(previewModal.file.size / 1024).toFixed(1)} KB
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    onClick={() => {
                      const a = document.createElement('a');
                      a.href = previewModal.url.split('#')[0];
                      a.download = previewModal.file.name;
                      document.body.appendChild(a);
                      a.click();
                      document.body.removeChild(a);
                    }}
                    className={`h-9 px-3 inline-flex items-center gap-1.5 text-xs font-medium ${getStyles(theme, 'btn')}`}
                    title="Download"
                  >
                    <Download size={14} />
                    <span className="hidden sm:inline">Download</span>
                  </button>
                  <button
                    onClick={handleClosePreview}
                    className={`h-9 w-9 inline-flex items-center justify-center ${getStyles(theme, 'btn')}`}
                    title="Close Preview (Esc)"
                    aria-label="Close preview"
                  >
                    <X size={17} />
                  </button>
                </div>
              </div>
              <div className={`flex-1 overflow-hidden relative p-2 ${theme === 'light' ? 'bg-slate-100' : 'bg-black/40'}`}>
                {previewModal.file.type === 'application/pdf' || previewModal.file.name.toLowerCase().endsWith('.pdf') ? (
                  <object data={previewModal.url} type="application/pdf" className="w-full h-full border-0 bg-white rounded-lg shadow-sm">
                    <iframe src={previewModal.url} className="w-full h-full border-0 bg-white rounded-lg" title="Preview" />
                  </object>
                ) : (
                  <iframe src={previewModal.url} className="w-full h-full border-0 bg-white rounded-lg shadow-sm" title="Preview" />
                )}
              </div>
            </motion.div>
          </motion.div>
        )}

        {/* Search Syntax Info Modal */}
        {showInfo && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
            className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 bg-slate-950/65 backdrop-blur-sm"
            onClick={() => setShowInfo(false)}
          >
            <motion.div
              initial={{ scale: 0.97, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.97, opacity: 0 }}
              transition={{ duration: 0.18 }}
              onClick={e => e.stopPropagation()}
              className={`w-full max-w-xl flex flex-col rounded-2xl shadow-2xl overflow-hidden border ${
                theme === 'neon'
                  ? 'bg-[#0a101d] border-cyan-400/35'
                  : theme === 'dark'
                  ? 'bg-[#12151c] border-white/[0.1]'
                  : 'bg-white border-slate-200'
              }`}
            >
              <div className={`flex items-center justify-between px-6 py-4 border-b ${getStyles(theme, 'divider')}`}>
                <h3 className={`font-display font-semibold text-base ${getStyles(theme, 'text')}`}>
                  Supported Search Types
                </h3>
                <button
                  onClick={() => setShowInfo(false)}
                  className={`h-8 w-8 inline-flex items-center justify-center ${getStyles(theme, 'btn')}`}
                  title="Close Modal"
                  aria-label="Close"
                >
                  <X size={16} />
                </button>
              </div>
              <div className={`p-6 overflow-y-auto max-h-[75vh] space-y-6 custom-scrollbar ${getStyles(theme, 'text')}`}>
                <div className="space-y-2">
                  <h4 className="font-display text-sm font-semibold">
                    01. Exact Search (Default)
                  </h4>
                  <p className={`text-xs leading-relaxed ${getStyles(theme, 'textMuted')}`}>
                    Type the file name directly. Matching is exact, case-insensitive, and automatically tests any selected extensions.
                  </p>
                  <div className={`p-3.5 rounded-xl border font-mono text-xs leading-relaxed ${
                    theme === 'neon'
                      ? 'bg-[#05080f] border-cyan-400/20 text-cyan-200'
                      : theme === 'dark'
                      ? 'bg-[#0b0e14] border-white/[0.07] text-zinc-200'
                      : 'bg-slate-50 border-slate-200/80 text-slate-800'
                  }`}>
                    readme<br />
                    report.pdf
                  </div>
                </div>

                <div className="space-y-2">
                  <h4 className="font-display text-sm font-semibold">
                    02. Wildcard Search
                  </h4>
                  <p className={`text-xs leading-relaxed ${getStyles(theme, 'textMuted')}`}>
                    Use <code className="px-1.5 py-0.5 rounded bg-black/5 dark:bg-white/10 font-mono">*</code> to match any sequence of characters, and <code className="px-1.5 py-0.5 rounded bg-black/5 dark:bg-white/10 font-mono">?</code> to match a single character.
                  </p>
                  <div className={`p-3.5 rounded-xl border font-mono text-xs leading-relaxed space-y-2 ${
                    theme === 'neon'
                      ? 'bg-[#05080f] border-cyan-400/20 text-cyan-200'
                      : theme === 'dark'
                      ? 'bg-[#0b0e14] border-white/[0.07] text-zinc-200'
                      : 'bg-slate-50 border-slate-200/80 text-slate-800'
                  }`}>
                    <div>
                      <span className="opacity-50 block text-[11px]">Starts with &apos;report&apos;</span>
                      report*
                    </div>
                    <div>
                      <span className="opacity-50 block text-[11px]">Matches &apos;data_1.csv&apos;, &apos;data_2.csv&apos;</span>
                      data_?.csv
                    </div>
                  </div>
                </div>

                <div className="space-y-2">
                  <h4 className="font-display text-sm font-semibold">
                    03. Regular Expressions (Regex)
                  </h4>
                  <p className={`text-xs leading-relaxed ${getStyles(theme, 'textMuted')}`}>
                    Wrap your pattern in slashes <code className="px-1.5 py-0.5 rounded bg-black/5 dark:bg-white/10 font-mono">/pattern/</code> for regex matching, with optional flags like <code className="px-1.5 py-0.5 rounded bg-black/5 dark:bg-white/10 font-mono">/pattern/i</code>.
                  </p>
                  <div className={`p-3.5 rounded-xl border font-mono text-xs leading-relaxed space-y-2 whitespace-pre-wrap break-all ${
                    theme === 'neon'
                      ? 'bg-[#05080f] border-cyan-400/20 text-cyan-200'
                      : theme === 'dark'
                      ? 'bg-[#0b0e14] border-white/[0.07] text-zinc-200'
                      : 'bg-slate-50 border-slate-200/80 text-slate-800'
                  }`}>
                    <div>
                      <span className="opacity-50 block text-[11px]">Files ending in .jpg or .png</span>
                      /.*\.(jpg|png)$/i
                    </div>
                    <div>
                      <span className="opacity-50 block text-[11px]">Files containing exactly 3 digits</span>
                      /^\d{'{3}'}$/
                    </div>
                  </div>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Non-blocking Toast Notification (replaces process-modal window.alert across tabs) */}
      <AnimatePresence>
        {toast && (
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 12 }}
            transition={{ duration: 0.16 }}
            role="status"
            className={`fixed bottom-5 right-5 z-50 max-w-sm px-4 py-3 rounded-xl border shadow-lg text-xs font-medium flex items-center gap-2.5 ${
              toast.tone === 'error'
                ? theme === 'neon'
                  ? 'bg-[#16080e] border-rose-400/50 text-rose-100'
                  : theme === 'dark'
                  ? 'bg-[#1d1216] border-rose-400/35 text-rose-100'
                  : 'bg-rose-50 border-rose-200 text-rose-900'
                : toast.tone === 'success'
                ? theme === 'neon'
                  ? 'bg-[#06181a] border-cyan-400/50 text-cyan-100'
                  : theme === 'dark'
                  ? 'bg-[#141a16] border-emerald-400/35 text-emerald-100'
                  : 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : theme === 'neon'
                ? 'bg-[#0a101d] border-cyan-400/40 text-cyan-100'
                : theme === 'dark'
                ? 'bg-[#181c24] border-white/15 text-zinc-100'
                : 'bg-white border-slate-200 text-slate-900'
            }`}
          >
            {toast.tone === 'success' ? (
              <CheckCircle2 size={15} className="shrink-0 opacity-85" />
            ) : (
              <AlertCircle size={15} className="shrink-0 opacity-85" />
            )}
            <span className="leading-snug flex-1">{toast.message}</span>
            <button
              type="button"
              onClick={() => setToast(null)}
              className="p-0.5 opacity-60 hover:opacity-100 transition-opacity shrink-0"
              aria-label="Close notification"
            >
              <X size={13} />
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
