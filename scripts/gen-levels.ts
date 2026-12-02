// Gera src/levels/levels.json: 19 fases autorais (handmade.json) + 81 fases geradas (20–100)
// com introdução gradual de recursos, simetria/aproveitamento de espaço 7x9 e dificuldade crescente até 100.
import { readFileSync, writeFileSync } from 'node:fs';
import { generate, type GenOptions } from '../src/core/generate.ts';
import { difficultyMetrics, difficultyScore, qualityMetrics } from '../src/core/solver.ts';
import type { Level } from '../src/core/types.ts';

interface Chapter {
  name: string;
  count: number;
  seed: number;
  options: (i: number, k: number) => GenOptions; // i = índice na faixa, k = 0..1
}

const lerp = (a: number, b: number, k: number): number => Math.round(a + (b - a) * k);

// Progressão gradual de recursos (fases 20–100 = 81 fases):
// Cap 1 (20–28): Espelhos & mistura de cores (sem prisma/filtro/divisor/dicroico/trilho)
// Cap 2 (29–39): + Prismas (divisão de branco, recombinação R+G+B→branco e ciclos prisma→prisma!)
// Cap 3 (40–50): + Filtros (esculpindo cores para alvos combinados e recombinação em prismas)
// Cap 4 (51–61): + Divisores (splitters) em simetrias, cascatas e combinações com prismas/filtros
// Cap 5 (62–72): + Espelhos dicroicos (barramentos de cor, separação e recombinação em prismas)
// Cap 6 (73–84): + Trilhos móveis (espelhos e prismas deslizantes combinados com recursos anteriores)
// Cap 7 (85–100): Sinfonia Cromática — todos os recursos juntos até o pico de dificuldade na fase 100!
const CHAPTERS: Chapter[] = [
  // Cap 1 (9 fases: 20–28) — Espelhos + Misturas de cores na grade 7x9 inteira
  {
    name: 'Cap 1: Espelhos & Cores',
    count: 9,
    seed: 10000,
    options: (i, k) => {
      if (i % 2 === 0) {
        return {
          pattern: 'symmetric',
          mirrors: lerp(4, 6, k),
          beams: 2,
          merge: i % 4 === 0 ? 1 : 0,
          decoys: k > 0.6 ? 1 : 0,
          minMoves: lerp(4, 6, k),
          candidates: 24,
        };
      }
      return {
        pattern: 'organic',
        mirrors: lerp(5, 8, k),
        beams: k > 0.4 ? 3 : 2,
        merge: k > 0.25 ? 1 : 0,
        mergeMirrors: 2,
        decoys: k > 0.5 ? 1 : 0,
        minMoves: lerp(4, 6, k),
        candidates: 28,
      };
    },
  },
  // Cap 2 (11 fases: 29–39) — Prismas: abertura de branco, recombinação R+G+B → branco e Prisma → Prisma!
  {
    name: 'Cap 2: Prismas (Split & Branco)',
    count: 11,
    seed: 20000,
    options: (i, k) => {
      const mod = i % 4;
      if (mod === 0) {
        return {
          pattern: 'prismRecombine',
          mirrors: lerp(4, 6, k),
          decoys: k > 0.5 ? 1 : 0,
          minMoves: lerp(4, 6, k),
          candidates: 24,
        };
      }
      if (mod === 1) {
        return {
          pattern: 'prismCycle',
          mirrors: lerp(4, 7, k),
          decoys: k > 0.5 ? 1 : 0,
          minMoves: lerp(4, 7, k),
          candidates: 24,
        };
      }
      if (mod === 2) {
        return {
          pattern: 'symmetric',
          mirrors: lerp(5, 7, k),
          prism: true,
          beams: k > 0.5 ? 2 : 1,
          merge: k > 0.4 ? 1 : 0,
          decoys: k > 0.5 ? 1 : 0,
          minMoves: lerp(4, 6, k),
          candidates: 24,
        };
      }
      return {
        pattern: 'organic',
        mirrors: lerp(6, 8, k),
        prism: true,
        beams: k > 0.45 ? 2 : 1,
        merge: k > 0.5 ? 1 : 0,
        decoys: 1,
        minMoves: lerp(5, 7, k),
        candidates: 28,
      };
    },
  },
  // Cap 3 (11 fases: 40–50) — + Filtros (com espelhos, misturas e recombinação em prismas)
  {
    name: 'Cap 3: Filtros & Prismas',
    count: 11,
    seed: 30000,
    options: (i, k) => {
      const mod = i % 4;
      if (mod === 0) {
        return {
          pattern: 'prismRecombine',
          mirrors: lerp(5, 7, k),
          filters: k > 0.4 ? 2 : 1,
          decoys: k > 0.5 ? 1 : 0,
          minMoves: lerp(5, 7, k),
          candidates: 24,
        };
      }
      if (mod === 1) {
        return {
          pattern: 'symmetric',
          mirrors: lerp(5, 7, k),
          filters: 1,
          prism: i >= 4,
          merge: 1,
          decoys: 1,
          minMoves: lerp(5, 7, k),
          candidates: 24,
        };
      }
      if (mod === 2) {
        return {
          pattern: 'prismCycle',
          mirrors: lerp(5, 7, k),
          filters: 1,
          decoys: 1,
          minMoves: lerp(5, 7, k),
          candidates: 24,
        };
      }
      const hasMerge = k > 0.5;
      return {
        pattern: 'organic',
        mirrors: hasMerge ? lerp(5, 6, k) : lerp(6, 8, k),
        beams: hasMerge ? 2 : k > 0.45 ? 3 : 2,
        filters: 1,
        prism: k > 0.3,
        merge: hasMerge ? 1 : 0,
        mergeMirrors: 2,
        decoys: hasMerge ? 1 : k > 0.5 ? 2 : 1,
        minMoves: lerp(5, 7, k),
        candidates: 24,
      };
    },
  },
  // Cap 4 (11 fases: 51–61) — + Divisores (Splitters)
  {
    name: 'Cap 4: Divisores de Feixe',
    count: 11,
    seed: 40000,
    options: (i, k) => {
      const mod = i % 4;
      if (mod === 0) {
        return {
          pattern: 'prismRecombine',
          mirrors: lerp(5, 7, k),
          splitters: 1,
          filters: k > 0.5 ? 1 : 0,
          decoys: 1,
          minMoves: lerp(5, 7, k),
          candidates: 24,
        };
      }
      if (mod === 1) {
        return {
          pattern: 'symmetric',
          mirrors: lerp(5, 7, k),
          splitters: 1,
          filters: k > 0.4 ? 1 : 0,
          merge: 1,
          decoys: 1,
          minMoves: lerp(5, 7, k),
          candidates: 24,
        };
      }
      if (mod === 2 && i < 6) {
        return {
          pattern: 'bus',
          mirrors: 5,
          splitters: 3,
          filters: 3,
          minMoves: 6,
          candidates: 16,
        };
      }
      if (mod === 2) {
        return {
          pattern: 'prismCycle',
          mirrors: lerp(5, 7, k),
          splitters: 1,
          filters: 1,
          decoys: 1,
          minMoves: lerp(6, 8, k),
          candidates: 24,
        };
      }
      const twoSplit = k > 0.55;
      return {
        pattern: 'organic',
        mirrors: lerp(6, 8, k),
        beams: 3,
        splitters: twoSplit ? 2 : 1,
        filters: twoSplit ? 0 : 1,
        prism: k > 0.35,
        decoys: 1,
        minMoves: lerp(6, 8, k),
        candidates: 14,
      };
    },
  },
  // Cap 5 (11 fases: 62–72) — + Espelhos Dicroicos
  {
    name: 'Cap 5: Espelhos Dicroicos',
    count: 11,
    seed: 50000,
    options: (i, k) => {
      const mod = i % 4;
      if (mod === 0) {
        return {
          pattern: 'prismRecombine',
          mirrors: lerp(5, 7, k),
          dichroics: 1,
          filters: k > 0.4 ? 1 : 0,
          decoys: 1,
          minMoves: lerp(6, 8, k),
          candidates: 24,
        };
      }
      if (mod === 1) {
        return {
          pattern: 'bus',
          mirrors: 6,
          dichroics: 3,
          prism: i % 8 === 1,
          filters: i % 8 !== 1 ? 1 : 0,
          decoys: 1,
          minMoves: 6,
          candidates: 18,
        };
      }
      if (mod === 2) {
        return {
          pattern: 'prismCycle',
          mirrors: lerp(6, 8, k),
          dichroics: 1,
          filters: k > 0.5 ? 1 : 0,
          decoys: 1,
          minMoves: lerp(6, 8, k),
          candidates: 24,
        };
      }
      const hasMerge = k > 0.5;
      const twoDich = k > 0.55 && !hasMerge;
      return {
        pattern: 'organic',
        mirrors: hasMerge ? lerp(5, 6, k) : lerp(6, 8, k),
        beams: 3,
        dichroics: twoDich ? 2 : 1,
        filters: twoDich ? 0 : 1,
        prism: k > 0.4,
        merge: hasMerge ? 1 : 0,
        mergeMirrors: 2,
        decoys: 1,
        minMoves: lerp(6, 8, k),
        candidates: 14,
      };
    },
  },
  // Cap 6 (12 fases: 73–84) — + Trilhos Móveis (espelhos & prismas deslizantes!)
  {
    name: 'Cap 6: Trilhos Móveis',
    count: 12,
    seed: 60000,
    options: (i, k) => {
      const slider = i % 3 === 0 ? ('prism' as const) : ('mirror' as const);
      const mod = i % 4;
      if (mod === 0) {
        return {
          pattern: 'prismRecombine',
          mirrors: lerp(5, 7, k),
          slider,
          filters: k > 0.4 ? 1 : 0,
          dichroics: i % 8 === 0 ? 1 : 0,
          splitters: i % 8 !== 0 ? 1 : 0,
          decoys: 1,
          minMoves: lerp(6, 8, k),
          candidates: 22,
        };
      }
      if (mod === 1) {
        return {
          pattern: 'prismCycle',
          mirrors: lerp(5, 7, k),
          slider,
          filters: 1,
          decoys: 1,
          minMoves: lerp(6, 8, k),
          candidates: 22,
        };
      }
      if (mod === 2) {
        return {
          pattern: 'symmetric',
          mirrors: lerp(6, 8, k),
          prism: slider === 'prism' || k > 0.5,
          slider,
          dichroics: i % 6 === 2 ? 1 : 0,
          splitters: i % 6 !== 2 ? 1 : 0,
          merge: 1,
          decoys: 1,
          minMoves: lerp(6, 8, k),
          candidates: 22,
        };
      }
      return {
        pattern: 'organic',
        mirrors: lerp(6, 7, k),
        beams: 3,
        prism: slider === 'prism' || k > 0.4,
        slider,
        filters: 1,
        dichroics: i % 2 === 0 ? 1 : 0,
        splitters: i % 2 === 1 ? 1 : 0,
        decoys: 1,
        minMoves: lerp(6, 8, k),
        candidates: 22,
      };
    },
  },
  // Cap 7 (16 fases: 85–100) — Sinfonia Cromática (todos os recursos juntos, pico na fase 100!)
  {
    name: 'Cap 7: Sinfonia Cromática',
    count: 16,
    seed: 70000,
    options: (i, k) => {
      const slider = i % 3 === 0 ? ('prism' as const) : ('mirror' as const);
      const mod = i % 4;
      if (mod === 0) {
        return {
          pattern: 'prismCycle',
          mirrors: 5,
          filters: k > 0.35 ? 2 : 1,
          dichroics: i % 8 === 0 ? 1 : 0,
          splitters: i % 8 !== 0 ? 1 : 0,
          slider,
          decoys: 1,
          minMoves: lerp(6, 9, k),
          candidates: 20,
        };
      }
      if (mod === 1) {
        return {
          pattern: 'prismRecombine',
          mirrors: lerp(5, 6, k),
          filters: 2,
          dichroics: i % 8 === 1 ? 1 : 0,
          splitters: i % 8 !== 1 ? 1 : 0,
          slider,
          decoys: 1,
          minMoves: lerp(6, 9, k),
          candidates: 20,
        };
      }
      if (mod === 2) {
        return {
          pattern: 'organic',
          mirrors: lerp(6, 8, k),
          beams: 3,
          prisms: 2,
          dichroics: i % 2 === 0 ? 1 : 0,
          splitters: i % 2 === 1 ? 1 : 0,
          slider: 'mirror',
          decoys: 1,
          minMoves: lerp(7, 9, k),
          candidates: 20,
        };
      }
      return {
        pattern: 'organic',
        mirrors: lerp(5, 6, k),
        beams: 3,
        prism: true,
        filters: 1,
        merge: 1,
        mergeMirrors: 1,
        dichroics: i % 2 === 0 ? 1 : 0,
        splitters: i % 2 === 1 ? 1 : 0,
        slider,
        decoys: 1,
        minMoves: lerp(7, 9, k),
        candidates: 12,
      };
    },
  },
];

