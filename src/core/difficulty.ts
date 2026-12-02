// Dificuldade de uma fase como uma linha de matriz: cada coluna é uma característica medida na solução ou
// simulando um jogador. A coluna que manda é `search`: quantas tentativas um jogador que segue a luz precisa
// (src/core/human.ts). Contar peças (prismas, filtros…) não diz se a fase é difícil: uma fase cheia de peças
// pode ser um caminho só, e uma com poucas peças pode enganar. As outras colunas descrevem a fase.
import { searchScore } from './human.ts';
import { minMoves, searchSpace, solve, litCells } from './solver.ts';
import { DELTA, isPiece, key, pieceStates, pieces, placeCells, railOf, trace } from './trace.ts';
import type { Cell, Color, Level, Rots, Segment } from './types.ts';

export interface Features {
  moves: number; // toques mínimos do início até a solução
  space: number; // log2 do número de estados das peças
  essential: number; // peças que a luz toca na solução
  decoys: number; // peças que a solução não usa
  splits: number; // prismas abrindo luz branca em três cores
  combines: number; // prismas juntando três cores em branco
  passes: number; // luz de uma cor atravessando um prisma (pista falsa)
  filters: number; // filtros na luz da solução
  dichroics: number;
  splitters: number;
  rails: number; // peças em trilho
  mixes: number; // alvos de cor misturada que recebem mais de um feixe
  crossings: number; // células onde feixes se cruzam
  depth: number; // peças em série no caminho mais longo, do lançador ao alvo
  leads: number; // giros errados que levam a luz a outra peça ou alvo (pistas falsas)
  search: number; // log2 das tentativas do jogador que segue a luz (human.ts)
}

// Peso de cada coluna na nota. Uma tentativa a mais dobrada (search + 1) vale 5; cada toque mínimo, 1.
export const WEIGHTS: Partial<Record<keyof Features, number>> = {
  search: 5,
  moves: 1,
};

export function difficulty(f: Features): number {
  return (Object.keys(WEIGHTS) as (keyof Features)[]).reduce((s, k) => s + (WEIGHTS[k] ?? 0) * f[k], 0);
}

// Pontuação → 1..5 marcadores no topo da tela.
export const PIPS = [12, 25, 38, 50];
export const pips = (d: number): number => 1 + PIPS.filter((t) => d >= t).length;

export const segCells = (s: Segment): string[] => {
  const len = Math.abs(s.x2 - s.x1) + Math.abs(s.y2 - s.y1);
  const ux = len ? (s.x2 - s.x1) / len : 0;
  const uy = len ? (s.y2 - s.y1) / len : 0;
  const out: string[] = [];
  for (let t = 0; t <= len + 1e-9; t++) {
    const x = s.x1 + ux * t;
    const y = s.y1 + uy * t;
    if (Number.isInteger(x) && Number.isInteger(y)) out.push(key(x, y));
  }
  return out;
};

// Pistas falsas: girar uma peça da solução desvia a luz até outra peça ou alvo (um caminho que parece levar
// a algum lugar) em vez de sair da grade ou bater numa parede logo.
export function falseLeads(level: Level, sol: Rots): number {
  const at = new Map(placeCells(level, sol).map((c) => [key(c.x, c.y), c]));
  const lit = litCells(level, sol);
  const placed = placeCells(level, sol).filter(isPiece);
  let leads = 0;
  pieces(level).forEach((c, i) => {
    if (!lit.has(key(placed[i]!.x, placed[i]!.y))) return;
    for (let v = 0; v < pieceStates(c); v++) {
      if (v === sol[i]) continue;
      const alt = [...sol];
      alt[i] = v;
      const r = trace(level, alt);
      const hits = new Set<string>();
      for (const s of r.segments) {
        const k = key(s.x2, s.y2);
        const end = at.get(k);
        if (!end || lit.has(k) || end.t === 'wall' || end.t === 'emitter') continue;
        hits.add(k);
      }
      if (hits.size > 0) leads++;
    }
  });
  return leads;
}

