// Jogador que segue a luz: é o modelo de dificuldade das fases.
//
// Ele resolve como uma pessoa atenta: olha a luz que já está acesa, decide a peça que a luz alcança, e
// enxerga na hora quando uma escolha não serve (cor errada num alvo, alvo que nenhuma luz consegue mais
// alcançar). Escolha sem alternativa (só um estado serve) ou que não muda nada (a luz sai da grade de
// qualquer jeito) não custa nada. Custa cada tentativa numa escolha de verdade, e o que pesa é quanto ele
// precisa avançar até descobrir que errou: pistas falsas, alvos de cor misturada que só acendem com duas
// luzes, prismas que só juntam com três cores, peças que duas luzes usam ao mesmo tempo.
//
// A mesma busca, sem parar na primeira solução, conta as soluções (diferentes de verdade).
import { DELTA, FILTER_COLORS, LEFT, OPP, RIGHT, COMBINER_DIRS, isPiece, key, linkOf, pieceStates, pieces, placeCells, railOf, reflect, shiftColor, startRots, trace } from './trace.ts';
import type { Cell, Dir, Level, Rots } from './types.ts';

interface Var {
  members: number[]; // peças (índices em pieces) que giram juntas
  radix: number;
}

interface Node {
  bad: boolean;
  solved: boolean;
  pend: { v: number; d: number }[]; // variáveis que a luz alcança e ainda não foram decididas
  sig: string; // o que a luz faz daqui para frente depende só disto
  future: Set<string>; // células que alguma luz ainda pode alcançar (peça fora delas não importa mais)
  look: number; // quanto a luz parece promissora: alvos acesos certos, cor certa chegando, peças alcançadas
}

const DIRS: readonly Dir[] = ['N', 'E', 'S', 'W'];

export class Follower {
  level: Level;
  vars: Var[];
  varOf: number[];
  start: Rots;
  states: number[];
  ps: Cell[];
  targets: Extract<Cell, { t: 'target' }>[];
  fixed: Map<string, Cell>;
  memo = new Map<string, Node>();
  lookahead = true; // vê alvo que nenhuma luz alcança mais

  constructor(level: Level) {
    this.level = level;
    this.ps = pieces(level);
    this.start = startRots(level);
    this.states = this.ps.map(pieceStates);
    this.vars = [];
    this.varOf = [];
    const groups = new Map<number, Var>();
    let auto: Var | null = null;
    this.ps.forEach((c, i) => {
      let v: Var | undefined;
      if (c.t === 'mirror' && c.auto) v = auto ?? undefined;
      else {
        const l = linkOf(c);
        if (l !== undefined) v = groups.get(l);
      }
      if (v) v.members.push(i);
      else {
        v = { members: [i], radix: pieceStates(c) };
        this.vars.push(v);
        if (c.t === 'mirror' && c.auto) auto = v;
        const l = linkOf(c);
        if (l !== undefined) groups.set(l, v);
      }
      this.varOf[i] = this.vars.indexOf(v);
    });
    this.targets = level.cells.filter((c): c is Extract<Cell, { t: 'target' }> => c.t === 'target');
    this.fixed = new Map(level.cells.filter((c) => !isPiece(c)).map((c) => [key(c.x, c.y), c]));
  }

  stateOf(val: (number | undefined)[], i: number): number | undefined {
    const vi = this.varOf[i]!;
    const v = this.vars[vi]!;
    const x = val[vi];
    if (x === undefined) return undefined;
    return v.members.length > 1 ? (this.start[i]! + x) % this.states[i]! : x;
  }

