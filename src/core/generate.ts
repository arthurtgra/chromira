import { GRID, recenter } from './grid.ts';
import { MAX_SPACE, countEssential, litCells, minMoves as calcMinMoves, qualityScore, searchSpace } from './solver.ts';
import { DELTA, FILTER_COLORS, LEFT, OPP, RIGHT, isPiece, key, pieceStates, placeCells, posOf, reflect, trace } from './trace.ts';
import type { Cell, Color, Dir, Level, Rots } from './types.ts';

const W = GRID.w; // 7
const H = GRID.h; // 9
const MAX_ATTEMPTS = 4000;
const GEN_MAX_SPACE = Math.min(MAX_SPACE, 16384);
const DIRS: Dir[] = ['N', 'E', 'S', 'W'];
const COLORS: Color[] = [7, 1, 2, 4, 3, 5, 6];
const MULTI: Color[] = [7, 7, 3, 5, 6];
const MERGED: Color[] = [3, 5, 6, 3, 5, 6, 7];

export type Pattern = 'organic' | 'symmetric' | 'prismRecombine' | 'prismCycle' | 'bus';

export interface GenOptions {
  mirrors: number;
  beams?: number;
  filters?: number; // feixes que terminam num alvo de uma cor só, escolhida por um filtro
  prism?: boolean; // o primeiro feixe é branco e passa por um prisma
  prisms?: number; // quantos feixes (os primeiros) são brancos e passam por um prisma
  decoys?: number; // peças distratoras: fora da luz na solução, perto do caminho
  merge?: number; // alvos de cor combinada, cada um alimentado por um lançador por componente
  mergeMirrors?: number; // máximo de espelhos no caminho de cada componente até o alvo combinado
  splitters?: number; // feixes que passam por um divisor e se ramificam em dois alvos
  dichroics?: number; // feixes de várias cores que passam por um espelho dicroico
  slider?: 'mirror' | 'prism'; // uma peça desse tipo vai para um trilho e precisa ser arrastada
  minMoves?: number;
  pattern?: Pattern; // arquitetura visual: simétrica, recombinação no prisma, ciclo prisma→prisma, barramento ou orgânica
  candidates?: number; // quantas fases válidas avaliar para escolher a de maior qualityScore
  symWalls?: boolean; // paredes simétricas de moldura (como nas fases 8, 12, 16)
}

export type Rng = () => number;

