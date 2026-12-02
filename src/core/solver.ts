import { isPiece, key, pieceStates, pieces, placeCells, railOf, startRots, trace } from './trace.ts';
import type { Level, Rots } from './types.ts';

export const MAX_SPACE = 1 << 16;

export function searchSpace(level: Level): number {
  return pieces(level).reduce((a, c) => a * pieceStates(c), 1);
}

// Percorre todos os estados alcançáveis; fn devolve true para parar.
function forEachState(level: Level, fn: (rots: Rots) => boolean): void {
  const states = pieces(level).map(pieceStates);
  const space = states.reduce((a, n) => a * n, 1);
  if (space > MAX_SPACE) throw new Error(`solver: ${space} combinações é demais para força bruta`);
  const rots: Rots = states.map(() => 0);
  for (let n = 0; n < space; n++) {
    if (fn(rots)) return;
    for (let i = 0; i < rots.length; i++) {
      rots[i]! += 1;
      if (rots[i]! < states[i]!) break;
      rots[i] = 0;
    }
  }
}

export function countSolutions(level: Level, limit: number = Infinity): { count: number; first: Rots | null } {
  let count = 0;
  let first: Rots | null = null;
  forEachState(level, (rots) => {
    if (trace(level, rots).solved) {
      count++;
      first ??= [...rots];
    }
    return count >= limit;
  });
  return { count, first };
}

// Células por onde a luz passa (pontas incluídas). Peça fora delas não muda nada na solução.
export function litCells(level: Level, rots: Rots): Set<string> {
  const lit = new Set<string>();
  for (const s of trace(level, rots).segments) {
    const len = Math.abs(s.x2 - s.x1) + Math.abs(s.y2 - s.y1);
    const ux = len ? (s.x2 - s.x1) / len : 0;
    const uy = len ? (s.y2 - s.y1) / len : 0;
    for (let t = 0; t <= len + 1e-9; t++) {
      const x = s.x1 + ux * t;
      const y = s.y1 + uy * t;
      if (Number.isInteger(x) && Number.isInteger(y)) lit.add(key(x, y));
    }
  }
  return lit;
}

// Solução sem as peças apagadas (distratoras): o estado delas não conta.
export function essentialKey(level: Level, rots: Rots): string {
  const lit = litCells(level, rots);
  const placed = placeCells(level, rots).filter(isPiece);
  return rots.map((v, i) => (lit.has(key(placed[i]!.x, placed[i]!.y)) ? v : '*')).join(',');
}

// Soluções diferentes de verdade: duas que só mudam peças distratoras (fora da luz) contam como uma.
export function countEssential(level: Level, limit: number = Infinity): number {
  const keys = new Set<string>();
  forEachState(level, (rots) => {
    if (trace(level, rots).solved) keys.add(essentialKey(level, rots));
    return keys.size >= limit;
  });
  return keys.size;
}

export function solve(level: Level): Rots | null {
  return countSolutions(level, 1).first;
}

// Menor número de toques necessários a partir de `from` (default: início da fase) até a solução `sol`.
export function minMoves(level: Level, sol: Rots, from: Rots = startRots(level)): number {
  const need = essentialKey(level, sol).split(',');
  return pieces(level).filter((_, i) => need[i] !== '*' && from[i] !== sol[i]).length;
}

// Dica progressiva: encontra a solução mais próxima do estado atual e devolve o índice de UMA peça
// essencial que o jogador ainda precisa mover/girar (nunca distratora).
export function hintPiece(level: Level, current: Rots): number | null {
  if (searchSpace(level) > MAX_SPACE) return null;
  const pcs = pieces(level);
  let bestSol: Rots | null = null;
  let bestDist = Infinity;
  let checked = 0;
  forEachState(level, (rots) => {
    if (!trace(level, rots).solved) return false;
    checked++;
    const dist = pcs.reduce((n, _, i) => n + (rots[i] !== current[i] ? 1 : 0), 0);
    if (dist < bestDist) {
      bestDist = dist;
      bestSol = [...rots];
    }
    return bestDist <= 1 || checked >= 16;
  });
  if (!bestSol) return null;
  const need = essentialKey(level, bestSol).split(',');
  for (let i = 0; i < pcs.length; i++) {
    if (need[i] !== '*' && current[i] !== bestSol[i]) return i;
  }
  return null;
}

export interface DifficultyMetrics {
  moves: number;
  entropy: number;
  sharedPieces: number;
  prismSplits: number;
  prismCombines: number;
  mergedTargets: number;
  rails: number;
  decoys: number;
  maxDepth: number;
  score: number;
}

