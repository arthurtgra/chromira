// Gerador de fases por crescimento: começa com os lançadores e vai colocando peças onde a luz da solução
// passa, sempre conferindo com o trace de verdade. Cada peça nova muda a luz; as pontas soltas (luz saindo
// da grade ou batendo em parede) recebem a próxima peça, até toda luz terminar num alvo. Os alvos tomam a
// cor que chega neles. Depois vêm distratoras, paredes para a solução ser única e o embaralhamento inicial.
import { countEssential, essentialKey, litCells, MAX_SPACE, searchSpace } from '../src/core/solver.ts';
import { DELTA, FILTER_COLORS, LEFT, OPP, RIGHT, isPiece, key, pieceStates, pieces, placeCells, reflect, trace } from '../src/core/trace.ts';
import { segCells } from '../src/core/difficulty.ts';
import type { Cell, Color, Dir, Level, Rots, Segment } from '../src/core/types.ts';

export const W = 7;
export const H = 9;
const DIRS: Dir[] = ['N', 'E', 'S', 'W'];

export type Rng = () => number;
export function rng(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = <T>(r: Rng, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
const shuffle = <T>(r: Rng, xs: T[]): T[] => {
  for (let i = xs.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [xs[i], xs[j]] = [xs[j]!, xs[i]!];
  }
  return xs;
};
const inside = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < W && y < H;
const bits = (c: number): Color[] => ([1, 2, 4] as Color[]).filter((b) => c & b);
const swapRB = (c: number): Color => ((c & 2) | ((c & 1) << 2) | ((c & 4) >> 2)) as Color;
const MIRROR_DIR: Record<Dir, Dir> = { N: 'N', S: 'S', E: 'W', W: 'E' };

export interface Spec {
  emitters: Color[]; // cores dos lançadores
  prisms?: number; // prismas fixos que a luz pode usar
  splitters?: number;
  dichroics?: number;
  filters?: number;
  need?: Partial<Record<'splits' | 'combines' | 'passes' | 'filters' | 'dichroics' | 'splitters' | 'mixes', number>>;
  rail?: 'mirror' | 'prism';
  // Prisma que junta três cores em branco, montado de propósito: as cores vêm de lançadores próprios
  // ('emitters') ou de um prisma que abre luz branca antes ('split': as três; 'mixed': duas, mais um lançador).
  combine?: 'emitters' | 'split' | 'mixed';
  decoys?: [number, number];
  decoyKinds?: ('mirror' | 'prism' | 'splitter' | 'dichroic')[];
  leaks?: number; // feixes que podem terminar fora da grade ou numa parede
  symmetric?: boolean;
  maxMirrors?: number;
  maxTargets?: number;
  minTargets?: number;
  minMirrors?: number; // espelhos da solução (sem contar distratoras)
  minMoves?: number;
}

interface Draft {
  cells: Cell[];
  sol: Map<Cell, number>;
}

const clone = (d: Draft): Draft => {
  const m = new Map<Cell, Cell>(d.cells.map((c) => [c, { ...c }]));
  return { cells: d.cells.map((c) => m.get(c)!), sol: new Map([...d.sol].map(([c, v]) => [m.get(c)!, v])) };
};

export function toLevel(d: Draft, id = 0): Level {
  return { id, w: W, h: H, cells: d.cells };
}
export function solOf(d: Draft): Rots {
  return d.cells.filter(isPiece).map((c) => d.sol.get(c) ?? 0);
}

// Peça na célula, com o estado da solução. Na simetria, a cópia espelhada leva a peça trocando / por \ e
// vermelho por azul.
type Place = { cell: Cell; state?: number };

function mirrorPlace(p: Place): Place | null {
  const c = p.cell;
  const x = W - 1 - c.x;
  if (x === c.x) {
    // Coluna do meio: só peças simétricas por si mesmas.
    if (c.t === 'prism' || c.t === 'wall' || c.t === 'target') return null;
    if (c.t === 'emitter' && (c.dir === 'N' || c.dir === 'S') && swapRB(c.color) === c.color) return null;
    if (c.t === 'filter' && p.state === 1) return null;
    return { cell: { ...c, x: -99 } };
  }
  switch (c.t) {
    case 'mirror':
    case 'splitter':
      return { cell: { ...c, x }, state: 1 - (p.state ?? 0) };
    case 'dichroic':
      return { cell: { ...c, x, color: swapRB(c.color) as 1 | 2 | 4 }, state: 1 - (p.state ?? 0) };
    case 'filter':
      return { cell: { ...c, x }, state: p.state === 0 ? 2 : p.state === 2 ? 0 : 1 };
    case 'emitter':
      return { cell: { ...c, x, dir: MIRROR_DIR[c.dir], color: swapRB(c.color) } };
    case 'target':
      return { cell: { ...c, x, color: swapRB(c.color) } };
    default:
      return { cell: { ...c, x } };
  }
}

export class Builder {
  d: Draft = { cells: [], sol: new Map() };
  readonly r: Rng;
  readonly spec: Spec;
  constructor(r: Rng, spec: Spec) {
    this.r = r;
    this.spec = spec;
  }

  at(x: number, y: number): Cell | undefined {
    return this.d.cells.find((c) => c.x === x && c.y === y);
  }

  // Coloca as peças (e as espelhadas, na simetria). Falha sem mudar nada se alguma célula estiver ocupada.
  place(ps: Place[]): boolean {
    const all: Place[] = [];
    for (const p of ps) {
      all.push(p);
      if (this.spec.symmetric) {
        const m = mirrorPlace(p);
        if (m && m.cell.x === -99) return false;
        if (m) all.push(m);
      }
    }
    const seen = new Set<string>();
    for (const p of all) {
      const k = key(p.cell.x, p.cell.y);
      if (!inside(p.cell.x, p.cell.y) || this.at(p.cell.x, p.cell.y) || seen.has(k)) return false;
      seen.add(k);
    }
    for (const p of all) {
      this.d.cells.push(p.cell);
      if (isPiece(p.cell)) this.d.sol.set(p.cell, p.state ?? 0);
    }
    return true;
  }

  level(): Level {
    return toLevel(this.d);
  }
  trace() {
    return trace(this.level(), solOf(this.d));
  }
}

const segDir = (s: Segment): Dir =>
  s.x2 > s.x1 ? 'E' : s.x2 < s.x1 ? 'W' : s.y2 > s.y1 ? 'S' : 'N';

interface Loose {
  seg: Segment;
  dir: Dir;
  color: Color;
  cells: [number, number][]; // células vazias livres ao longo do trecho (sem a de partida)
}

// Luz por célula: quantos trechos passam e em que eixos.
function litMap(segs: Segment[]): Map<string, { n: number; axes: Set<string> }> {
  const m = new Map<string, { n: number; axes: Set<string> }>();
  for (const s of segs) {
    const axis = s.x1 === s.x2 ? 'v' : 'h';
    for (const k of segCells(s)) {
      const e = m.get(k) ?? { n: 0, axes: new Set() };
      e.n++;
      e.axes.add(axis);
      m.set(k, e);
    }
  }
  return m;
}

// Células vazias à frente de (x, y) na direção dir (espaço para a luz seguir dali).
function room(b: Builder, x: number, y: number, dir: Dir): number {
  let n = 0;
  for (;;) {
    x += DELTA[dir][0];
    y += DELTA[dir][1];
    if (!inside(x, y) || b.at(x, y)) return n;
    n++;
  }
}

// Estado de espelho/divisor/dicroico que manda a luz (andando em dir) para o lado com mais espaço; às vezes
// o outro, se também tiver espaço.
function turnState(b: Builder, x: number, y: number, dir: Dir): number | null {
  const opts = [0, 1].filter((st) => room(b, x, y, reflect(dir, st)) >= 2);
  return opts.length === 0 ? null : pick(b.r, opts);
}

function looseEnds(b: Builder, segs: Segment[]): Loose[] {
  const lit = litMap(segs);
  const out: Loose[] = [];
  for (const s of segs) {
    const endInside = Number.isInteger(s.x2) && Number.isInteger(s.y2) && inside(s.x2, s.y2);
    if (endInside) continue; // terminou numa peça (alvo, espelho, prisma...): segue pelo trace
    const dir = segDir(s);
    const cells: [number, number][] = [];
    let x = s.x1;
    let y = s.y1;
    for (;;) {
      x += DELTA[dir][0];
      y += DELTA[dir][1];
      if (!inside(x, y) || b.at(x, y)) break;
      if ((lit.get(key(x, y))?.n ?? 0) === 1) cells.push([x, y]);
    }
    out.push({ seg: s, dir, color: s.color, cells });
  }
  return out;
}

// Caminho com até `turns` espelhos novos, de (x, y) andando em dir, até a célula alvo (chegando na direção
// arrive, se dada). Só curva em célula vazia e apagada; atravessa células vazias acesas só de lado.
function route(
  b: Builder,
  lit: Map<string, { n: number; axes: Set<string> }>,
  x0: number,
  y0: number,
  dir0: Dir,
  gx: number,
  gy: number,
  arrive: Dir | undefined,
  turns: number,
  firstFree: Set<string>, // células do trecho de partida onde pode curvar
  avoid: Set<string> = new Set(), // células já reservadas (outros caminhos planejados)
  trail?: Set<string>, // recebe as células por onde o caminho escolhido passa
): Place[] | null {
  type St = { x: number; y: number; dir: Dir; t: number; path: Place[]; used: Set<string> };
  const q: St[] = [{ x: x0, y: y0, dir: dir0, t: 0, path: [], used: new Set() }];
  let found: Place[][] = [];
  const trails = new Map<Place[], Set<string>>();
  let guard = 0;
  while (q.length > 0 && guard++ < 4000) {
    const s = q.shift()!;
    let x = s.x;
    let y = s.y;
    for (;;) {
      x += DELTA[s.dir][0];
      y += DELTA[s.dir][1];
      if (!inside(x, y)) break;
      const k = key(x, y);
      if (x === gx && y === gy) {
        if (arrive === undefined || arrive === s.dir) {
          found.push(s.path);
          trails.set(s.path, new Set(s.used));
        }
        break;
      }
      if (b.at(x, y) || s.used.has(k) || avoid.has(k)) break;
      s.used.add(k);
      const e = lit.get(k);
      const axis = s.dir === 'N' || s.dir === 'S' ? 'v' : 'h';
      // t = 0: ainda no trecho solto (a própria luz); só curva onde nenhuma outra luz passa.
      const onStart = s.t === 0 && firstFree.has(k);
      if (s.t > 0 && e && e.axes.has(axis)) break; // não andar em cima de outra luz
      const canTurn = s.t < turns && (s.t === 0 ? onStart : !e);
      if (canTurn) {
        for (const nd of [LEFT[s.dir], RIGHT[s.dir]]) {
          const state = reflect(s.dir, 0) === nd ? 0 : 1;
          q.push({
            x,
            y,
            dir: nd,
            t: s.t + 1,
            path: [...s.path, { cell: { x, y, t: 'mirror' }, state }],
            used: new Set(s.used),
          });
        }
      }
    }
    if (found.length > 6) break;
  }
  if (found.length === 0) return null;
  found = found.filter((p) => p.length > 0 || turns === 0);
  if (found.length === 0) return null;
  const chosen = pick(b.r, found);
  if (trail) for (const k of trails.get(chosen) ?? []) trail.add(k);
  return chosen;
}

export interface Counts {
  splits: number;
  combines: number;
  passes: number;
  filters: number;
  dichroics: number;
  splitters: number;
  mixes: number;
}

export function counts(level: Level, sol: Rots): Counts {
  const r = trace(level, sol);
  const placed = placeCells(level, sol);
  const at = new Map(placed.map((c) => [key(c.x, c.y), c]));
  const lit = litCells(level, sol);
  let splits = 0;
  let passes = 0;
  for (const s of r.segments) {
    if (at.get(key(s.x2, s.y2))?.t !== 'prism') continue;
    if (s.color === 7) splits++;
    else passes++;
  }
  const n = (t: string): number => placed.filter((c) => c.t === t && lit.has(key(c.x, c.y))).length;
  const mixes = level.cells.filter((c) => {
    if (c.t !== 'target') return false;
    const arriving = r.segments.filter((s) => s.x2 === c.x && s.y2 === c.y);
    return new Set(arriving.map(segDir)).size > 1;
  }).length;
  return {
    splits,
    combines: r.combined.length,
    passes: passes - 3 * r.combined.length,
    filters: n('filter'),
    dichroics: n('dichroic'),
    splitters: n('splitter'),
    mixes,
  };
}

function placeEmitters(b: Builder): boolean {
  const { r, spec } = b;
  for (const color of spec.emitters) {
    let ok = false;
    for (let tries = 0; tries < 60 && !ok; tries++) {
      // Lançadores perto da borda, apontando para dentro com espaço à frente.
      const edge = r() < 0.75;
      const x = edge ? pick(r, [0, 1, W - 2, W - 1, Math.floor(r() * W)]) : Math.floor(r() * W);
      const y = edge ? pick(r, [0, 1, H - 2, H - 1, Math.floor(r() * H)]) : Math.floor(r() * H);
      const dirs = DIRS.filter((d) => {
        let run = 0;
        let cx = x;
        let cy = y;
        for (;;) {
          cx += DELTA[d][0];
          cy += DELTA[d][1];
          if (!inside(cx, cy) || b.at(cx, cy)) break;
          run++;
        }
        return run >= 3;
      });
      if (dirs.length === 0) continue;
      const dir = pick(r, dirs);
      if (spec.symmetric && x === (W - 1) / 2 && (dir === 'E' || dir === 'W' || swapRB(color) !== color)) continue;
      ok = b.place([{ cell: { x, y, t: 'emitter', dir, color } }]);
    }
    if (!ok) return false;
  }
  return true;
}

// Uma ação de crescimento numa ponta solta. Devolve true se mudou algo.
function grow(b: Builder, need: Counts, have: Counts, budget: Budget): boolean {
  const { r } = b;
  const tr = b.trace();
  const lit = litMap(tr.segments);
  const loose = looseEnds(b, tr.segments);
  if (loose.length === 0) return false;
  const end = pick(r, loose);
  const free = new Set(end.cells.map(([x, y]) => key(x, y)));
  const c = end.color;
  type Act = [number, () => boolean];
  const acts: Act[] = [];
  const cellsFar = end.cells.filter(([x, y]) => Math.abs(x - end.seg.x1) + Math.abs(y - end.seg.y1) >= 1);
  // Prefere células mais longe da partida: feixes longos usam a grade inteira.
  const at = (): [number, number] | null => {
    if (!cellsFar.length) return null;
    const ws = cellsFar.map(([x, y]) => Math.min(4, Math.abs(x - end.seg.x1) + Math.abs(y - end.seg.y1)) ** 1.5);
    let v = r() * ws.reduce((a, w) => a + w, 0);
    return cellsFar.find((_, i) => (v -= ws[i]!) < 0) ?? cellsFar.at(-1)!;
  };
  // Esta luz ainda pode cumprir algo que a receita pede: não termina num alvo antes disso.
  const useful =
    (c === 7 && have.splits < need.splits && budget.prisms > 0) ||
    (bits(c).length > 1 && have.filters < need.filters && budget.filters > 0) ||
    (bits(c).length > 1 && have.dichroics < need.dichroics && budget.dichroics > 0) ||
    (have.splitters < need.splitters && budget.splitters > 0);
  const hold = useful ? 0.05 : 1;
  const nTargets = b.d.cells.filter((t) => t.t === 'target').length;
  const wantTargets = nTargets < (b.spec.minTargets ?? 1);

  // Prisma: luz branca abre (o que o jogo mais explora); luz de uma cor atravessa (pista falsa).
  if (budget.prisms > 0 && cellsFar.length) {
    const w = c === 7 ? (have.splits < need.splits ? 6 : 1.5) : have.passes < need.passes ? 3 : 0.3;
    acts.push([w, () => {
      const p = at()!;
      // Luz branca abrindo: as três saídas precisam de espaço.
      if (c === 7 && [LEFT[end.dir], end.dir, RIGHT[end.dir]].some((d) => room(b, p[0], p[1], d) < 2)) return false;
      if (!b.place([{ cell: { x: p[0], y: p[1], t: 'prism' } }])) return false;
      budget.prisms--;
      return true;
    }]);
  }
  // Juntar três cores num prisma: leva esta luz até um prisma por um lado ainda livre.
  if (bits(c).length === 1 && have.combines < need.combines) {
    acts.push([6, () => feedPrism(b, end, lit, free, budget)]);
  }
  if (budget.splitters > 0 && cellsFar.length) {
    acts.push([have.splitters < need.splitters ? 4 : 0.6, () => {
      const p = at()!;
      const st = turnState(b, p[0], p[1], end.dir);
      if (st === null || room(b, p[0], p[1], end.dir) < 2) return false;
      if (!b.place([{ cell: { x: p[0], y: p[1], t: 'splitter' }, state: st }])) return false;
      budget.splitters--;
      return true;
    }]);
  }
  if (budget.dichroics > 0 && bits(c).length > 1 && cellsFar.length) {
    acts.push([have.dichroics < need.dichroics ? 5 : 0.8, () => {
      const p = at()!;
      const col = pick(r, bits(c)) as 1 | 2 | 4;
      const st = turnState(b, p[0], p[1], end.dir);
      if (st === null || room(b, p[0], p[1], end.dir) < 2) return false;
      if (!b.place([{ cell: { x: p[0], y: p[1], t: 'dichroic', color: col }, state: st }])) return false;
      budget.dichroics--;
      return true;
    }]);
  }
  if (budget.filters > 0 && bits(c).length > 1 && cellsFar.length) {
    acts.push([have.filters < need.filters ? 5 : 0.6, () => {
      const p = at()!;
      const col = pick(r, bits(c));
      if (!b.place([{ cell: { x: p[0], y: p[1], t: 'filter' }, state: FILTER_COLORS.indexOf(col) }])) return false;
      budget.filters--;
      return true;
    }]);
  }
  // Misturar: leva a luz até um alvo que ainda não tem esta cor.
  const targets = b.d.cells.filter((t) => t.t === 'target');
  if (targets.length > 0) {
    const w = (have.mixes < need.mixes ? 5 : wantTargets ? 0.3 : 1.2) * hold;
    acts.push([w, () => {
      for (const t of shuffle(r, [...targets])) {
        const got = tr.received[key(t.x, t.y)] ?? 0;
        if (got & c || got === 0) continue;
        const p = route(b, lit, end.seg.x1, end.seg.y1, end.dir, t.x, t.y, undefined, 2, free);
        if (p && p.length <= budget.mirrors && b.place(p)) {
          budget.mirrors -= p.length;
          return true;
        }
      }
      return false;
    }]);
  }
  // Curva simples (segue crescendo depois).
  if (budget.mirrors > 0 && cellsFar.length) {
    acts.push([2.5, () => {
      const p = at()!;
      const st = turnState(b, p[0], p[1], end.dir);
      if (st === null) return false;
      if (!b.place([{ cell: { x: p[0], y: p[1], t: 'mirror' }, state: st }])) return false;
      budget.mirrors--;
      return true;
    }]);
  }
  // Terminar num alvo novo (longe da partida, para a luz ter caminho).
  if (budget.targets > 0) {
    const far = end.cells.filter(([x, y]) => Math.abs(x - end.seg.x1) + Math.abs(y - end.seg.y1) >= 2);
    if (far.length) {
      const mirrorsUsed = b.d.cells.filter((m) => m.t === 'mirror').length;
      const early = mirrorsUsed < (b.spec.minMirrors ?? 0) && !wantTargets ? 0.3 : 1;
      acts.push([(wantTargets ? 4 : 2) * early * hold, () => {
        const p = pick(r, far);
        if (!b.place([{ cell: { x: p[0], y: p[1], t: 'target', color: c } }])) return false;
        budget.targets--;
        return true;
      }]);
    }
  }
  // Deixar a luz sair (feixe que só atrapalha, ou ramo sobrando de um divisor).
  if (budget.leaks > 0) {
    acts.push([0.4 * hold, () => {
      budget.leaks--;
      budget.leaked.add(`${end.seg.x1},${end.seg.y1},${end.dir},${end.color}`);
      return true;
    }]);
  }

  const total = acts.reduce((s, [w]) => s + w, 0);
  for (let tries = 0; tries < 4 && total > 0; tries++) {
    let x = r() * total;
    const act = acts.find(([w]) => (x -= w) < 0) ?? acts.at(-1)!;
    if (act[1]()) return true;
  }
  return false;
}

interface Budget {
  mirrors: number;
  prisms: number;
  splitters: number;
  dichroics: number;
  filters: number;
  targets: number;
  leaks: number;
  leaked: Set<string>;
}

// Leva uma luz de uma cor até um prisma, por um lado onde ainda não chega luz, sem repetir cor.
function feedPrism(b: Builder, end: Loose, lit: Map<string, { n: number; axes: Set<string> }>, free: Set<string>, budget: Budget): boolean {
  const { r } = b;
  const tr = b.trace();
  const incoming = new Map<string, { dir: Dir; color: number }[]>();
  for (const s of tr.segments) {
    const k = key(s.x2, s.y2);
    if (b.at(s.x2, s.y2)?.t !== 'prism') continue;
    incoming.set(k, [...(incoming.get(k) ?? []), { dir: segDir(s), color: s.color }]);
  }
  const prisms = b.d.cells.filter((p) => p.t === 'prism');
  // Prismas que já recebem 1 ou 2 cores separadas (nenhuma branca) e não têm esta cor.
  const cands = prisms.filter((p) => {
    const ins = incoming.get(key(p.x, p.y)) ?? [];
    return ins.length > 0 && ins.length < 3 && ins.every((i) => i.color !== 7 && !(i.color & end.color));
  });
  for (const p of shuffle(r, cands)) {
    const ins = incoming.get(key(p.x, p.y))!;
    const sides = DIRS.filter((d) => !ins.some((i) => i.dir === d));
    for (const arrive of shuffle(r, sides)) {
      // A saída (lado sem entrada) precisa ter espaço para a luz branca seguir.
      const path = route(b, lit, end.seg.x1, end.seg.y1, end.dir, p.x, p.y, arrive, 2, free);
      if (path && path.length <= budget.mirrors && b.place(path)) {
        budget.mirrors -= path.length;
        return true;
      }
    }
  }
  // Sem prisma esperando: põe um prisma novo no caminho desta luz (ela atravessa por enquanto).
  if (budget.prisms > 0 && end.cells.length > 1) {
    const p = pick(r, end.cells.slice(1));
    if (b.place([{ cell: { x: p[0], y: p[1], t: 'prism' } }])) {
      budget.prisms--;
      return true;
    }
  }
  return false;
}

// Caminho de volta: sai de (x, y) na direção dir, curva até `turns` vezes e termina num lançador apontado
// para trás (a luz faz o caminho ao contrário). Só usa células vazias e apagadas.
function reverseWalk(
  b: Builder,
  x: number,
  y: number,
  dir: Dir,
  color: Color,
  turns: number,
  lit: Map<string, { n: number; axes: Set<string> }> = litMap(b.trace().segments),
  used: Set<string> = new Set(),
): Place[] | null {
  const { r } = b;
  const out: Place[] = [];
  for (let leg = 0; leg <= turns; leg++) {
    const run: [number, number][] = [];
    let cx = x;
    let cy = y;
    for (;;) {
      cx += DELTA[dir][0];
      cy += DELTA[dir][1];
      const k = key(cx, cy);
      if (!inside(cx, cy) || b.at(cx, cy) || used.has(k)) break;
      const e = lit.get(k);
      if (e && e.axes.has(dir === 'N' || dir === 'S' ? 'v' : 'h')) break;
      if (!e) run.push([cx, cy]);
    }
    if (run.length === 0) return null;
    const [px, py] = pick(r, run.length > 1 ? run.slice(1) : run);
    for (let s = 1; ; s++) {
      const k = key(x + DELTA[dir][0] * s, y + DELTA[dir][1] * s);
      used.add(k);
      if (k === key(px, py)) break;
    }
    const last = leg === turns || r() < 0.3;
    if (last) {
      out.push({ cell: { x: px, y: py, t: 'emitter', dir: OPP[dir], color } });
      return out;
    }
    const nd = r() < 0.5 ? LEFT[dir] : RIGHT[dir];
    // A luz chega andando OPP[nd] e sai andando OPP[dir].
    out.push({ cell: { x: px, y: py, t: 'mirror' }, state: reflect(OPP[nd], 0) === OPP[dir] ? 0 : 1 });
    x = px;
    y = py;
    dir = nd;
  }
  return null;
}

export function seedCombine(b: Builder, mode: 'emitters' | 'split' | 'mixed'): boolean {
  const { r } = b;
  const px = 1 + Math.floor(r() * (W - 2));
  const py = 1 + Math.floor(r() * (H - 2));
  if (b.at(px, py) || !b.place([{ cell: { x: px, y: py, t: 'prism' } }])) return false;
  const outSide = pick(r, DIRS);
  const sides = shuffle(r, DIRS.filter((d) => d !== outSide));
  const colors = shuffle(r, [1, 2, 4] as Color[]);
  let fromSplit: Color[] = [];
  // Luz de antes de montar: as cores que já chegam atravessam o prisma até a terceira chegar, então os
  // caminhos são planejados sobre a luz inicial, reservando as células de cada um.
  let lit0 = litMap(b.trace().segments);
  const reserved = new Set<string>();
  if (mode !== 'emitters') {
    // Prisma que abre: lançador branco atrás dele; as saídas vão até os lados do prisma que junta.
    const qx = Math.floor(r() * W);
    const qy = Math.floor(r() * H);
    if (b.at(qx, qy) || Math.abs(qx - px) + Math.abs(qy - py) < 3) return false;
    const din = pick(r, DIRS);
    const back = reverseWalk(b, qx, qy, OPP[din], 7, r() < 0.5 ? 0 : 1);
    if (!back || !b.place([{ cell: { x: qx, y: qy, t: 'prism' } }, ...back])) return false;
    const outs: [Dir, Color][] = [
      [LEFT[din], 1],
      [din, 2],
      [RIGHT[din], 4],
    ];
    fromSplit = mode === 'split' ? [1, 2, 4] : shuffle(r, [1, 2, 4] as Color[]).slice(0, 2);
    const tr = b.trace();
    lit0 = litMap(tr.segments);
    for (const [i, c] of colors.entries()) {
      if (!fromSplit.includes(c)) continue;
      const side = sides[i]!;
      const dOut = outs.find(([, cc]) => cc === c)![0];
      const lit = lit0;
      const seg = tr.segments.find((s) => s.x1 === qx && s.y1 === qy && s.color === c);
      if (!seg) return false;
      const free = new Set<string>();
      let cx = qx;
      let cy = qy;
      for (;;) {
        cx += DELTA[dOut][0];
        cy += DELTA[dOut][1];
        if (!inside(cx, cy) || b.at(cx, cy)) break;
        if ((lit.get(key(cx, cy))?.n ?? 0) === 1) free.add(key(cx, cy));
      }
      const path = route(b, lit, qx, qy, dOut, px, py, OPP[side], 3, free, reserved, reserved);
      if (!path || !b.place(path)) return false;
    }
  }
  for (const [i, c] of colors.entries()) {
    if (fromSplit.includes(c)) continue;
    const walk = reverseWalk(b, px, py, sides[i]!, c, Math.floor(r() * 3), lit0, reserved);
    if (!walk || !b.place(walk)) return false;
  }
  return b.trace().combined.includes(key(px, py));
}

export const FAILS: Record<string, number> = {};
const fail = (k: string): null => {
  FAILS[k] = (FAILS[k] ?? 0) + 1;
  return null;
};

export interface Built {
  level: Level;
  sol: Rots;
}

// Cresce a fase até não sobrar ponta solta. null = não deu (o chamador tenta outra semente).
export function build(seed: number, spec: Spec): Built | null {
  const r = rng(seed);
  const b = new Builder(r, spec);
  if (!placeEmitters(b)) return fail('b1');
  if (spec.combine) {
    let ok = false;
    for (let t = 0; t < 40 && !ok; t++) {
      const snap = clone(b.d);
      ok = seedCombine(b, spec.combine);
      if (!ok) b.d = snap;
    }
    if (!ok) return fail('combine');
  }
  const need: Counts = { splits: 0, combines: 0, passes: 0, filters: 0, dichroics: 0, splitters: 0, mixes: 0, ...spec.need };
  const budget: Budget = {
    mirrors: spec.maxMirrors ?? 10,
    prisms: spec.prisms ?? 0,
    splitters: spec.splitters ?? 0,
    dichroics: spec.dichroics ?? 0,
    filters: spec.filters ?? 0,
    targets: spec.maxTargets ?? 6,
    leaks: spec.leaks ?? 0,
    leaked: new Set(),
  };
  for (let it = 0; it < 120; it++) {
    const lv = b.level();
    const sol = solOf(b.d);
    if (searchSpace(lv) > MAX_SPACE / 8) return fail('b2');
    const tr = trace(lv, sol);
    if (tr.segments.length > 60) return fail('b3');
    const loose = looseEnds(b, tr.segments).filter(
      (l) => !budget.leaked.has(`${l.seg.x1},${l.seg.y1},${l.dir},${l.color}`),
    );
    if (loose.length === 0) break;
    const have = counts(lv, sol);
    const snapshot = clone(b.d);
    const before = { ...budget, leaked: new Set(budget.leaked) };
    if (!grow(b, need, have, budget)) {
      b.d = snapshot;
      Object.assign(budget, before);
    }
  }
  const lv = b.level();
  const sol = solOf(b.d);
  const tr = trace(lv, sol);
  const leftover = looseEnds(b, tr.segments).filter((l) => !budget.leaked.has(`${l.seg.x1},${l.seg.y1},${l.dir},${l.color}`));
  if (leftover.length > 0) return fail('b4');
  // Alvos tomam a cor que chega; alvo apagado não serve.
  for (const c of b.d.cells) {
    if (c.t !== 'target') continue;
    const got = tr.received[key(c.x, c.y)] ?? 0;
    if (got === 0) return fail('b5');
    c.color = got as Color;
  }
  const have = counts(lv, sol);
  for (const k of Object.keys(need) as (keyof Counts)[]) if (have[k] < need[k]) return fail('b6');
  if (b.d.cells.filter((c) => c.t === 'target').length < (spec.minTargets ?? 1)) return fail('b7');
  if (b.d.cells.filter((c) => c.t === 'mirror').length < (spec.minMirrors ?? 0)) return fail('b8');
  // Todo lançador precisa chegar a algum alvo.
  const lit = litCells(lv, sol);
  if (!b.d.cells.filter((c) => c.t === 'target').every((t) => lit.has(key(t.x, t.y)))) return fail('b9');
  // Peça que a luz não toca vira distratora depois; aqui só as usadas.
  b.d.cells = b.d.cells.filter((c) => !isPiece(c) || lit.has(key(c.x, c.y)) || c.t === 'prism');
  b.d.cells = b.d.cells.filter((c) => c.t !== 'prism' || lit.has(key(c.x, c.y)));
  const out = b.level();
  return { level: out, sol: solOf(b.d) };
}

// Distratoras onde um giro errado de uma peça da solução leva a luz: assim elas parecem fazer parte do caminho.
export function addDecoys(built: Built, seed: number, n: number, kinds: Spec['decoyKinds'] = ['mirror'], symmetric = false): Built {
  const r = rng(seed);
  const level = { ...built.level, cells: [...built.level.cells] };
  let sol = [...built.sol];
  const lit = litCells(level, sol);
  const score = new Map<string, number>();
  pieces(level).forEach((c, i) => {
    for (let v = 0; v < pieceStates(c); v++) {
      if (v === sol[i]) continue;
      const alt = [...sol];
      alt[i] = v;
      for (const k of litCells(level, alt)) {
        if (lit.has(k)) continue;
        score.set(k, (score.get(k) ?? 0) + 1);
      }
    }
  });
  const occupied = new Set(level.cells.map((c) => key(c.x, c.y)));
  const spots = [...score.keys()].filter((k) => !occupied.has(k));
  let placed = 0;
  for (const k of shuffle(r, spots).sort((a, b) => score.get(b)! - score.get(a)!)) {
    if (placed >= n) break;
    const [x, y] = k.split(',').map(Number) as [number, number];
    const kind = pick(r, kinds ?? ['mirror']);
    const cell: Cell = kind === 'dichroic' ? { x, y, t: 'dichroic', color: pick(r, [1, 2, 4] as const) } : { x, y, t: kind };
    const add: Cell[] = [cell];
    if (symmetric) {
      const mx = W - 1 - x;
      if (mx === x && kind !== 'prism') continue;
      if (mx !== x) {
        if (occupied.has(key(mx, y)) || lit.has(key(mx, y))) continue;
        add.push(cell.t === 'dichroic' ? { ...cell, x: mx, color: swapRB(cell.color) as 1 | 2 | 4 } : { ...cell, x: mx });
      }
    }
    // A peça entra na lista de células na ordem certa para o vetor de estados.
    const states = add.map(() => Math.floor(r() * 2));
    const newCells = [...level.cells, ...add];
    const newLevel = { ...level, cells: newCells };
    const newSol = newCells.filter(isPiece).map((c) => {
      const i = level.cells.filter(isPiece).indexOf(c);
      return i >= 0 ? sol[i]! : states[add.indexOf(c)] ?? 0;
    });
    if (searchSpace(newLevel) > MAX_SPACE / 2) break;
    if (!trace(newLevel, newSol).solved) continue;
    level.cells = newCells;
    sol = newSol;
    for (const c of add) occupied.add(key(c.x, c.y));
    placed += add.length;
  }
  return { level, sol };
}

// Paredes onde a luz de outra solução passa e a desta não: até sobrar uma solução.
export function makeUnique(built: Built, seed: number, symmetric = false): Built | null {
  const r = rng(seed);
  const level = { ...built.level, cells: [...built.level.cells] };
  const sol = built.sol;
  const mine = essentialKey(level, sol);
  for (let round = 0; round < 6; round++) {
    if (searchSpace(level) > MAX_SPACE) return null;
    const alts = otherSolutions(level, mine, 3);
    if (alts.length === 0) return { level, sol };
    const lit = litCells(level, sol);
    const occupied = new Set(level.cells.map((c) => key(c.x, c.y)));
    const spots = [...litCells(level, alts[0]!)].filter((k) => !lit.has(k) && !occupied.has(k));
    if (spots.length === 0) return null;
    const [x, y] = pick(r, spots).split(',').map(Number) as [number, number];
    level.cells.push({ x, y, t: 'wall' });
    if (symmetric && W - 1 - x !== x && !occupied.has(key(W - 1 - x, y)) && !lit.has(key(W - 1 - x, y))) {
      level.cells.push({ x: W - 1 - x, y, t: 'wall' });
    }
    if (!trace(level, sol).solved) return null;
  }
  return null;
}

function otherSolutions(level: Level, mine: string, limit: number): Rots[] {
  const ps = pieces(level);
  const radix = ps.map(pieceStates);
  const space = radix.reduce((a, b) => a * b, 1);
  const rots = ps.map(() => 0);
  const out: Rots[] = [];
  const keys = new Set<string>([mine]);
  for (let n = 0; n < space; n++) {
    if (trace(level, rots).solved) {
      const k = essentialKey(level, rots);
      if (!keys.has(k)) {
        keys.add(k);
        out.push([...rots]);
        if (out.length >= limit) break;
      }
    }
    for (let i = 0; i < rots.length; i++) {
      rots[i]! += 1;
      if (rots[i]! < radix[i]!) break;
      rots[i] = 0;
    }
  }
  return out;
}

// Trilho: uma peça da solução ganha um trilho de 2–4 casas livres passando por ela; começa noutra casa.
export function addRail(built: Built, seed: number, kind: 'mirror' | 'prism'): Built | null {
  const r = rng(seed);
  const level = { ...built.level, cells: built.level.cells.map((c) => ({ ...c })) };
  const ps = level.cells.filter(isPiece);
  const cands = level.cells.filter((c) => c.t === kind && litCells(level, built.sol).has(key(c.x, c.y)));
  if (cands.length === 0) return null;
  const c = pick(r, cands) as Extract<Cell, { t: 'mirror' | 'prism' }>;
  const axis = r() < 0.5 ? 'x' : 'y';
  const [dx, dy] = axis === 'x' ? [1, 0] : [0, 1];
  const free = (x: number, y: number): boolean => inside(x, y) && !level.cells.some((q) => q !== c && q.x === x && q.y === y);
  let lo = 0;
  while (lo < 3 && free(c.x - (lo + 1) * dx, c.y - (lo + 1) * dy)) lo++;
  let hi = 0;
  while (hi < 3 && free(c.x + (hi + 1) * dx, c.y + (hi + 1) * dy)) hi++;
  const len = Math.min(2 + Math.floor(r() * 3), lo + hi + 1);
  if (len < 2) return null;
  const before = Math.max(len - 1 - hi, Math.min(lo, Math.floor(r() * len)));
  if (before > lo || len - 1 - before > hi) return null;
  const wasPiece = isPiece(c);
  const oldIdx = wasPiece ? ps.indexOf(c) : -1;
  const rot = wasPiece ? built.sol[oldIdx]! : 0;
  c.x -= before * dx;
  c.y -= before * dy;
  c.rail = { axis, len };
  const base = c.t === 'mirror' ? 2 : 1;
  // Prisma em trilho vira peça: entra no vetor de estados na posição dele em level.cells.
  const sol = level.cells.filter(isPiece).map((p) => {
    if (p === c) return rot + base * before;
    return built.sol[ps.indexOf(p)]!;
  });
  if (!trace(level, sol).solved) return null;
  return { level, sol };
}

// Estado inicial: a maioria das peças da solução fora do lugar, distratoras ao acaso, trilho fora da casa certa.
export function scramble(built: Built, seed: number, minMoves: number): Level | null {
  const r = rng(seed);
  const { level, sol } = built;
  const lit = litCells(level, sol);
  const placed = placeCells(level, sol).filter(isPiece);
  const ps = pieces(level);
  const ess = ps.map((_, i) => lit.has(key(placed[i]!.x, placed[i]!.y)));
  for (let tries = 0; tries < 40; tries++) {
    const start = ps.map((c, i) => {
      const n = pieceStates(c);
      if (!ess[i] || r() < 0.8) {
        let v = Math.floor(r() * n);
        if (ess[i] && v === sol[i]) v = (v + 1 + Math.floor(r() * (n - 1))) % n;
        return v;
      }
      return sol[i]!;
    });
    const moved = start.filter((v, i) => ess[i] && v !== sol[i]).length;
    if (moved < Math.min(minMoves, ess.filter(Boolean).length)) continue;
    const lv = { ...level, start };
    if (trace(lv, start).solved) continue;
    return lv;
  }
  return null;
}

export function unique(level: Level): boolean {
  return countEssential(level, 2) === 1;
}

export { OPP };