export function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const int = (r: Rng, lo: number, hi: number): number => lo + Math.floor(r() * (hi - lo + 1));
const pick = <T>(r: Rng, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
const inside = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < W && y < H;
const bits = (c: number): Color[] => ([1, 2, 4] as Color[]).filter((b) => c & b);
const mirrorX = (x: number): number => W - 1 - x;

// Escolhe trechos mais longos com mais frequência para aproveitar a grade 7x9 inteira.
function pickLongRun(r: Rng, runs: number[]): number {
  if (runs.length <= 1) return runs[0]!;
  const preferred = runs.filter((n) => n >= 2);
  if (preferred.length > 0 && r() < 0.82) return pick(r, preferred);
  return pick(r, runs);
}

interface Draft {
  r: Rng;
  cells: Cell[];
  sol: Rots;
  used: Set<string>;
  path: Set<string>;
}

function walk(
  d: Draft,
  x: number,
  y: number,
  dir: Dir,
  color: Color,
  mirrors: number,
  prismAt: number,
  filter: boolean,
  end: 'target' | 'emitter' = 'target',
  splitAt = -1,
  dichroic = false,
): boolean {
  const fresh: string[] = [];
  for (let m = 0; m <= mirrors; m++) {
    const [dx, dy] = DELTA[dir];
    const runs: number[] = [];
    for (let run = 1; run <= 7; run++) {
      const ex = x + dx * run;
      const ey = y + dy * run;
      if (!inside(ex, ey) || d.used.has(key(ex, ey))) break;
      if (!d.path.has(key(ex, ey))) runs.push(run);
    }
    if (runs.length === 0) return false;
    const run = pickLongRun(d.r, runs);
    for (let s = 1; s < run; s++) {
      const k = key(x + dx * s, y + dy * s);
      if (!d.path.has(k)) fresh.push(k);
      d.path.add(k);
    }
    x += dx * run;
    y += dy * run;
    d.used.add(key(x, y));

    if (m === prismAt) {
      d.cells.push({ x, y, t: 'prism' });
      const comps = bits(color);
      let left = mirrors - m;
      for (const [i, comp] of comps.entries()) {
        const k = i === comps.length - 1 ? left : int(d.r, 0, left);
        left -= k;
        const out = comp === 1 ? LEFT[dir] : comp === 4 ? RIGHT[dir] : dir;
        if (!walk(d, x, y, out, comp, k, -1, false)) return false;
      }
      return true;
    }
    if (m === mirrors && end === 'emitter') {
      d.cells.push({ x, y, t: 'emitter', dir: OPP[dir], color });
      return true;
    }
    if (m === mirrors) {
      let target = color;
      if (filter) {
        if (fresh.length === 0 || bits(color).length < 2) return false;
        target = pick(d.r, bits(color));
        const [fx, fy] = pick(d.r, fresh).split(',').map(Number) as [number, number];
        d.cells.push({ x: fx, y: fy, t: 'filter' });
        d.sol.push(FILTER_COLORS.indexOf(target));
        d.used.add(key(fx, fy));
      }
      d.cells.push({ x, y, t: 'target', color: target });
      return true;
    }
    const next = d.r() < 0.5 ? LEFT[dir] : RIGHT[dir];
    if (m === splitAt && dichroic) {
      const refl = pick(d.r, bits(color));
      d.cells.push({ x, y, t: 'dichroic', color: refl as 1 | 2 | 4 });
      d.sol.push(reflect(dir, 0) === next ? 0 : 1);
      const left = mirrors - m - 1;
      const k = int(d.r, 0, left);
      return (
        walk(d, x, y, dir, (color & ~refl) as Color, k, -1, false) &&
        walk(d, x, y, next, refl, left - k, -1, false)
      );
    }
    if (m === splitAt) {
      d.cells.push({ x, y, t: 'splitter' });
      d.sol.push(reflect(dir, 0) === next ? 0 : 1);
      const left = mirrors - m - 1;
      const k = int(d.r, 0, left);
      return walk(d, x, y, dir, color, k, -1, false) && walk(d, x, y, next, color, left - k, -1, false);
    }
    d.cells.push({ x, y, t: 'mirror' });
    d.sol.push(reflect(dir, 0) === next ? 0 : 1);
    dir = next;
  }
  return true;
}

// Finaliza um rascunho já montado: adiciona trilho opcional, distratores, paredes simétricas,
// embaralha start e valida unicidade da solução.
function finalize(
  r: Rng,
  id: number,
  o: GenOptions,
  cells: Cell[],
  solMap: Map<Cell, number>,
  used: Set<string>,
  path: Set<string>,
  symmetricWalls = false,
): { level: Level; sol: Rots } | null {
  // Trilho opcional em espelho ou prisma.
  let slider: { cell: Extract<Cell, { t: 'mirror' | 'prism' }>; pos: number } | null = null;
  if (o.slider) {
    const cands = cells.filter((c): c is Extract<Cell, { t: 'mirror' | 'prism' }> => c.t === o.slider && !c.rail);
    if (cands.length === 0) return null;
    const c = pick(r, cands);
    const axis = c.x === 3 && o.slider === 'prism' ? 'y' : r() < 0.5 ? 'x' : 'y';
    const [dx, dy] = axis === 'x' ? [1, 0] : [0, 1];
    const free = (x: number, y: number): boolean => inside(x, y) && !cells.some((q) => q !== c && q.x === x && q.y === y);
    let lo = 0;
    while (free(c.x - (lo + 1) * dx, c.y - (lo + 1) * dy)) lo++;
    let hi = 0;
    while (free(c.x + (hi + 1) * dx, c.y + (hi + 1) * dy)) hi++;
    const len = Math.min(int(r, 3, 4), lo + hi + 1);
    if (len < 3) return null;
    const before = int(r, Math.max(0, len - 1 - hi), Math.min(lo, len - 1));
    c.x -= before * dx;
    c.y -= before * dy;
    c.rail = { axis, len };
    slider = { cell: c, pos: before };
    for (let p = 0; p < len; p++) used.add(key(c.x + p * dx, c.y + p * dy));
  }

  // Paredes de moldura (simétricas quando a fase é simétrica).
  const wallTarget = symmetricWalls ? int(r, 1, 2) * 2 : int(r, 2, 4);
  if (symmetricWalls) {
    let added = 0;
    for (let i = 0; i < 20 && added < wallTarget; i++) {
      const x = int(r, 0, 2);
      const y = int(r, 0, H - 1);
      const mx = mirrorX(x);
      if (used.has(key(x, y)) || path.has(key(x, y)) || used.has(key(mx, y)) || path.has(key(mx, y))) continue;
      used.add(key(x, y));
      used.add(key(mx, y));
      cells.push({ x, y, t: 'wall' }, { x: mx, y, t: 'wall' });
      added += 2;
    }
  } else {
    let added = 0;
    for (let i = 0; i < 24 && added < wallTarget; i++) {
      const x = int(r, 0, W - 1);
      const y = int(r, 0, H - 1);
      if (used.has(key(x, y)) || path.has(key(x, y))) continue;
      used.add(key(x, y));
      cells.push({ x, y, t: 'wall' });
      added++;
    }
  }

  // Distratores: peças fora da luz na solução, perto do caminho (em pares simétricos se symmetricWalls).
  const decoys = new Set<Cell>();
  const near = (x: number, y: number): boolean =>
    DIRS.some((dd) => {
      const k = key(x + DELTA[dd][0], y + DELTA[dd][1]);
      return path.has(k) || used.has(k);
    });
  for (let i = 0; i < (o.decoys ?? 0); i++) {
    const free: [number, number][] = [];
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) if (!used.has(key(x, y)) && !path.has(key(x, y)) && near(x, y)) free.push([x, y]);
    }
    if (free.length === 0) return null;
    const [x, y] = pick(r, free);
    const roll = r();
    const c: Cell =
      roll < 0.65
        ? { x, y, t: 'mirror' }
        : roll < 0.85 && (o.splitters ?? 0) > 0
          ? { x, y, t: 'splitter' }
          : (o.dichroics ?? 0) > 0
            ? { x, y, t: 'dichroic', color: pick(r, [1, 2, 4] as const) }
            : { x, y, t: 'mirror' };
    cells.push(c);
    used.add(key(x, y));
    decoys.add(c);
    solMap.set(c, int(r, 0, 1));
  }

  const order = cells.filter(isPiece);
  const sol = order.map((c) => {
    if (c.t === 'prism') return slider && c === slider.cell ? slider.pos : 0;
    const v = solMap.get(c) ?? 0;
    return c === slider?.cell ? v + 2 * slider.pos : v;
  });
  const states = order.map(pieceStates);
  const real = order.map((c) => !decoys.has(c));
  const sl = slider ? order.indexOf(slider.cell) : -1;
  const wantMoves = Math.min(o.minMoves ?? 4, real.filter(Boolean).length);

  let start: Rots = sol;
  let tries = 0;
  do {
    if (++tries > 40) return null;
    start = sol.map((v, i) => (!real[i] || r() < 0.68 ? (v + int(r, 1, states[i]! - 1)) % states[i]! : v));
  } while (
    start.filter((v, i) => real[i] && v !== sol[i]).length < wantMoves ||
    (slider !== null && posOf(slider.cell, start[sl]!) === slider.pos)
  );

  const raw: Level = { id, w: W, h: H, cells, start };
  const level = symmetricWalls ? raw : recenter(raw);
  if (!trace(level, sol).solved || trace(level, start).solved) return null;
  if (calcMinMoves(level, sol, start) < wantMoves) return null;

  const ends = new Set(trace(level, sol).segments.map((s) => key(s.x2, s.y2)));
  const placed = placeCells(level, sol);
  const lit = litCells(level, sol);
  const ok = level.cells.every((c, i) => {
    const p = placed[i]!;
    if (decoys.has(c)) return !lit.has(key(p.x, p.y));
    return (c.t !== 'mirror' && c.t !== 'splitter' && c.t !== 'dichroic') || ends.has(key(p.x, p.y));
  });
  if (!ok) return null;
  if (searchSpace(level) > GEN_MAX_SPACE || countEssential(level, 2) !== 1) return null;
  return { level, sol };
}