// Métrica de dificuldade: combina passos mínimos, espaço de busca, acoplamento entre feixes,
// síntese de cores, recombinação em prismas, peças especiais e profundidade do caminho óptico.
export function difficultyMetrics(level: Level, knownSol?: Rots): DifficultyMetrics {
  const sol = knownSol ?? solve(level);
  if (!sol) {
    return {
      moves: 0,
      entropy: 0,
      sharedPieces: 0,
      prismSplits: 0,
      prismCombines: 0,
      mergedTargets: 0,
      rails: 0,
      decoys: 0,
      maxDepth: 0,
      score: Infinity,
    };
  }
  const start = level.start ?? sol.map(() => 0);
  const need = essentialKey(level, sol).split(',');
  const moves = pieces(level).filter((_, i) => need[i] !== '*' && start[i] !== sol[i]).length;
  const decoys = need.filter((v) => v === '*').length;
  const entropy = Math.log2(Math.max(1, searchSpace(level)));
  const res = trace(level, sol);
  const placed = placeCells(level, sol);

  // Peças compartilhadas: recebem mais de um segmento/cor diferente na solução.
  const hitsByCell = new Map<string, number>();
  let maxDepth = 0;
  for (const s of res.segments) {
    const end = key(s.x2, s.y2);
    hitsByCell.set(end, (hitsByCell.get(end) ?? 0) + 1);
    const len = Math.abs(s.x2 - s.x1) + Math.abs(s.y2 - s.y1);
    maxDepth = Math.max(maxDepth, (s.d0 ?? 0) + len);
  }
  let sharedPieces = 0;
  for (const c of placed) {
    if (isPiece(c) && (hitsByCell.get(key(c.x, c.y)) ?? 0) >= 2) sharedPieces++;
  }

  const prismCombines = res.combined.length;
  const prismSplits = placed.filter((c) => {
    if (c.t !== 'prism') return false;
    const k = key(c.x, c.y);
    if (res.combined.includes(k)) return false;
    const out = res.segments.filter((s) => s.x1 === c.x && s.y1 === c.y);
    return out.length >= 3;
  }).length;

  let mergedTargets = 0;
  for (const c of placed) {
    if (c.t !== 'target') continue;
    const incoming = res.segments.filter((s) => s.x2 === c.x && s.y2 === c.y);
    const distinctColors = new Set(incoming.map((s) => s.color)).size;
    if (distinctColors >= 2) mergedTargets++;
  }

  const count = (t: string): number => level.cells.filter((c) => c.t === t).length;
  const rails = level.cells.filter((c) => railOf(c) !== undefined).length;
  const score =
    moves * 1.55 +
    entropy * 0.6 +
    sharedPieces * 1.15 +
    mergedTargets * 1.2 +
    prismSplits * 1.1 +
    prismCombines * 2.2 +
    count('filter') * 1.0 +
    count('splitter') * 1.25 +
    count('dichroic') * 1.35 +
    rails * 1.6 +
    decoys * 0.4 +
    count('target') * 0.35 +
    Math.min(20, maxDepth) * 0.12;

  return {
    moves,
    entropy,
    sharedPieces,
    prismSplits,
    prismCombines,
    mergedTargets,
    rails,
    decoys,
    maxDepth,
    score,
  };
}

export function difficultyScore(level: Level, knownSol?: Rots): number {
  return difficultyMetrics(level, knownSol).score;
}

export interface QualityMetrics {
  coverage: number; // 0..30: aproveitamento da grade 7x9 e equilíbrio entre quadrantes
  symmetry: number; // 0..30: simetria vertical de peças e caminhos de luz
  flow: number; // 0..22: linhas longas limpas, cruzamentos e cobertura luminosa
  creativity: number; // 0..18: recombinação em prismas, variedade de cores e espaçamento
  score: number; // 0..100
}

