// Endurece uma fase mexendo nela aos poucos (subida com têmpera): põe, tira, move e troca peças, paredes e
// alvos, sempre com solução única, e fica com a versão cuja nota de busca (src/core/human.ts) chega mais perto
// da meta. A nota mede quantas tentativas um jogador que segue a luz precisa: o que sobe a nota são pistas
// falsas, luzes que dividem peças, alvos que só acendem com duas luzes e prismas que só juntam com três cores.
import { followSolve, searchScore } from '../src/core/human.ts';
import { MAX_SPACE, searchSpace, litCells } from '../src/core/solver.ts';
import { isPiece, key, pieces, railOf, trace } from '../src/core/trace.ts';
import type { Cell, Color, Level, Rots } from '../src/core/types.ts';
import { counts, rng, W, H, type Counts, type Rng } from './levelgen.ts';

export type Kind = 'mirror' | 'splitter' | 'dichroic' | 'filter' | 'prism';

export interface Climb {
  kinds: Kind[]; // peças que podem entrar
  need: Partial<Counts>; // conceitos que a solução precisa continuar usando
  target: number; // nota de busca desejada (log2 das tentativas)
  iters: number;
  maxPieces: number;
  maxWalls: number;
  maxTargets: number;
  maxPrisms: number;
  maxEmitters: number;
  caps: Partial<Record<Kind, number>>; // máximo de cada tipo de peça
  colors: Color[]; // cores de lançador permitidas
  symmetric?: boolean;
}

export interface Hard {
  level: Level;
  sol: Rots;
  h: number;
  obj: number;
}

const segCellsOf = (sg: { x1: number; y1: number; x2: number; y2: number }): string[] => {
  const len = Math.abs(sg.x2 - sg.x1) + Math.abs(sg.y2 - sg.y1);
  const out: string[] = [];
  for (let t = 1; t < len; t++) {
    const x = sg.x1 + ((sg.x2 - sg.x1) / len) * t;
    const y = sg.y1 + ((sg.y2 - sg.y1) / len) * t;
    if (Number.isInteger(x) && Number.isInteger(y)) out.push(key(x, y));
  }
  return out;
};
const swapRB = (c: number): number => (c & 2) | ((c & 1) << 2) | ((c & 4) >> 2);

function occupiedCells(level: Level): Set<string> {
  const s = new Set<string>();
  for (const c of level.cells) {
    const rail = railOf(c);
    for (let p = 0; p < (rail?.len ?? 1); p++) s.add(key(c.x + (rail?.axis === 'x' ? p : 0), c.y + (rail?.axis === 'y' ? p : 0)));
  }
  return s;
}

// Fase válida: uma solução só (peça acesa cujo estado não muda nada não conta como outra) e conceitos pedidos.
function check(level: Level, opt: Climb): Rots | null {
  if (searchSpace(level) > MAX_SPACE / 2) return null;
  const { count, sol } = followSolve(level, 2);
  if (count !== 1 || !sol) return null;
  if (!trace(level, sol).solved) return null;
  const have = counts(level, sol);
  for (const [k, v] of Object.entries(opt.need) as [keyof Counts, number][]) if (have[k] < v) return null;
  const lit = litCells(level, sol);
  if (!level.cells.filter((c) => c.t === 'target').every((t) => lit.has(key(t.x, t.y)))) return null;
  return sol;
}

function objective(level: Level, h: number, opt: Climb): number {
  const n = pieces(level).length;
  const walls = level.cells.filter((c) => c.t === 'wall').length;
  const xs = level.cells.map((c) => c.x);
  const ys = level.cells.map((c) => c.y);
  const box = ((Math.max(...xs) - Math.min(...xs) + 1) * (Math.max(...ys) - Math.min(...ys) + 1)) / (W * H);
  // Passar da meta pesa menos que ficar abaixo.
  const gap = h < opt.target ? opt.target - h : 0.6 * (h - opt.target);
  return -gap - 0.15 * Math.max(0, n - 9) - 0.25 * Math.max(0, walls - 2) + 0.8 * box;
}