// =========================================================================
// ARQUÉTIPO 1: RECOMBINAÇÃO NO PRISMA (R+G+B entram por 3 lados → sai BRANCO!)
// Inspirado nas fases 16 e 19: prisma central em x=3 recebendo 3 cores simetricamente.
// =========================================================================
function tryPrismRecombine(r: Rng, id: number, o: GenOptions): { level: Level; sol: Rots } | null {
  const cells: Cell[] = [];
  const solMap = new Map<Cell, number>();
  const used = new Set<string>();
  const path = new Set<string>();

  const markLine = (x1: number, y1: number, x2: number, y2: number): boolean => {
    const dx = Math.sign(x2 - x1);
    const dy = Math.sign(y2 - y1);
    const steps = Math.abs(x2 - x1) + Math.abs(y2 - y1);
    for (let s = 1; s < steps; s++) {
      const k = key(x1 + dx * s, y1 + dy * s);
      if (used.has(k)) return false;
      path.add(k);
    }
    return true;
  };
  const place = (c: Cell, state?: number): boolean => {
    const k = key(c.x, c.y);
    if (used.has(k)) return false;
    used.add(k);
    cells.push(c);
    if (state !== undefined) solMap.set(c, state);
    return true;
  };

  // Direção da saída branca do prisma: N (sobe para o topo) ou S (desce para a base).
  const up = r() < 0.7;
  const py = up ? int(r, 2, 4) : int(r, 4, 6);
  const px = 3;
  const ty = up ? int(r, 0, py - 2) : int(r, py + 2, H - 1);

  if (!place({ x: px, y: py, t: 'prism' })) return null;

  // Saída branca: pode ir direto a um alvo branco, ou dobrar por um espelho, ou passar por divisor/dicroico!
  const outSplit = (o.splitters ?? 0) > 0 && r() < 0.65;
  const outDich = !outSplit && (o.dichroics ?? 0) > 0 && r() < 0.65;
  if (outSplit && Math.abs(ty - py) >= 2) {
    const sy = up ? py - 1 : py + 1;
    const goRight = r() < 0.5;
    const tx2 = goRight ? int(r, 5, 6) : int(r, 0, 1);
    const rot = reflect(up ? 'N' : 'S', 0) === (goRight ? 'E' : 'W') ? 0 : 1;
    if (!place({ x: px, y: sy, t: 'splitter' }, rot)) return null;
    if (!place({ x: px, y: ty, t: 'target', color: 7 })) return null;
    if (!place({ x: tx2, y: sy, t: 'target', color: 7 })) return null;
    if (!markLine(px, py, px, sy) || !markLine(px, sy, px, ty) || !markLine(px, sy, tx2, sy)) return null;
  } else if (outDich && Math.abs(ty - py) >= 2) {
    const sy = up ? py - 1 : py + 1;
    const refl = pick(r, [1, 2, 4] as const);
    const goRight = r() < 0.5;
    const tx2 = goRight ? int(r, 5, 6) : int(r, 0, 1);
    const rot = reflect(up ? 'N' : 'S', 0) === (goRight ? 'E' : 'W') ? 0 : 1;
    if (!place({ x: px, y: sy, t: 'dichroic', color: refl }, rot)) return null;
    if (!place({ x: px, y: ty, t: 'target', color: (7 & ~refl) as Color })) return null;
    if (!place({ x: tx2, y: sy, t: 'target', color: refl })) return null;
    if (!markLine(px, py, px, sy) || !markLine(px, sy, px, ty) || !markLine(px, sy, tx2, sy)) return null;
  } else {
    if (!place({ x: px, y: ty, t: 'target', color: 7 })) return null;
    if (!markLine(px, py, px, ty)) return null;
  }

  // As 3 cores primárias em ordem aleatória: [esquerda, centro, direita].
  const perm = ([1, 2, 4] as Color[]).sort(() => r() - 0.5);
  const [cL, cC, cR] = perm as [Color, Color, Color];

  // Ramo central entra por baixo (se up) ou por cima (se !up).
  const cy = up ? H - 1 : 0;
  const centerDetour = r() < 0.55;
  const useFilters = o.filters ?? 0;
  let filtersLeft = useFilters;

  if (centerDetour) {
    // Emissor central deslocado lateralmente com 1 espelho na coluna x=3.
    const my = up ? int(r, py + 2, H - 1) : int(r, 0, py - 2);
    const ex = r() < 0.5 ? int(r, 0, 1) : int(r, 5, 6);
    const edir: Dir = ex < px ? 'E' : 'W';
    const wantFilter = filtersLeft > 0 && Math.abs(ex - px) >= 2;
    const eColor: Color = wantFilter ? (pick(r, [7, (cC | cL) as Color, (cC | cR) as Color]) as Color) : cC;
    if (!place({ x: ex, y: my, t: 'emitter', dir: edir, color: eColor })) return null;
    const mrot = reflect(edir, 0) === (up ? 'N' : 'S') ? 0 : 1;
    if (!place({ x: px, y: my, t: 'mirror' }, mrot)) return null;
    if (!markLine(ex, my, px, my) || !markLine(px, my, px, py)) return null;
    if (wantFilter) {
      const fx = ex < px ? px - 1 : px + 1;
      if (!place({ x: fx, y: my, t: 'filter' }, FILTER_COLORS.indexOf(cC))) return null;
      filtersLeft--;
    }
  } else {
    const wantFilter = filtersLeft > 0 && Math.abs(cy - py) >= 3;
    const eColor: Color = wantFilter ? 7 : cC;
    if (!place({ x: px, y: cy, t: 'emitter', dir: up ? 'N' : 'S', color: eColor })) return null;
    if (!markLine(px, cy, px, py)) return null;
    if (wantFilter) {
      const fy = up ? py + 2 : py - 2;
      if (!place({ x: px, y: fy, t: 'filter' }, FILTER_COLORS.indexOf(cC))) return null;
      filtersLeft--;
    }
  }

  // Asas simétricas esquerda (x < 3) e direita (x > 3): 2 ou 3 espelhos cada lado, usando x = 0..1 e 5..6!
  const wx = r() < 0.6 ? 0 : 1;
  const wy1 = up ? int(r, Math.min(H - 1, py + 2), H - 1) : int(r, 0, Math.max(0, py - 2));
  const use3Mirrors = o.mirrors >= 6 && Math.abs(wy1 - py) >= 2 && wx === 0;

  for (const side of [-1, 1] as const) {
    const col = side === -1 ? cL : cR;
    const outerX = side === -1 ? wx : mirrorX(wx);
    const inDir: Dir = side === -1 ? 'E' : 'W';
    const vertDir: Dir = up ? 'N' : 'S';

    // Espelho na linha do prisma (outerX, py) dobra para o centro (px, py)
    const mTopRot = reflect(vertDir, 0) === inDir ? 0 : 1;
    if (!place({ x: outerX, y: py, t: 'mirror' }, mTopRot)) return null;
    if (!markLine(outerX, py, px, py)) return null;

    // Filtro opcional no corredor horizontal entrando no prisma (como na fase 16!)
    if (filtersLeft > 0 && Math.abs(px - outerX) >= 2) {
      const fx = side === -1 ? px - 1 : px + 1;
      if (!used.has(key(fx, py))) {
        if (!place({ x: fx, y: py, t: 'filter' }, FILTER_COLORS.indexOf(col))) return null;
        filtersLeft--;
      }
    }

    const wingHasFilter = cells.some((c) => c.t === 'filter' && c.y === py && Math.sign(c.x - px) === side);
    // Mistura de 2 cores (cor desta asa + cor do centro, sem a cor da outra asa): garante solução única!
    const eColor: Color = wingHasFilter ? ((col | cC) as Color) : col;

    if (use3Mirrors) {
      // Caminho em degrau de 3 espelhos (outerX, py) ← (outerX, wy1) ← (midX, wy1) ← emissor!
      const midX = side === -1 ? 2 : 4;
      const ey = up ? H - 1 : 0;
      if (ey === wy1) return null;
      const m1Rot = reflect(side === -1 ? 'W' : 'E', 0) === vertDir ? 0 : 1;
      const m2Rot = reflect(vertDir, 0) === (side === -1 ? 'W' : 'E') ? 0 : 1;
      if (!place({ x: outerX, y: wy1, t: 'mirror' }, m1Rot)) return null;
      if (!place({ x: midX, y: wy1, t: 'mirror' }, m2Rot)) return null;
      if (!place({ x: midX, y: ey, t: 'emitter', dir: vertDir, color: eColor })) return null;
      if (!markLine(outerX, wy1, outerX, py) || !markLine(midX, wy1, outerX, wy1) || !markLine(midX, ey, midX, wy1)) return null;
    } else {
      // Caminho de 2 espelhos: emissor aponta para fora → espelho (outerX, wy1) → espelho (outerX, py) → prisma!
      const innerX = side === -1 ? int(r, wx + 1, 2) : mirrorX(int(r, wx + 1, 2));
      const outDir: Dir = side === -1 ? 'W' : 'E';
      const mBotRot = reflect(outDir, 0) === vertDir ? 0 : 1;
      if (!place({ x: outerX, y: wy1, t: 'mirror' }, mBotRot)) return null;
      if (!place({ x: innerX, y: wy1, t: 'emitter', dir: outDir, color: eColor })) return null;
      if (!markLine(innerX, wy1, outerX, wy1) || !markLine(outerX, wy1, outerX, py)) return null;
    }
  }

  return finalize(r, id, o, cells, solMap, used, path, true);
}

