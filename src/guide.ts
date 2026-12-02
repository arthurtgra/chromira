// Guia visual e ensino gradual: apresenta cada recurso novo na fase em que ele aparece pela primeira vez,
// usando os próprios ícones desenhados pelo renderizador do jogo, e oferece um guia consultável no menu.
import { railOf } from './core/trace.ts';
import type { Cell } from './core/types.ts';
import { drawPieces, drawRails, type PieceView } from './render/draw.ts';

export interface GuideItem {
  id: string;
  level: number; // fase 1-based onde o recurso aparece pela primeira vez
  title: string;
  text: string;
  cell: Cell;
}

export const GUIDE: GuideItem[] = [
  {
    id: 'mirror',
    level: 1,
    title: 'Mirror',
    text: 'Tap to rotate and redirect the beam.',
    cell: { x: 0, y: 0, t: 'mirror' },
  },
  {
    id: 'mix',
    level: 4,
    title: 'Color Mixing',
    text: 'Combine primary beams on the same target to make yellow, pink, cyan or white.',
    cell: { x: 0, y: 0, t: 'target', color: 3 },
  },
  {
    id: 'prism',
    level: 7,
    title: 'Prism',
    text: 'Splits white light into red (left), green (straight) and blue (right).',
    cell: { x: 0, y: 0, t: 'prism' },
  },
  {
    id: 'filter',
    level: 9,
    title: 'Color Filter',
    text: 'Tap to pass only red, green or blue light through.',
    cell: { x: 0, y: 0, t: 'filter' },
  },
  {
    id: 'rail',
    level: 11,
    title: 'Sliding Rail',
    text: 'Drag a piece along its rail to slide it; tap to turn mirrors.',
    cell: { x: 0, y: 0, t: 'mirror', rail: { axis: 'x', len: 2 } },
  },
  {
    id: 'splitter',
    level: 14,
    title: 'Beam Splitter',
    text: 'Splits a beam in two: half reflects and half passes straight through.',
    cell: { x: 0, y: 0, t: 'splitter' },
  },
  {
    id: 'dichroic',
    level: 15,
    title: 'Dichroic Mirror',
    text: 'Reflects only its own color; all other colors pass straight through.',
    cell: { x: 0, y: 0, t: 'dichroic', color: 1 },
  },
  {
    id: 'synthesis',
    level: 16,
    title: 'Prism Synthesis',
    text: 'Feed red, green & blue into a prism from 3 sides to merge them back into white.',
    cell: { x: 0, y: 0, t: 'target', color: 7 },
  },
];

export interface ChapterMeta {
  from: number; // 1-based inclusive
  to: number; // 1-based inclusive
  title: string;
}

export const CHAPTERS: ChapterMeta[] = [
  { from: 1, to: 19, title: 'Foundations' },
  { from: 20, to: 28, title: 'Mirrors & Color' },
  { from: 29, to: 39, title: 'Prisms & Synthesis' },
  { from: 40, to: 50, title: 'Color Filters' },
  { from: 51, to: 61, title: 'Beam Splitters' },
  { from: 62, to: 72, title: 'Dichroic Mirrors' },
  { from: 73, to: 84, title: 'Sliding Rails' },
  { from: 85, to: 100, title: 'Chromatic Finale' },
];

const SEEN_KEY = 'chromira.tips.v1';

const ICON_VIEW: PieceView = {
  mirrorAngle: () => -Math.PI / 4,
  filterColor: () => ({ from: 0, to: 0, k: 1 }),
  targetFill: () => 0,
  targetReceived: () => 0,
  prismAngle: () => -Math.PI / 2,
  time: 0,
};

export function renderGuideIcon(cell: Cell, size = 34): HTMLCanvasElement {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(size * dpr);
  canvas.height = Math.round(size * dpr);
  canvas.style.width = `${size}px`;
  canvas.style.height = `${size}px`;
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const rail = railOf(cell);
  const n = rail?.len ?? 1;
  const cellPx = size / (n === 1 ? 1.15 : n + 0.25);
  const l = { cell: cellPx, ox: (size - cellPx * n) / 2, oy: (size - cellPx) / 2, w: size, h: size };
  drawRails(ctx, l, [cell]);
  drawPieces(ctx, l, [cell], ICON_VIEW);
  return canvas;
}

function readSeen(): Set<string> {
  try {
    const raw = localStorage.getItem(SEEN_KEY);
    return new Set(raw ? (JSON.parse(raw) as string[]) : []);
  } catch {
    return new Set();
  }
}

function writeSeen(set: Set<string>): void {
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify([...set]));
  } catch {
    // armazenamento bloqueado
  }
}

export function guideForLevel(levelNumber: number): GuideItem | undefined {
  return GUIDE.find((g) => g.level === levelNumber);
}

export function isTipSeen(id: string): boolean {
  return readSeen().has(id);
}

export function markTipSeen(id: string): void {
  const s = readSeen();
  if (s.has(id)) return;
  s.add(id);
  writeSeen(s);
}