// Métrica de estética e design: premia aproveitamento do espaço 7x9, simetria vertical,
// feixes limpos e bem distribuídos, cruzamentos elegantes e uso criativo de cores/prismas.
export function qualityMetrics(level: Level, knownSol?: Rots): QualityMetrics {
  const sol = knownSol ?? solve(level);
  if (!sol) return { coverage: 0, symmetry: 0, flow: 0, creativity: 0, score: 0 };
  const placed = placeCells(level, sol);
  const res = trace(level, sol);
  const lit = litCells(level, sol);

  // 1. Aproveitamento do espaço (bounding box + equilíbrio dos 4 quadrantes + centralização)
  let x0: number = level.w;
  let y0: number = level.h;
  let x1 = -1;
  let y1 = -1;
  let sumX = 0;
  let sumY = 0;
  const quads = [0, 0, 0, 0];
  const cellMap = new Map<string, string>();

  for (const c of placed) {
    x0 = Math.min(x0, c.x);
    y0 = Math.min(y0, c.y);
    x1 = Math.max(x1, c.x);
    y1 = Math.max(y1, c.y);
    sumX += c.x;
    sumY += c.y;
    const q = (c.x < level.w / 2 ? 0 : 1) + (c.y < level.h / 2 ? 0 : 2);
    quads[q]!++;
    cellMap.set(key(c.x, c.y), c.t);
  }
  const spanX = placed.length ? (x1 - x0 + 1) / level.w : 0;
  const spanY = placed.length ? (y1 - y0 + 1) / level.h : 0;
  const filledQuads = quads.filter((q) => q > 0).length / 4;
  const meanX = placed.length ? sumX / placed.length : (level.w - 1) / 2;
  const meanY = placed.length ? sumY / placed.length : (level.h - 1) / 2;
  const centerBonus = Math.max(0, 1 - (Math.abs(meanX - (level.w - 1) / 2) / 3 + Math.abs(meanY - (level.h - 1) / 2) / 4) / 2);
  const coverage = spanX * 10 + spanY * 10 + filledQuads * 6 + centerBonus * 4;

  // 2. Simetria vertical (eixo central x = 3): peças + feixes de luz
  let pieceSym = 0;
  for (const c of placed) {
    const mx = level.w - 1 - c.x;
    if (mx === c.x) {
      pieceSym += 1;
    } else {
      const m = cellMap.get(key(mx, c.y));
      if (m === c.t) pieceSym += 1;
      else if (m !== undefined) pieceSym += 0.55;
    }
  }
  const pieceSymRatio = placed.length ? pieceSym / placed.length : 0;
  let beamSym = 0;
  for (const k of lit) {
    const [x, y] = k.split(',').map(Number) as [number, number];
    if (lit.has(key(level.w - 1 - x, y))) beamSym++;
  }
  const beamSymRatio = lit.size ? beamSym / lit.size : 0;
  const symmetry = pieceSymRatio * 18 + beamSymRatio * 12;

  // 3. Fluidez das linhas: comprimento médio dos segmentos, área iluminada e cruzamentos limpos
  const segLens = res.segments.map((s) => Math.abs(s.x2 - s.x1) + Math.abs(s.y2 - s.y1));
  const avgLen = segLens.length ? segLens.reduce((a, b) => a + b, 0) / segLens.length : 0;
  const lenScore = Math.max(0, 1 - Math.abs(avgLen - 2.9) / 2.5) * 9;
  const litRatio = Math.min(1, lit.size / 36);
  const litScore = litRatio * 8;

  // Cruzamentos limpos (feixe horizontal e vertical cruzando numa célula vazia)
  const horiz = new Set<string>();
  const vert = new Set<string>();
  for (const s of res.segments) {
    const isH = s.y1 === s.y2;
    const len = Math.abs(s.x2 - s.x1) + Math.abs(s.y2 - s.y1);
    const ux = len ? Math.sign(s.x2 - s.x1) : 0;
    const uy = len ? Math.sign(s.y2 - s.y1) : 0;
    for (let t = 1; t < len; t++) {
      const x = s.x1 + ux * t;
      const y = s.y1 + uy * t;
      if (Number.isInteger(x) && Number.isInteger(y)) {
        const k = key(x, y);
        if (!cellMap.has(k)) (isH ? horiz : vert).add(k);
      }
    }
  }
  let crossings = 0;
  for (const k of horiz) if (vert.has(k)) crossings++;
  const flow = lenScore + litScore + Math.min(5, crossings * 1.5);

  // 4. Criatividade e espaçamento (recombinação em prismas, variedade de cores, sem amontoado 2x2)
  const distinctColors = new Set(res.segments.map((s) => s.color)).size;
  let clumps = 0;
  for (let y = 0; y < level.h - 1; y++) {
    for (let x = 0; x < level.w - 1; x++) {
      if (
        cellMap.has(key(x, y)) &&
        cellMap.has(key(x + 1, y)) &&
        cellMap.has(key(x, y + 1)) &&
        cellMap.has(key(x + 1, y + 1))
      ) {
        clumps++;
      }
    }
  }
  const creativity = Math.max(
    0,
    Math.min(18, distinctColors * 2.2 + res.combined.length * 7 - clumps * 3),
  );

  const score = coverage + symmetry + flow + creativity;
  return { coverage, symmetry, flow, creativity, score };
}

export function qualityScore(level: Level, knownSol?: Rots): number {
  return qualityMetrics(level, knownSol).score;
}