// =========================================================================
// ARQUÉTIPO 2: CICLO PRISMA → PRISMA (Branco abre em R+G+B e RECOMBINA em Branco!)
// A assinatura máxima do Chromira: diamante luminoso simétrico cruzando a grade 7x9!
// =========================================================================
function tryPrismCycle(r: Rng, id: number, o: GenOptions): { level: Level; sol: Rots } | null {
  const cells: Cell[] = [];
  const solMap = new Map<Cell, number>();
  const used = new Set<string>();
  const path = new Set<string>();

  const markLine = (x1: number, y1: number, x2: number, y2: number): boolean => {
    const dx = Math.sign(x2 - x1);
    const dy = Math.sign(y2 - y1);
    const steps = Math.abs(x2 - x1) + Math.abs(y2 - y1);
    for (let s = 1; s < steps; s++) {
      const k = key(x1 + dx * s, y1 + dy * s);
      if (used.has(k)) return false;
      path.add(k);
    }
    return true;
  };
  const place = (c: Cell, state?: number): boolean => {
    const k = key(c.x, c.y);
    if (used.has(k)) return false;
    used.add(k);
    cells.push(c);
    if (state !== undefined) solMap.set(c, state);
    return true;
  };

  // Emissor branco entra no Prisma 1 (em baixo ou topo), que abre em R (esq), G (reto), B (dir).
  // As asas simétricas em x=0 ou x=1 (e x=6 ou x=5) dobram R e B de volta para o Prisma 2 no eixo x=3!
  const up = r() < 0.75;
  const zigzag = o.mirrors >= 6;
  const p1y = up ? (zigzag ? 7 : int(r, 6, 7)) : zigzag ? 1 : int(r, 1, 2);
  const p2y = up ? (zigzag ? 2 : int(r, 2, 3)) : zigzag ? 6 : int(r, 5, 6);
  const ey = up ? 8 : 0;
  const ty = up ? 0 : 8;
  const vert: Dir = up ? 'N' : 'S';

  // Emissor pode estar direto em (3, ey) ou deslocado com espelho em (3, ey)
  if (r() < 0.55) {
    const ex = r() < 0.5 ? int(r, 0, 1) : int(r, 5, 6);
    const edir: Dir = ex < 3 ? 'E' : 'W';
    const mrot = reflect(edir, 0) === vert ? 0 : 1;
    if (!place({ x: ex, y: ey, t: 'emitter', dir: edir, color: 7 })) return null;
    if (!place({ x: 3, y: ey, t: 'mirror' }, mrot)) return null;
    if (!markLine(ex, ey, 3, ey) || !markLine(3, ey, 3, p1y)) return null;
  } else {
    if (!place({ x: 3, y: ey, t: 'emitter', dir: vert, color: 7 })) return null;
    if (!markLine(3, ey, 3, p1y)) return null;
  }

  if (!place({ x: 3, y: p1y, t: 'prism' })) return null;
  if (!place({ x: 3, y: p2y, t: 'prism' })) return null;
  if (!markLine(3, p1y, 3, p2y)) return null; // feixe verde sobe reto pelo eixo central

  // Saída branca do Prisma 2: alvo branco direto ou com desvio/divisor/dicroico
  const useSplitter = (o.splitters ?? 0) > 0;
  const useDichroic = !useSplitter && (o.dichroics ?? 0) > 0;
  if (useSplitter && Math.abs(p2y - ty) >= 2) {
    const sy = up ? p2y - 1 : p2y + 1;
    const side = r() < 0.5 ? -1 : 1;
    const tx2 = side === -1 ? 0 : 6;
    const rot = reflect(vert, 0) === (side === -1 ? 'W' : 'E') ? 0 : 1;
    if (!place({ x: 3, y: sy, t: 'splitter' }, rot)) return null;
    if (!place({ x: 3, y: ty, t: 'target', color: 7 })) return null;
    if (!place({ x: tx2, y: sy, t: 'target', color: 7 })) return null;
    if (!markLine(3, p2y, 3, sy) || !markLine(3, sy, 3, ty) || !markLine(3, sy, tx2, sy)) return null;
  } else if (useDichroic && Math.abs(p2y - ty) >= 2) {
    const sy = up ? p2y - 1 : p2y + 1;
    const refl = pick(r, [1, 2, 4] as const);
    const side = r() < 0.5 ? -1 : 1;
    const tx2 = side === -1 ? 0 : 6;
    const rot = reflect(vert, 0) === (side === -1 ? 'W' : 'E') ? 0 : 1;
    if (!place({ x: 3, y: sy, t: 'dichroic', color: refl }, rot)) return null;
    if (!place({ x: 3, y: ty, t: 'target', color: (7 & ~refl) as Color })) return null;
    if (!place({ x: tx2, y: sy, t: 'target', color: refl })) return null;
    if (!markLine(3, p2y, 3, sy) || !markLine(3, sy, 3, ty) || !markLine(3, sy, tx2, sy)) return null;
  } else {
    if (!place({ x: 3, y: ty, t: 'target', color: 7 })) return null;
    if (!markLine(3, p2y, 3, ty)) return null;
  }

  // Asas laterais (R à esquerda se up, B à direita; ou espelhado se !up)
  const midY = up ? int(r, p2y + 1, p1y - 1) : int(r, p1y + 1, p2y - 1);
  let filtersLeft = o.filters ?? 0;

  for (const side of [-1, 1] as const) {
    const outDir: Dir = side === -1 ? 'W' : 'E';
    const inDir: Dir = side === -1 ? 'E' : 'W';
    const compColor: Color = (up ? side === -1 : side === 1) ? 1 : 4;

    if (zigzag) {
      // Asas em escada simétrica (4 espelhos por lado = formato ampulheta/diamante!)
      const xA = side === -1 ? 1 : 5;
      const xB = side === -1 ? 0 : 6;
      const r1 = reflect(outDir, 0) === vert ? 0 : 1;
      const r2 = reflect(vert, 0) === outDir ? 0 : 1;
      const r3 = reflect(outDir, 0) === vert ? 0 : 1;
      const r4 = reflect(vert, 0) === inDir ? 0 : 1;
      if (
        !place({ x: xA, y: p1y, t: 'mirror' }, r1) ||
        !place({ x: xA, y: midY, t: 'mirror' }, r2) ||
        !place({ x: xB, y: midY, t: 'mirror' }, r3) ||
        !place({ x: xB, y: p2y, t: 'mirror' }, r4)
      ) {
        return null;
      }
      if (
        !markLine(3, p1y, xA, p1y) ||
        !markLine(xA, p1y, xA, midY) ||
        !markLine(xA, midY, xB, midY) ||
        !markLine(xB, midY, xB, p2y) ||
        !markLine(xB, p2y, 3, p2y)
      ) {
        return null;
      }
      if (filtersLeft > 0 && !used.has(key(side === -1 ? 2 : 4, p2y))) {
        if (!place({ x: side === -1 ? 2 : 4, y: p2y, t: 'filter' }, FILTER_COLORS.indexOf(compColor))) return null;
        filtersLeft--;
      }
    } else {
      const wx = r() < 0.6 ? (side === -1 ? 0 : 6) : side === -1 ? 1 : 5;
      const r1 = reflect(outDir, 0) === vert ? 0 : 1;
      const r2 = reflect(vert, 0) === inDir ? 0 : 1;
      if (!place({ x: wx, y: p1y, t: 'mirror' }, r1) || !place({ x: wx, y: p2y, t: 'mirror' }, r2)) return null;
      if (!markLine(3, p1y, wx, p1y) || !markLine(wx, p1y, wx, p2y) || !markLine(wx, p2y, 3, p2y)) return null;
      if (filtersLeft > 0 && Math.abs(wx - 3) >= 2) {
        const fx = side === -1 ? 2 : 4;
        if (!used.has(key(fx, p2y))) {
          if (!place({ x: fx, y: p2y, t: 'filter' }, FILTER_COLORS.indexOf(compColor))) return null;
          filtersLeft--;
        }
      }
    }
  }

  // Opcional: filtro extra no verde central (sempre útil em fases com filtro!)
  if (filtersLeft > 0 && Math.abs(p1y - p2y) >= 2) {
    const fy = up ? p2y + 1 : p2y - 1;
    if (!used.has(key(3, fy))) {
      if (!place({ x: 3, y: fy, t: 'filter' }, FILTER_COLORS.indexOf(2))) return null;
      filtersLeft--;
    }
  }

  return finalize(r, id, o, cells, solMap, used, path, true);
}

