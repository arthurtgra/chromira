// Fase do dia: semente determinística a partir da data local (YYYY-MM-DD), igual para todos os jogadores.
import { generate, type GenOptions } from './core/generate.ts';
import { difficultyScore, minMoves, solve } from './core/solver.ts';
import type { Color, Level } from './core/types.ts';

const PROFILES: GenOptions[] = [
  { mirrors: 5, beams: 2, filters: 1, prism: true, minMoves: 5, pattern: 'prismCycle', candidates: 2 },
  { mirrors: 5, beams: 2, filters: 1, minMoves: 5, pattern: 'prismRecombine', candidates: 2 },
  { mirrors: 5, beams: 2, splitters: 1, filters: 1, minMoves: 5, pattern: 'symmetric', candidates: 2 },
  { mirrors: 5, beams: 2, slider: 'mirror', dichroics: 1, minMoves: 5, pattern: 'organic', candidates: 2 },
  { mirrors: 6, beams: 2, dichroics: 1, prism: true, minMoves: 5, pattern: 'bus', candidates: 2 },
  { mirrors: 5, beams: 2, merge: 1, mergeMirrors: 2, filters: 1, minMoves: 5, pattern: 'symmetric', candidates: 2 },
  { mirrors: 5, beams: 2, prism: true, splitters: 1, minMoves: 5, pattern: 'prismRecombine', candidates: 2 },
];

const THRESHOLDS = [10, 17, 23, 30];

export function todayKey(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function dailySeed(dateKey: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < dateKey.length; i++) {
    h ^= dateKey.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h || 1;
}

export function dailyLevel(dateKey: string = todayKey()): { level: Level; par: number } {
  const seed = dailySeed(dateKey);
  const opts = PROFILES[seed % PROFILES.length]!;
  for (let n = 0; n < 20; n++) {
    try {
      const level = generate(seed + n * 1009, opts, 0);
      const score = difficultyScore(level);
      level.difficulty = 1 + THRESHOLDS.filter((t) => score >= t).length;
      const sol = solve(level);
      const par = sol ? minMoves(level, sol) : 0;
      return { level, par };
    } catch {
      // tenta a próxima semente derivada deterministicamente
    }
  }
  const fallback = generate(seed, { mirrors: 5, beams: 2, filters: 1, minMoves: 4, candidates: 4 }, 0);
  fallback.difficulty = 3;
  const sol = solve(fallback);
  return { level: fallback, par: sol ? minMoves(fallback, sol) : 0 };
}

const COLOR_EMOJI: Record<Color, string> = {
  1: '🟥',
  2: '🟩',
  3: '🟨',
  4: '🟦',
  5: '🟪',
  6: '🩵',
  7: '⬜',
};

export function dailyShareText(dateKey: string, moves: number, par: number, level: Level): string {
  const dots = level.cells
    .filter((c) => c.t === 'target')
    .map((c) => COLOR_EMOJI[c.color])
    .join('');
  const badge = par > 0 && moves <= par ? ' ✨' : '';
  const parInfo = par > 0 ? ` (par ${par})` : '';
  return `Chromira Daily ${dateKey}${badge}\n${dots}\nSolved in ${moves} move${moves === 1 ? '' : 's'}${parInfo}`;
}