  // Luz com as peças decididas; peça sem decisão vira marcador que segura a luz (em todas as células do trilho).
  node(val: (number | undefined)[]): Node {
    const mk = val.map((x) => (x === undefined ? '_' : x)).join(',');
    const hit = this.memo.get(mk);
    if (hit) return hit;
    const cells: Cell[] = [];
    const rots: Rots = [];
    const marks = new Map<string, number>();
    const decided: Cell[] = [];
    let pi = 0;
    for (const c of this.level.cells) {
      if (!isPiece(c)) {
        cells.push(c);
        continue;
      }
      const i = pi++;
      const s = this.stateOf(val, i);
      if (s !== undefined) {
        cells.push(c);
        rots.push(s);
        decided.push(c);
      }
    }
    const lv0: Level = { ...this.level, cells, start: undefined };
    const placed = placeCells(lv0, rots);
    const busy = new Set(placed.map((c) => key(c.x, c.y)));
    const rot = new Map<string, number>();
    let ri = 0;
    for (const c of placed) if (isPiece(c)) rot.set(key(c.x, c.y), rots[ri++]! % (c.t === 'filter' ? 3 : c.t === 'combiner' ? 4 : 2));
    pi = 0;
    for (const c of this.level.cells) {
      if (!isPiece(c)) continue;
      const i = pi++;
      if (this.stateOf(val, i) !== undefined) continue;
      const rail = railOf(c);
      for (let p = 0; p < (rail?.len ?? 1); p++) {
        const x = c.x + (rail?.axis === 'x' ? p : 0);
        const y = c.y + (rail?.axis === 'y' ? p : 0);
        const k = key(x, y);
        if (busy.has(k) || marks.has(k)) continue;
        marks.set(k, this.varOf[i]!);
        cells.push({ x, y, t: 'target', color: 7 });
      }
    }
    const lv: Level = { ...this.level, cells, start: undefined };
    const r = trace(lv, rots);
    let bad = r.dark.length > 0;
    let solved = !bad;
    const got = new Map<string, number>();
    let look = 0;
    for (const t of this.targets) {
      const k = key(t.x, t.y);
      const g = r.received[k] ?? 0;
      got.set(k, g);
      if (g === t.color) look += 3;
      else if (g && !(g & ~t.color)) look += 1;
      if (g & ~t.color) bad = true;
      if (g !== t.color) solved = false;
    }
    const pend = new Map<number, number>();
    const entries: string[] = [];
    const starts: { x: number; y: number; dir: Dir; color: number }[] = [];
    const prismIn = new Map<string, number>();
    const at = new Map<string, Cell>(placed.map((c) => [key(c.x, c.y), c]));
    for (const s of r.segments) {
      const k = key(s.x2, s.y2);
      const len = Math.abs(s.x2 - s.x1) + Math.abs(s.y2 - s.y1);
      if (at.get(k)?.t === 'prism') prismIn.set(k, (prismIn.get(k) ?? 0) | s.color);
      const v = marks.get(k);
      if (v === undefined || len === 0) continue;
      const dir: Dir = s.x2 > s.x1 ? 'E' : s.x2 < s.x1 ? 'W' : s.y2 > s.y1 ? 'S' : 'N';
      pend.set(v, Math.min(pend.get(v) ?? Infinity, (s.d0 ?? 0) + len));
      entries.push(`${k}${dir}${s.color}`);
      starts.push({ x: s.x2, y: s.y2, dir, color: s.color });
    }
    const future = new Set<string>();
    const ok = this.reachable(at, rot, marks, starts, prismIn, got, future);
    if (this.lookahead && !bad && !solved) bad = !ok;
    entries.sort();
    const sig = `${entries.join(' ')}|${[...got.values()].join(',')}|${r.combined.length}`;
    const n: Node = { bad, solved: solved && pend.size === 0, pend: [...pend].map(([v, d]) => ({ v, d })).sort((p, q) => p.d - q.d), sig, future, look: look + pend.size };
    this.memo.set(mk, n);
    return n;
  }