// =========================================================================
// ARQUÉTIPO 3: SIMÉTRICO ESPELHADO (eixo x = 3)
// Constrói ramos simétricos na grade 7x9 inteira, com alvo/prisma central ou alvos gêmeos!
// =========================================================================
function trySymmetric(r: Rng, id: number, o: GenOptions): { level: Level; sol: Rots } | null {
  const cells: Cell[] = [];
  const solMap = new Map<Cell, number>();
  const used = new Set<string>();
  const path = new Set<string>();

  const markLine = (x1: number, y1: number, x2: number, y2: number): boolean => {
    const dx = Math.sign(x2 - x1);
    const dy = Math.sign(y2 - y1);
    const steps = Math.abs(x2 - x1) + Math.abs(y2 - y1);
    for (let s = 1; s < steps; s++) {
      const k = key(x1 + dx * s, y1 + dy * s);
      if (used.has(k)) return false;
      path.add(k);
    }
    return true;
  };
  const place = (c: Cell, state?: number): boolean => {
    const k = key(c.x, c.y);
    if (used.has(k)) return false;
    used.add(k);
    cells.push(c);
    if (state !== undefined) solMap.set(c, state);
    return true;
  };

  // Escolhe cores para esquerda e direita (podem misturar num alvo central ou ir para alvos simétricos!)
  const mergeCenter = (o.merge ?? 0) > 0 || r() < 0.45;
  const pairColors: [Color, Color] = mergeCenter
    ? pick(r, [
        [1, 2],
        [1, 4],
        [2, 4],
        [3, 4],
        [5, 2],
        [6, 1],
      ] as [Color, Color][])
    : [pick(r, [1, 2, 4, 3, 5, 6] as Color[]), pick(r, [1, 2, 4, 3, 5, 6] as Color[])];

  const hasPrism = (o.prisms ?? (o.prism ? 1 : 0)) > 0;
  const hasFilter = (o.filters ?? 0) > 0;
  const hasSplitter = (o.splitters ?? 0) > 0;
  const hasDichroic = (o.dichroics ?? 0) > 0;

  // Se houver prisma, coloca prisma central no eixo x=3!
  if (hasPrism) {
    const py = int(r, 5, 6);
    const ey = H - 1;
    // Emissor pode entrar reto ou via 1 espelho na base
    if (r() < 0.5) {
      const ex = r() < 0.5 ? int(r, 0, 1) : int(r, 5, 6);
      const edir: Dir = ex < 3 ? 'E' : 'W';
      if (!place({ x: ex, y: ey, t: 'emitter', dir: edir, color: 7 })) return null;
      if (!place({ x: 3, y: ey, t: 'mirror' }, reflect(edir, 0) === 'N' ? 0 : 1)) return null;
      if (!markLine(ex, ey, 3, ey) || !markLine(3, ey, 3, py)) return null;
    } else {
      if (!place({ x: 3, y: ey, t: 'emitter', dir: 'N', color: 7 })) return null;
      if (!markLine(3, ey, 3, py)) return null;
    }
    if (!place({ x: 3, y: py, t: 'prism' })) return null;

    const wy = int(r, 0, 1);
    const midY = int(r, wy + 1, py - 1);
    const staircase = o.mirrors >= 6;

    if (mergeCenter) {
      // Inspirado na fase 8: prisma abre em R, G, B e os 3 convergem simetricamente no alvo branco no topo (3, wy)!
      if (!place({ x: 3, y: wy, t: 'target', color: 7 })) return null;
      if (!markLine(3, py, 3, wy)) return null;
      for (const side of [-1, 1] as const) {
        const outDir: Dir = side === -1 ? 'W' : 'E';
        const inDir: Dir = side === -1 ? 'E' : 'W';
        if (staircase) {
          const xA = side === -1 ? 2 : 4;
          const xB = side === -1 ? 0 : 6;
          const r1 = reflect(outDir, 0) === 'N' ? 0 : 1;
          const r2 = reflect('N', 0) === outDir ? 0 : 1;
          const r3 = reflect(outDir, 0) === 'N' ? 0 : 1;
          const r4 = reflect('N', 0) === inDir ? 0 : 1;
          if (
            !place({ x: xA, y: py, t: 'mirror' }, r1) ||
            !place({ x: xA, y: midY, t: 'mirror' }, r2) ||
            !place({ x: xB, y: midY, t: 'mirror' }, r3) ||
            !place({ x: xB, y: wy, t: 'mirror' }, r4) ||
            !markLine(3, py, xA, py) ||
            !markLine(xA, py, xA, midY) ||
            !markLine(xA, midY, xB, midY) ||
            !markLine(xB, midY, xB, wy) ||
            !markLine(xB, wy, 3, wy)
          ) {
            return null;
          }
        } else {
          const x1 = side === -1 ? 0 : 6;
          const r1 = reflect(outDir, 0) === 'N' ? 0 : 1;
          const r2 = reflect('N', 0) === inDir ? 0 : 1;
          if (
            !place({ x: x1, y: py, t: 'mirror' }, r1) ||
            !place({ x: x1, y: wy, t: 'mirror' }, r2) ||
            !markLine(3, py, x1, py) ||
            !markLine(x1, py, x1, wy) ||
            !markLine(x1, wy, 3, wy)
          ) {
            return null;
          }
        }
      }
      if (hasFilter && py - wy >= 2) {
        const fy = Math.round((py + wy) / 2);
        if (!used.has(key(3, fy))) place({ x: 3, y: fy, t: 'filter' }, 1);
      }
      return finalize(r, id, o, cells, solMap, used, path, true);
    }

    // Alvo verde no topo + alvos simétricos R e B dobrados em escada nas laterais!
    if (!place({ x: 3, y: wy, t: 'target', color: 2 })) return null;
    if (!markLine(3, py, 3, wy)) return null;
    const xOut = 0;
    const xMid = 1;
    const xIn = 2;
    for (const side of [-1, 1] as const) {
      const col: Color = side === -1 ? 1 : 4;
      const xo = side === -1 ? xOut : mirrorX(xOut);
      const xm = side === -1 ? xMid : mirrorX(xMid);
      const xi = side === -1 ? xIn : mirrorX(xIn);
      const outDir: Dir = side === -1 ? 'W' : 'E';
      const inDir: Dir = side === -1 ? 'E' : 'W';
      if (staircase) {
        const r1 = reflect(outDir, 0) === 'N' ? 0 : 1;
        const r2 = reflect('N', 0) === outDir ? 0 : 1;
        const r3 = reflect(outDir, 0) === 'N' ? 0 : 1;
        const r4 = reflect('N', 0) === inDir ? 0 : 1;
        if (
          !place({ x: xm, y: py, t: 'mirror' }, r1) ||
          !place({ x: xm, y: midY, t: 'mirror' }, r2) ||
          !place({ x: xo, y: midY, t: 'mirror' }, r3) ||
          !place({ x: xo, y: wy, t: 'mirror' }, r4) ||
          !place({ x: xi, y: wy, t: 'target', color: col }) ||
          !markLine(3, py, xm, py) ||
          !markLine(xm, py, xm, midY) ||
          !markLine(xm, midY, xo, midY) ||
          !markLine(xo, midY, xo, wy) ||
          !markLine(xo, wy, xi, wy)
        ) {
          return null;
        }
      } else {
        const r1 = reflect(outDir, 0) === 'N' ? 0 : 1;
        const r2 = reflect('N', 0) === inDir ? 0 : 1;
        if (
          !place({ x: xo, y: py, t: 'mirror' }, r1) ||
          !place({ x: xo, y: wy, t: 'mirror' }, r2) ||
          !place({ x: xi, y: wy, t: 'target', color: col }) ||
          !markLine(3, py, xo, py) ||
          !markLine(xo, py, xo, wy) ||
          !markLine(xo, wy, xi, wy)
        ) {
          return null;
        }
      }
    }
    return finalize(r, id, o, cells, solMap, used, path, true);
  }

  // Sem prisma: dois caminhos espelhados simetricamente a partir das bordas!
  const yStart = int(r, 6, 8);
  const yMid1 = int(r, 3, 5);
  const yEnd = int(r, 0, 2);
  const xStart = int(r, 0, 1);
  const xMid = xStart === 0 ? int(r, 1, 2) : 0;

  if (mergeCenter) {
    // Emissores gêmeos em (xStart, yStart) sobem, dobram em yMid1, sobem em xMid até yEnd e fundem no alvo central (3, yEnd)!
    const [c0, c1] = pairColors;
    const distinctPair = pick(r, [
      [1, 2, 4],
      [1, 4, 2],
      [2, 4, 1],
    ] as [Color, Color, Color][]);
    const fCol0: Color = hasFilter ? distinctPair[0] : c0;
    const fCol1: Color = hasFilter ? distinctPair[1] : c1;
    // Cada emissor tem a sua cor + a 3ª cor (nunca a cor do lado oposto): solução única garantida!
    const e0: Color = hasFilter ? ((distinctPair[0] | distinctPair[2]) as Color) : c0;
    const e1: Color = hasFilter ? ((distinctPair[1] | distinctPair[2]) as Color) : c1;
    const targetCol = (fCol0 | fCol1) as Color;
    if (!place({ x: 3, y: yEnd, t: 'target', color: targetCol })) return null;

    for (const [si, side] of ([-1, 1] as const).entries()) {
      const ex = side === -1 ? xStart : mirrorX(xStart);
      const mx = side === -1 ? xMid : mirrorX(xMid);
      const eCol = si === 0 ? e0 : e1;
      const fCol = si === 0 ? fCol0 : fCol1;
      const toMid: Dir = mx > ex ? 'E' : 'W';
      const toCenter: Dir = side === -1 ? 'E' : 'W';
      const r1 = reflect('N', 0) === toMid ? 0 : 1;
      const r2 = reflect(toMid, 0) === 'N' ? 0 : 1;
      const r3 = reflect('N', 0) === toCenter ? 0 : 1;

      if (!place({ x: ex, y: yStart, t: 'emitter', dir: 'N', color: eCol })) return null;

      // Splitter ou dicroico opcional no primeiro cotovelo criando alvos gêmeos extras!
      const beamAtMid: Color = hasFilter && yStart - yMid1 >= 2 ? fCol : eCol;
      if (hasSplitter && yMid1 >= 3 && !used.has(key(ex, 0))) {
        if (!place({ x: ex, y: yMid1, t: 'splitter' }, r1)) return null;
        if (!place({ x: ex, y: 0, t: 'target', color: beamAtMid })) return null;
        if (!markLine(ex, yMid1, ex, 0)) return null;
      } else if (hasDichroic && bits(beamAtMid).length >= 2 && !used.has(key(ex, 0))) {
        const refl = pick(r, bits(beamAtMid));
        if (!place({ x: ex, y: yMid1, t: 'dichroic', color: refl as 1 | 2 | 4 }, r1)) return null;
        if (!place({ x: ex, y: 0, t: 'target', color: (beamAtMid & ~refl) as Color })) return null;
        if (!markLine(ex, yMid1, ex, 0)) return null;
      } else {
        if (!place({ x: ex, y: yMid1, t: 'mirror' }, r1)) return null;
      }

      if (!place({ x: mx, y: yMid1, t: 'mirror' }, r2)) return null;
      if (!place({ x: mx, y: yEnd, t: 'mirror' }, r3)) return null;
      if (
        !markLine(ex, yStart, ex, yMid1) ||
        !markLine(ex, yMid1, mx, yMid1) ||
        !markLine(mx, yMid1, mx, yEnd) ||
        !markLine(mx, yEnd, 3, yEnd)
      ) {
        return null;
      }
      if (hasFilter && yStart - yMid1 >= 2) {
        if (!place({ x: ex, y: yMid1 + 1, t: 'filter' }, FILTER_COLORS.indexOf(fCol))) return null;
      }
    }
    return finalize(r, id, o, cells, solMap, used, path, true);
  }

  // Cruzamento simétrico em X (como a fase 3 do usuário, expandida na grade 7x9!)
  const yA = int(r, 0, 1);
  const yB = int(r, 3, 4);
  const yC = int(r, 5, 6);
  const yD = int(r, 7, 8);
  const xIn = int(r, 1, 2);
  const [c0, c1] = pairColors;

  for (const [si, side] of ([-1, 1] as const).entries()) {
    const col = si === 0 ? c0 : c1;
    const xE = side === -1 ? 0 : 6;
    const xT = side === -1 ? 6 : 0;
    const xM1 = side === -1 ? xIn : mirrorX(xIn);
    const xM2 = side === -1 ? mirrorX(xIn) : xIn;
    const dIn: Dir = side === -1 ? 'E' : 'W';
    const yStartRow = si === 0 ? yA : yD;
    const yMidRow = si === 0 ? yC : yB;
    const yEndRow = si === 0 ? yD : yA;
    const vDir: Dir = si === 0 ? 'S' : 'N';
    const r1 = reflect(dIn, 0) === vDir ? 0 : 1;
    const r2 = reflect(vDir, 0) === dIn ? 0 : 1;
    const r3 = reflect(dIn, 0) === vDir ? 0 : 1;
    const r4 = reflect(vDir, 0) === dIn ? 0 : 1;
    const eCol: Color = hasFilter ? 7 : col;
    const tCol: Color = hasFilter ? pick(r, [1, 2, 4] as Color[]) : col;

    if (
      !place({ x: xE, y: yStartRow, t: 'emitter', dir: dIn, color: eCol }) ||
      !place({ x: xM1, y: yStartRow, t: 'mirror' }, r1) ||
      !place({ x: xM1, y: yMidRow, t: 'mirror' }, r2) ||
      !place({ x: xM2, y: yMidRow, t: 'mirror' }, r3) ||
      !place({ x: xM2, y: yEndRow, t: 'mirror' }, r4) ||
      !place({ x: xT, y: yEndRow, t: 'target', color: tCol })
    ) {
      return null;
    }
    if (
      !markLine(xE, yStartRow, xM1, yStartRow) ||
      !markLine(xM1, yStartRow, xM1, yMidRow) ||
      !markLine(xM1, yMidRow, xM2, yMidRow) ||
      !markLine(xM2, yMidRow, xM2, yEndRow) ||
      !markLine(xM2, yEndRow, xT, yEndRow)
    ) {
      return null;
    }
    if (hasFilter && !used.has(key(3, yMidRow))) {
      place({ x: 3, y: yMidRow, t: 'filter' }, FILTER_COLORS.indexOf(tCol));
    }
  }
  return finalize(r, id, o, cells, solMap, used, path, true);
}