export function features(level: Level, sol: Rots | null = solve(level), opts: { search?: boolean } = {}): Features | null {
  if (!sol) return null;
  const r = trace(level, sol);
  const lit = litCells(level, sol);
  const placed = placeCells(level, sol);
  const ps = pieces(level);
  const placedPieces = placed.filter(isPiece);
  const litPiece = (i: number): boolean => lit.has(key(placedPieces[i]!.x, placedPieces[i]!.y));
  const count = (t: Cell['t']): number => ps.filter((c, i) => c.t === t && litPiece(i)).length;
  const at = new Map<string, Cell>(placed.map((c) => [key(c.x, c.y), c]));

  let splits = 0;
  let passes = 0;
  for (const s of r.segments) {
    const end = at.get(key(s.x2, s.y2));
    if (end?.t !== 'prism') continue;
    if (s.color === 7) splits++;
    else passes++;
  }
  const combines = r.combined.length;
  passes = Math.max(0, passes - 3 * combines);

  // Células cruzadas: mais de uma direção de luz passando por uma célula vazia.
  const through = new Map<string, Set<string>>();
  for (const s of r.segments) {
    const axis = s.x1 === s.x2 ? 'v' : 'h';
    for (const k of segCells(s).slice(1, -1)) {
      if (at.has(k)) continue;
      const set = through.get(k) ?? new Set<string>();
      set.add(axis);
      through.set(k, set);
    }
  }
  const crossings = [...through.values()].filter((s) => s.size > 1).length;

  // Profundidade: trechos em série (cada trecho começa onde outro termina, na mesma distância).
  const segs = r.segments;
  const depthOf = new Map<number, number>();
  const len = (s: Segment): number => Math.abs(s.x2 - s.x1) + Math.abs(s.y2 - s.y1);
  const order = segs.map((_, i) => i).sort((a, b) => (segs[a]!.d0 ?? 0) - (segs[b]!.d0 ?? 0));
  for (const i of order) {
    const s = segs[i]!;
    let best = 0;
    for (const j of order) {
      const p = segs[j]!;
      if ((p.d0 ?? 0) >= (s.d0 ?? 0)) break;
      if (p.x2 === s.x1 && p.y2 === s.y1 && Math.abs((p.d0 ?? 0) + len(p) - (s.d0 ?? 0)) < 1e-9) best = Math.max(best, depthOf.get(j) ?? 0);
    }
    depthOf.set(i, best + 1);
  }
  const depth = Math.max(0, ...depthOf.values()) - 1;

  const mixes = level.cells.filter((c) => {
    if (c.t !== 'target' || [1, 2, 4].includes(c.color)) return false;
    const arriving = r.segments.filter((s) => s.x2 === c.x && s.y2 === c.y);
    return new Set(arriving.map((s) => `${s.x1 - s.x2},${s.y1 - s.y2}`)).size > 1;
  }).length;

  const essential = ps.filter((_, i) => litPiece(i)).length;
  return {
    moves: minMoves(level, sol),
    space: Math.log2(searchSpace(level)),
    essential,
    decoys: ps.length - essential,
    splits,
    combines,
    passes,
    filters: count('filter'),
    dichroics: count('dichroic'),
    splitters: count('splitter'),
    rails: ps.filter((c, i) => railOf(c) !== undefined && litPiece(i)).length,
    mixes,
    crossings,
    depth,
    leads: falseLeads(level, sol),
    search: opts.search === false ? 0 : searchScore(level),
  };
}

// Quanto da grade a fase usa: caixa das peças e células acesas.
export function coverage(level: Level, sol: Rots): { box: number; lit: number } {
  const xs = level.cells.map((c) => c.x);
  const ys = level.cells.map((c) => c.y);
  const box = ((Math.max(...xs) - Math.min(...xs) + 1) * (Math.max(...ys) - Math.min(...ys) + 1)) / (level.w * level.h);
  return { box, lit: litCells(level, sol).size / (level.w * level.h) };
}

// Simetria esquerda/direita (com vermelho ↔ azul trocados, como o prisma faz): fração de células com par.
export function symmetry(level: Level): number {
  const swap = (c: number): number => (c & 2) | ((c & 1) << 2) | ((c & 4) >> 2);
  const sig = (c: Cell, mirrored: boolean): string => {
    const col = 'color' in c && c.color !== undefined ? (mirrored ? swap(c.color) : c.color) : '';
    const dir = 'dir' in c ? (mirrored ? ({ E: 'W', W: 'E', N: 'N', S: 'S' } as const)[c.dir] : c.dir) : '';
    return `${c.t}:${col}:${dir}`;
  };
  const m = new Map(level.cells.map((c) => [key(c.x, c.y), sig(c, false)]));
  const ok = level.cells.filter((c) => m.get(key(level.w - 1 - c.x, c.y)) === sig(c, true)).length;
  return ok / level.cells.length;
}

export const colorBits = (c: number): Color[] => ([1, 2, 4] as Color[]).filter((b) => c & b);
export { DELTA, pieceStates };