  // Otimista: a luz que chega nas peças sem decisão pode sair para qualquer lado. Algum alvo fica sem a cor
  // que falta? Então essa escolha já está perdida (o jogador vê isso).
  reachable(
    at: Map<string, Cell>,
    rot: Map<string, number>,
    marks: Map<string, number>,
    starts: { x: number; y: number; dir: Dir; color: number }[],
    prismIn: Map<string, number>,
    got: Map<string, number>,
    cells: Set<string>,
  ): boolean {
    const missing = this.targets.filter((t) => (t.color & ~(got.get(key(t.x, t.y)) ?? 0)) !== 0);
    const reach = new Map<string, number>();
    const seen = new Map<string, number>();
    const queue: { x: number; y: number; dir: Dir; color: number }[] = [];
    const emit = (x: number, y: number, dir: Dir, color: number): void => {
      const sk = `${x},${y},${dir}`;
      const old = seen.get(sk) ?? 0;
      if ((old | color) === old) return;
      seen.set(sk, old | color);
      queue.push({ x, y, dir, color });
    };
    const fan = (x: number, y: number, dir: Dir, color: number): void => {
      emit(x, y, dir, color);
      emit(x, y, LEFT[dir], color);
      emit(x, y, RIGHT[dir], color);
    };
    for (const s of starts) fan(s.x, s.y, s.dir, s.color);
    const prism = new Map(prismIn);
    const wells = new Set(this.level.cells.filter((c) => c.t === 'well').map((c) => key(c.x, c.y)));
    const nearWell = (x: number, y: number): boolean => DIRS.some((d) => wells.has(key(x + DELTA[d][0], y + DELTA[d][1])));
    const fibers = this.level.cells.filter((c): c is Extract<Cell, { t: 'fiber' }> => c.t === 'fiber');
    const portals = this.level.cells.filter((c): c is Extract<Cell, { t: 'portal' }> => c.t === 'portal');
    let guard = 0;
    while (queue.length > 0 && guard++ < 20000) {
      const b = queue.shift()!;
      let { x, y, dir } = b;
      let color = b.color;
      for (let step = 0; step < 64; step++) {
        x += DELTA[dir][0];
        y += DELTA[dir][1];
        if (x < 0 || y < 0 || x >= this.level.w || y >= this.level.h) break;
        const k = key(x, y);
        cells.add(k);
        if (marks.has(k)) {
          fan(x, y, dir, color);
          break;
        }
        const c = at.get(k);
        if (!c) {
          if (nearWell(x, y)) {
            fan(x, y, dir, color);
            break;
          }
          continue;
        }
        let stop = true;
        switch (c.t) {
          case 'target':
          case 'sensor':
            reach.set(k, (reach.get(k) ?? 0) | color);
            break;
          case 'mirror':
            emit(x, y, reflect(dir, (rot.get(k) ?? 0) % 2), color);
            break;
          case 'splitter':
            emit(x, y, dir, color);
            emit(x, y, reflect(dir, rot.get(k) ?? 0), color);
            break;
          case 'dichroic': {
            const refl = color & c.color;
            if (color & ~c.color) emit(x, y, dir, color & ~c.color);
            if (refl) emit(x, y, reflect(dir, (rot.get(k) ?? 0) % 2), refl);
            break;
          }
          case 'filter': {
            const p = color & FILTER_COLORS[rot.get(k) ?? 0]!;
            if (p) emit(x, y, dir, p);
            break;
          }
          case 'bender':
            emit(x, y, (rot.get(k) ?? 0) === 0 ? LEFT[dir] : RIGHT[dir], color);
            break;
          case 'combiner': {
            const out = COMBINER_DIRS[rot.get(k) ?? 0]!;
            if (out !== OPP[dir]) emit(x, y, out, 7);
            break;
          }
          case 'prism': {
            const u = (prism.get(k) ?? 0) | color;
            prism.set(k, u);
            if (color === 7) {
              emit(x, y, LEFT[dir], 1);
              emit(x, y, dir, 2);
              emit(x, y, RIGHT[dir], 4);
            } else emit(x, y, dir, color);
            if (u === 7) for (const d of DIRS) emit(x, y, d, 7);
            break;
          }
          case 'shifter':
            color = shiftColor(color as 1) as number;
            stop = false;
            break;
          case 'diode':
            stop = dir !== c.dir;
            break;
          case 'well':
          case 'gate':
          case 'dark':
            stop = false;
            break;
          case 'portal': {
            const q = portals.find((p) => p.pair === c.pair && p !== c);
            if (q) emit(q.x, q.y, dir, color);
            break;
          }
          case 'fiber': {
            const q = fibers.find((p) => p.pair === c.pair && p !== c);
            if (q && dir === OPP[c.dir]) emit(q.x, q.y, q.dir, color);
            break;
          }
          default:
            break;
        }
        if (stop) break;
      }
    }
    return missing.every((t) => {
      const k = key(t.x, t.y);
      const need = t.color & ~(got.get(k) ?? 0);
      return (need & ~(reach.get(k) ?? 0)) === 0;
    });
  }

  cellsOf(v: number): string[] {
    const out: string[] = [];
    for (const i of this.vars[v]!.members) {
      const c = this.ps[i]!;
      const rail = railOf(c);
      for (let p = 0; p < (rail?.len ?? 1); p++) out.push(key(c.x + (rail?.axis === 'x' ? p : 0), c.y + (rail?.axis === 'y' ? p : 0)));
    }
    return out;
  }