// =========================================================================
// ARQUÉTIPO 4: BARRAMENTO DICROICO / DIVISOR (Inspirado nas fases 14, 15, 19!)
// Emissores paralelos na base com dicroicos/divisores descascando cores para alvos ou prisma!
// =========================================================================
function tryBus(r: Rng, id: number, o: GenOptions): { level: Level; sol: Rots } | null {
  const cells: Cell[] = [];
  const solMap = new Map<Cell, number>();
  const used = new Set<string>();
  const path = new Set<string>();

  const markLine = (x1: number, y1: number, x2: number, y2: number): boolean => {
    const dx = Math.sign(x2 - x1);
    const dy = Math.sign(y2 - y1);
    const steps = Math.abs(x2 - x1) + Math.abs(y2 - y1);
    for (let s = 1; s < steps; s++) {
      const k = key(x1 + dx * s, y1 + dy * s);
      if (used.has(k)) return false;
      path.add(k);
    }
    return true;
  };
  const place = (c: Cell, state?: number): boolean => {
    const k = key(c.x, c.y);
    if (used.has(k)) return false;
    used.add(k);
    cells.push(c);
    if (state !== undefined) solMap.set(c, state);
    return true;
  };

  const useDichroic = (o.dichroics ?? 0) > 0;
  const usePrism = (o.prisms ?? (o.prism ? 1 : 0)) > 0;

  if (useDichroic) {
    // Inspirado nas fases 15 e 19: coluna de dicroicos descascando R, G, B de um feixe branco ou 3 mistos!
    const colE = r() < 0.5 ? 5 : 1;
    const toSide: Dir = colE === 5 ? 'W' : 'E';
    const colMid = 3;
    const ys = [7, 5, 3];
    const order = ([1, 2, 4] as (1 | 2 | 4)[]).sort(() => r() - 0.5);

    if (!place({ x: colE, y: 8, t: 'emitter', dir: 'N', color: 7 })) return null;
    if (!markLine(colE, 8, colE, 3)) return null;

    if (usePrism) {
      // Descascados em colE → re-agrupados em colMid → Prisma em (3, 1) → alvos simétricos em 0, 3, 6!
      if (!place({ x: colMid, y: 1, t: 'prism' })) return null;
      if (!place({ x: colMid, y: 0, t: 'target', color: 2 })) return null;
      if (!place({ x: 0, y: 1, t: 'mirror' }, reflect('W', 0) === 'S' ? 0 : 1)) return null;
      if (!place({ x: 6, y: 1, t: 'mirror' }, reflect('E', 0) === 'S' ? 0 : 1)) return null;
      if (!place({ x: 0, y: 2, t: 'target', color: 1 })) return null;
      if (!place({ x: 6, y: 2, t: 'target', color: 4 })) return null;
      if (!markLine(colMid, 7, colMid, 1) || !markLine(colMid, 1, colMid, 0) || !markLine(0, 1, colMid, 1) || !markLine(colMid, 1, 6, 1)) return null;

      for (let i = 0; i < 3; i++) {
        const y = ys[i]!;
        const c = order[i]!;
        const r1 = reflect('N', 0) === toSide ? 0 : 1;
        const r2 = reflect(toSide, 0) === 'N' ? 0 : 1;
        if (!place({ x: colE, y, t: 'dichroic', color: c }, r1)) return null;
        if (!place({ x: colMid, y, t: 'dichroic', color: c }, r2)) return null;
        if (!markLine(colE, y, colMid, y)) return null;
      }
      return finalize(r, id, o, cells, solMap, used, path, false);
    }

    // Sem prisma: descasca R, G, B em 3 linhas, sobe em escada limpa até alvos no topo!
    const targetYs = [0, 1, 2];
    const rSide = reflect('N', 0) === toSide ? 0 : 1;
    const rUp = reflect(toSide, 0) === 'N' ? 0 : 1;
    const rOut = reflect('N', 0) === OPP[toSide] ? 0 : 1;
    const targetX = colE === 5 ? 6 : 0;
    for (let i = 0; i < 3; i++) {
      const y = ys[i]!;
      const c = order[i]!;
      const mx = colE === 5 ? 2 - i : 4 + i;
      if (!inside(mx, y)) return null;
      const ty = targetYs[i]!;
      if (!place({ x: colE, y, t: 'dichroic', color: c }, rSide)) return null;
      if (!place({ x: mx, y, t: 'mirror' }, rUp)) return null;
      if (!place({ x: mx, y: ty, t: 'mirror' }, rOut)) return null;
      if (!place({ x: targetX, y: ty, t: 'target', color: c })) return null;
      if (!markLine(colE, y, mx, y) || !markLine(mx, y, mx, ty) || !markLine(mx, ty, targetX, ty)) return null;
    }
    return finalize(r, id, o, cells, solMap, used, path, false);
  }

  // Barramento de Splitters + Filtros (inspirado na fase 14, com solução estritamente única!)
  // Dois emissores de 2 cores (cada um filtrado para uma componente única) + um emissor da 3ª cor pura
  // convergem em um alvo branco (ou num prisma que gera branco!).
  const flip = r() < 0.5;
  const cols = flip ? [2, 1, 0] : [4, 5, 6];
  const sideDir: Dir = flip ? 'E' : 'W';
  const filterX = 3;
  const targetX = flip ? 5 : 1;
  const trip = pick(r, [
    [
      [3, 1], // Amarelo (R+G) → filtra R (única fonte de R!)
      [6, 4], // Ciano (G+B) → filtra B (única fonte de B!)
      [2, 2], // Verde puro (sem filtro, fornece G)
    ],
    [
      [3, 2], // Amarelo (R+G) → filtra G
      [5, 4], // Rosa (R+B) → filtra B
      [1, 1], // Vermelho puro
    ],
    [
      [5, 1], // Rosa (R+B) → filtra R
      [6, 2], // Ciano (G+B) → filtra G
      [4, 4], // Azul puro
    ],
  ] as [Color, Color][][]);
  const splitYs = [4, 5, 6];
  if (!place({ x: targetX, y: 1, t: 'target', color: 7 })) return null;
  for (let i = 0; i < 3; i++) {
    const cx = cols[i]!;
    const sy = splitYs[i]!;
    const [ec, chosen] = trip[i]!;
    const rSplit = reflect('N', 0) === sideDir ? 0 : 1;
    const mx = flip ? (i === 0 ? 6 : i === 1 ? 5 : 4) : i === 0 ? 0 : i === 1 ? 1 : 2;
    if (
      !place({ x: cx, y: 8, t: 'emitter', dir: 'N', color: ec }) ||
      !place({ x: cx, y: sy, t: 'splitter' }, rSplit) ||
      !place({ x: cx, y: 0, t: 'target', color: ec }) ||
      !place({ x: mx, y: sy, t: 'mirror' }, reflect(sideDir, 0) === 'N' ? 0 : 1) ||
      !markLine(cx, 8, cx, sy) ||
      !markLine(cx, sy, cx, 0) ||
      !markLine(cx, sy, mx, sy)
    ) {
      return null;
    }
    if (ec !== chosen && !place({ x: filterX, y: sy, t: 'filter' }, FILTER_COLORS.indexOf(chosen))) return null;
    if (mx === targetX) {
      if (!markLine(targetX, sy, targetX, 1)) return null;
    } else {
      const toT: Dir = mx < targetX ? 'E' : 'W';
      if (!place({ x: mx, y: 1, t: 'mirror' }, reflect('N', 0) === toT ? 0 : 1)) return null;
      if (!markLine(mx, sy, mx, 1) || !markLine(mx, 1, targetX, 1)) return null;
    }
  }
  return finalize(r, id, o, cells, solMap, used, path, false);
}