// Uma mudança pequena. Na fase simétrica, a mesma mudança espelhada.
function mutate(level: Level, sol: Rots, r: Rng, opt: Climb): Level | null {
  const cells = level.cells.map((c) => ({ ...c }) as Cell);
  const occ = occupiedCells(level);
  const free = (): [number, number] | null => {
    for (let t = 0; t < 30; t++) {
      const x = Math.floor(r() * W);
      const y = Math.floor(r() * H);
      if (!occ.has(key(x, y))) return [x, y];
    }
    return null;
  };
  const twin = (c: Cell): Cell | undefined =>
    opt.symmetric ? cells.find((q) => q !== c && q.t === c.t && q.x === W - 1 - c.x && q.y === c.y) : undefined;
  const mirrorCell = (c: Cell): Cell => {
    const m = { ...c, x: W - 1 - c.x } as Cell;
    if ('color' in m && m.color !== undefined) (m as { color: number }).color = swapRB(m.color);
    return m;
  };
  const count = (t: Cell['t']): number => cells.filter((c) => c.t === t).length;
  const op = r();
  // Alvo novo onde passa a luz de outra combinação de estados (a solução muda para acendê-lo também).
  const addTarget = (): boolean => {
    const alt = sol.map((v, i) => (r() < 0.35 ? Math.floor(r() * 4) : v));
    const lv = { ...level, cells };
    const tr = trace(lv, alt);
    const mine = litCells(lv, sol);
    const spots = new Map<string, number>();
    for (const sg of tr.segments) for (const k of segCellsOf(sg)) if (!occ.has(k) && !mine.has(k)) spots.set(k, (spots.get(k) ?? 0) | sg.color);
    const ks = [...spots.keys()];
    if (ks.length === 0) return false;
    const k = ks[Math.floor(r() * ks.length)]!;
    const [x, y] = k.split(',').map(Number) as [number, number];
    cells.push({ x, y, t: 'target', color: spots.get(k)! as Color });
    occ.add(k);
    return true;
  };
  if (op < 0.08) {
    if (!addTarget()) return null;
  } else if (op < 0.13) {
    // Lançador novo na borda, apontando para dentro, e um alvo no caminho de alguma combinação.
    if (count('emitter') >= opt.maxEmitters) return null;
    const side = Math.floor(r() * 4);
    const x = side === 0 ? 0 : side === 1 ? W - 1 : Math.floor(r() * W);
    const y = side === 2 ? 0 : side === 3 ? H - 1 : Math.floor(r() * H);
    if (occ.has(key(x, y))) return null;
    const dir = (side === 0 ? 'E' : side === 1 ? 'W' : side === 2 ? 'S' : 'N') as 'E';
    cells.push({ x, y, t: 'emitter', dir, color: opt.colors[Math.floor(r() * opt.colors.length)]! });
    occ.add(key(x, y));
    if (!addTarget()) return null;
  } else if (op < 0.33) {
    // Peça nova (vira pista falsa se um giro errado levar a luz até ela, ou muda a solução se estiver no caminho).
    const kind = opt.kinds[Math.floor(r() * opt.kinds.length)]!;
    if (kind === 'prism' ? count('prism') >= opt.maxPrisms : pieces(level).length >= opt.maxPieces) return null;
    const p = free();
    if (!p) return null;
    const c: Cell =
      kind === 'dichroic'
        ? { x: p[0], y: p[1], t: 'dichroic', color: ([1, 2, 4] as const)[Math.floor(r() * 3)]! }
        : ({ x: p[0], y: p[1], t: kind } as Cell);
    cells.push(c);
    if (opt.symmetric && p[0] !== W - 1 - p[0] && !occ.has(key(W - 1 - p[0], p[1]))) cells.push(mirrorCell(c));
  } else if (op < 0.45) {
    // Tira uma peça, prisma ou parede.
    const pool = cells.filter((c) => (isPiece(c) || c.t === 'wall' || c.t === 'prism') && !railOf(c));
    if (pool.length === 0) return null;
    const c = pool[Math.floor(r() * pool.length)]!;
    const t = twin(c);
    cells.splice(cells.indexOf(c), 1);
    if (t) cells.splice(cells.indexOf(t), 1);
  } else if (op < 0.75) {
    // Move uma peça, prisma, parede, alvo ou lançador uma ou duas casas.
    const movable = cells.filter((c) => !railOf(c) && c.t !== 'emitter');
    const c = movable[Math.floor(r() * movable.length)];
    if (!c) return null;
    const t = twin(c);
    const d = 1 + Math.floor(r() * 2);
    const [dx, dy] = ([[d, 0], [-d, 0], [0, d], [0, -d]] as const)[Math.floor(r() * 4)]!;
    const x = c.x + dx;
    const y = c.y + dy;
    if (x < 0 || y < 0 || x >= W || y >= H || occ.has(key(x, y))) return null;
    c.x = x;
    c.y = y;
    if (t) {
      t.x = W - 1 - x;
      t.y = y;
      if (t.x === x || occ.has(key(t.x, t.y))) return null;
    }
  } else if (op < 0.85) {
    // Troca o tipo de uma peça (espelho ↔ meio espelho ↔ espelho de cor).
    const kinds = opt.kinds.filter((k) => k === 'mirror' || k === 'splitter' || k === 'dichroic');
    const pool = cells.filter((c) => (c.t === 'mirror' || c.t === 'splitter' || c.t === 'dichroic') && !railOf(c));
    if (pool.length === 0 || kinds.length < 2) return null;
    const c = pool[Math.floor(r() * pool.length)]!;
    const kind = kinds[Math.floor(r() * kinds.length)]!;
    cells[cells.indexOf(c)] =
      kind === 'dichroic'
        ? { x: c.x, y: c.y, t: 'dichroic', color: ([1, 2, 4] as const)[Math.floor(r() * 3)]! }
        : ({ x: c.x, y: c.y, t: kind } as Cell);
  } else if (op < 0.93) {
    // Parede nova.
    if (count('wall') >= opt.maxWalls) return null;
    const p = free();
    if (!p) return null;
    cells.push({ x: p[0], y: p[1], t: 'wall' });
    if (opt.symmetric && p[0] !== W - 1 - p[0] && !occ.has(key(W - 1 - p[0], p[1]))) cells.push({ x: W - 1 - p[0], y: p[1], t: 'wall' });
  } else {
    // Alvo troca de cor (a solução se refaz em volta dele).
    const ts = cells.filter((c): c is Extract<Cell, { t: 'target' }> => c.t === 'target');
    if (ts.length === 0) return null;
    const t = ts[Math.floor(r() * ts.length)]!;
    t.color = (1 + Math.floor(r() * 7)) as Color;
    const tw = twin(t) as Extract<Cell, { t: 'target' }> | undefined;
    if (tw) tw.color = swapRB(t.color) as Color;
  }
  if (cells.filter((c) => c.t === 'target').length > opt.maxTargets) return null;
  for (const [k, v] of Object.entries(opt.caps) as [Kind, number][]) if (cells.filter((c) => c.t === k).length > v) return null;
  return { ...level, cells, start: undefined };
}