  options(val: (number | undefined)[], v: number): { x: number; n: Node }[] {
    const out: { x: number; n: Node }[] = [];
    const sigs = new Set<string>();
    for (let x = 0; x < this.vars[v]!.radix; x++) {
      val[v] = x;
      const n = this.node(val);
      val[v] = undefined;
      // Escolhas que dão a mesma luz são a mesma escolha, a não ser que outra luz ainda possa bater na peça.
      const again = this.cellsOf(v).some((k) => n.future.has(k));
      const sk = again ? `${n.sig}#${x}` : n.sig;
      if (n.bad || sigs.has(sk)) continue;
      sigs.add(sk);
      out.push({ x, n });
    }
    return out;
  }

}

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Busca: propaga escolhas forçadas de graça, depois testa as opções da peça que a luz alcança primeiro.
// mode 'solve': para na primeira solução e devolve quantas tentativas fez. mode 'count': conta soluções.
function search(f: Follower, mode: 'solve' | 'count', rnd: () => number, cap: number, limit = Infinity): { tries: number; solutions: number; done: boolean; sol: Rots | null } {
  const val: (number | undefined)[] = f.vars.map(() => undefined);
  let tries = 0;
  let solutions = 0;
  let sol: Rots | null = null;
  const rec = (): boolean => {
    if (tries >= cap) return true;
    const forced: number[] = [];
    let n = f.node(val);
    let branch: { v: number; opts: { x: number; n: Node }[] } | null = null;
    for (;;) {
      if (n.bad) break;
      if (n.solved) break;
      if (n.pend.length === 0) break;
      let next: { v: number; opts: { x: number; n: Node }[] } | null = null;
      for (const p of n.pend) {
        const opts = f.options(val, p.v);
        if (opts.length <= 1) {
          next = { v: p.v, opts };
          break;
        }
        next ??= { v: p.v, opts };
      }
      if (next!.opts.length === 0) {
        n = { ...n, bad: true };
        break;
      }
      if (next!.opts.length === 1) {
        val[next!.v] = next!.opts[0]!.x;
        forced.push(next!.v);
        n = next!.opts[0]!.n;
        continue;
      }
      branch = next;
      break;
    }
    let stop = false;
    if (!n.bad) {
      if (n.solved) {
        solutions++;
        sol ??= f.ps.map((_, i) => f.stateOf(val, i) ?? f.start[i]!);
        stop = mode === 'solve' || solutions >= limit;
      } else if (branch) {
        // O jogador tenta primeiro o que parece levar a algum lugar.
        const opts = branch.opts.map((o) => ({ o, k: o.n.look + rnd() * 0.5 })).sort((p, q) => q.k - p.k).map((p) => p.o);
        for (const o of opts) {
          tries++;
          val[branch.v] = o.x;
          if (rec()) {
            stop = true;
            break;
          }
        }
        if (!stop) val[branch.v] = undefined;
      }
    }
    if (!stop) for (const v of forced) val[v] = undefined;
    return stop;
  };
  rec();
  return { tries, solutions, done: tries < cap, sol };
}

export const FOLLOW_CAP = 50000;

// Tentativas médias até achar a solução (várias ordens de tentativa).
// O jogador medido não faz a conta de alcance (lookahead): ele descobre o erro quando a luz acaba sem resolver.
export function followTries(level: Level, runs = 12, cap = FOLLOW_CAP, lookahead = false): number {
  const f = new Follower(level);
  f.lookahead = lookahead;
  let total = 0;
  for (let s = 1; s <= runs; s++) total += search(f, 'solve', rng(s), cap).tries;
  return total / runs;
}

// Nota de busca: log2(1 + tentativas). Fase linear ≈ 0; cada escolha cega dobra.
export function searchScore(level: Level, runs = 12, cap = FOLLOW_CAP): number {
  return Math.log2(1 + followTries(level, runs, cap));
}

// Soluções diferentes de verdade (escolhas que mudam o que a luz faz). null se a busca estourar.
export function countFollow(level: Level, limit = Infinity): number | null {
  return followSolve(level, limit).count;
}

// Soluções (até limit) e a primeira delas; count null se a busca estourar.
export function followSolve(level: Level, limit = 2): { count: number | null; sol: Rots | null } {
  const r = search(new Follower(level), 'count', () => 0.5, FOLLOW_CAP * 4, limit);
  return { count: r.done || r.solutions >= limit ? r.solutions : null, sol: r.sol };
}