function generateRetry(seed: number, opts: GenOptions): Level {
  for (let n = 0; n < 40; n++) {
    try {
      return generate(seed + n * 1009, opts);
    } catch {
      // tenta a próxima seed determinística
    }
  }
  // Fallback com 1 candidato menos restritivo (ainda mantendo o mesmo padrão/recursos)
  const relaxed: GenOptions = { ...opts, decoys: Math.max(0, (opts.decoys ?? 0) - 1), minMoves: Math.max(4, (opts.minMoves ?? 5) - 1), candidates: 8 };
  for (let n = 0; n < 30; n++) {
    try {
      return generate(seed + 50000 + n * 1009, relaxed);
    } catch {
      // próximo
    }
  }
  throw new Error(`gen-levels: sem fase válida (seed ${seed}, ${JSON.stringify(opts)})`);
}

const dir = new URL('../src/levels/', import.meta.url);
const handmade = JSON.parse(readFileSync(new URL('handmade.json', dir), 'utf8')) as Level[];
const levels: Level[] = [...handmade];

for (const ch of CHAPTERS) {
  const batch: { level: Level; diff: number; qual: number; sym: number; cov: number; comb: number }[] = [];
  for (let i = 0; i < ch.count; i++) {
    const k = ch.count === 1 ? 0 : i / (ch.count - 1);
    const level = generateRetry(ch.seed + i * 37, ch.options(i, k));
    const dm = difficultyMetrics(level);
    const qm = qualityMetrics(level);
    batch.push({ level, diff: dm.score, qual: qm.score, sym: qm.symmetry, cov: qm.coverage, comb: dm.prismCombines });
  }
  // Dentro de cada capítulo, ordena por dificuldade crescente!
  batch.sort((a, b) => a.diff - b.diff);
  process.stdout.write(`\n=== ${ch.name} ===\n`);
  for (const x of batch) {
    levels.push(x.level);
    process.stdout.write(
      `fase ${String(levels.length).padStart(3)}: diff ${x.diff.toFixed(1).padStart(4)} | qual ${x.qual.toFixed(0).padStart(2)} (esp ${x.cov.toFixed(0).padStart(2)}/30 sim ${x.sym.toFixed(0).padStart(2)}/30)${x.comb ? ' [PRISMA→BRANCO]' : ''}\n`,
    );
  }
}

// Calibra os 5 marcadores de dificuldade (1..5) suavemente ao longo das 100 fases:
// usa a nota real de dificuldade para refletir a curva até a fase 100.
const scores = levels.map((lv) => difficultyScore(lv));
const sorted = [...scores].sort((a, b) => a - b);
const q = (p: number): number => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]!;
const THRESHOLDS = [q(0.14), q(0.32), q(0.56), q(0.8)];
const pips = (s: number): number => 1 + THRESHOLDS.filter((t) => s >= t).length;

for (const [i, level] of levels.entries()) {
  level.id = i + 1;
  level.difficulty = pips(scores[i]!);
}

writeFileSync(new URL('levels.json', dir), JSON.stringify(levels) + '\n');
process.stdout.write(`\nTotal: ${levels.length} fases | cortes 1..5: ${THRESHOLDS.map((t) => t.toFixed(1)).join(', ')}\n`);
process.stdout.write(`Marcadores: ${levels.map((l) => l.difficulty).join('')}\n`);