// =========================================================================
// ARQUÉTIPO 5: ORGÂNICO NATIVO 7x9 (grade inteira, passos mais longos)
// =========================================================================
function tryOrganic(r: Rng, id: number, o: GenOptions): { level: Level; sol: Rots } | null {
  const nBeams = o.beams ?? (o.mirrors >= 9 ? 3 : o.mirrors >= 6 ? 2 : 1);
  const d: Draft = { r, cells: [], sol: [], used: new Set(), path: new Set() };
  let left = o.mirrors;
  let filters = o.filters ?? 0;
  let splitters = o.splitters ?? 0;
  let dichroics = o.dichroics ?? 0;

  for (let i = 0; i < (o.merge ?? 0); i++) {
    let tx: number;
    let ty: number;
    let tries = 0;
    do {
      if (++tries > 40) return null;
      tx = int(r, 1, W - 2);
      ty = int(r, 1, H - 2);
    } while (d.used.has(key(tx, ty)) || d.path.has(key(tx, ty)));
    const color = pick(r, MERGED);
    d.cells.push({ x: tx, y: ty, t: 'target', color });
    d.used.add(key(tx, ty));
    const sides = [...DIRS].sort(() => r() - 0.5);
    for (const [j, comp] of bits(color).entries()) {
      if (!walk(d, tx, ty, sides[j]!, comp, int(r, 1, o.mergeMirrors ?? 2), -1, false, 'emitter')) return null;
    }
  }
  for (let b = 0; b < nBeams; b++) {
    const k = b === nBeams - 1 ? left : Math.max(1, Math.round(o.mirrors / nBeams) + int(r, -1, 1));
    left -= k;
    if (k < 0) return null;
    const prism = b < (o.prisms ?? (o.prism ? 1 : 0));
    const filter = !prism && filters > 0;
    if (filter) filters--;
    let x: number;
    let y: number;
    let tries = 0;
    do {
      if (++tries > 40) return null;
      x = int(r, 0, W - 1);
      y = int(r, 0, H - 1);
    } while (d.used.has(key(x, y)) || d.path.has(key(x, y)));
    const dich = !prism && !filter && dichroics > 0 && k >= 2;
    if (dich) dichroics--;
    const color: Color = prism ? 7 : filter || dich ? pick(r, MULTI) : pick(r, COLORS);
    d.cells.push({ x, y, t: 'emitter', dir: pick(r, DIRS), color });
    d.used.add(key(x, y));
    const prismAt = prism ? int(r, 0, Math.min(2, k)) : -1;
    const split = dich || (!prism && !filter && splitters > 0 && k >= 2);
    if (split && !dich) splitters--;
    const splitAt = split ? int(r, 0, Math.min(2, k - 2)) : -1;
    const cell = d.cells.at(-1) as Extract<Cell, { t: 'emitter' }>;
    if (!walk(d, x, y, cell.dir, color, k, prismAt, filter, 'target', splitAt, dich)) return null;
  }
  if (filters > 0 || splitters > 0 || dichroics > 0) return null;

  const solMap = new Map<Cell, number>();
  let si = 0;
  for (const c of d.cells) {
    if (isPiece(c) && c.t !== 'prism') solMap.set(c, d.sol[si++]!);
  }
  return finalize(r, id, o, d.cells, solMap, d.used, d.path, o.symWalls === true);
}