export function harden(start: Level, seed: number, given: Climb, log?: (s: string) => void): Hard | null {
  const r = rng(seed);
  // Limites nunca abaixo do que a fase de partida já tem.
  const has = (t: Cell['t']): number => start.cells.filter((c) => c.t === t).length;
  const caps = Object.fromEntries((Object.entries(given.caps) as [Kind, number][]).map(([k, v]) => [k, Math.max(v, has(k))]));
  const opt: Climb = {
    ...given,
    caps,
    maxPrisms: Math.max(given.maxPrisms, has('prism')),
    maxEmitters: Math.max(given.maxEmitters, has('emitter')),
    maxTargets: Math.max(given.maxTargets, has('target')),
    maxWalls: Math.max(given.maxWalls, has('wall')),
    maxPieces: Math.max(given.maxPieces, pieces(start).length),
  };
  const s0 = check(start, opt);
  if (!s0) return null;
  const cap = Math.ceil(2 ** (opt.target + 1.5));
  const score = (lv: Level): number => searchScore(lv, 6, cap);
  const first = { ...start, start: undefined };
  const h0 = score(first);
  let cur: Hard = { level: first, sol: s0, h: h0, obj: objective(first, h0, opt) };
  let best = cur;
  const T0 = 0.5;
  for (let it = 0; it < opt.iters; it++) {
    const temp = T0 * (1 - it / opt.iters) + 0.02;
    const lv = mutate(cur.level, cur.sol, r, opt);
    if (!lv) continue;
    const sol = check(lv, opt);
    if (!sol) continue;
    const h = score(lv);
    const obj = objective(lv, h, opt);
    if (obj >= cur.obj || r() < Math.exp((obj - cur.obj) / temp)) {
      cur = { level: lv, sol, h, obj };
      if (obj > best.obj) {
        best = cur;
        log?.(`  it ${it}: nota ${h.toFixed(2)} peças ${pieces(lv).length}`);
      }
    }
    if (best.h >= opt.target && best.h <= opt.target + 0.5) break;
  }
  // Limpeza: tira o que a luz da solução não toca, se a fase continuar única e tão difícil quanto.
  for (let pass = 0; pass < 2; pass++) {
    const lit = litCells(best.level, best.sol);
    for (const c of [...best.level.cells]) {
      if (c.t === 'emitter' || c.t === 'target' || railOf(c) || lit.has(key(c.x, c.y))) continue;
      const lv = { ...best.level, cells: best.level.cells.filter((q) => q !== c) };
      const sol = check(lv, opt);
      if (!sol) continue;
      const h = score(lv);
      if (h < best.h - 0.15) continue;
      best = { level: lv, sol, h, obj: objective(lv, h, opt) };
    }
  }
  return best;
}