function tryOne(r: Rng, id: number, o: GenOptions): { level: Level; sol: Rots } | null {
  switch (o.pattern ?? 'organic') {
    case 'prismRecombine':
      return tryPrismRecombine(r, id, o);
    case 'prismCycle':
      return tryPrismCycle(r, id, o);
    case 'symmetric':
      return trySymmetric(r, id, o);
    case 'bus':
      return tryBus(r, id, o);
    default:
      return tryOrganic(r, id, o);
  }
}

export function generate(seed: number, opts: GenOptions | number, id: number = seed): Level {
  const o: GenOptions = typeof opts === 'number' ? { mirrors: opts } : opts;
  if (o.mirrors < 0) throw new Error('generate: espelhos negativos');
  const r = mulberry32(seed);
  const want = Math.max(1, o.candidates ?? 1);
  let best: { level: Level; quality: number } | null = null;
  let found = 0;
  for (let i = 0; i < MAX_ATTEMPTS; i++) {
    const built = tryOne(r, id, o);
    if (!built) continue;
    found++;
    if (want === 1) return built.level;
    const q = qualityScore(built.level, built.sol);
    if (!best || q > best.quality) best = { level: built.level, quality: q };
    if (found >= want) return best.level;
  }
  if (best) return best.level;
  throw new Error(`generate: nenhuma fase válida (seed ${seed}, ${JSON.stringify(o)})`);
}
