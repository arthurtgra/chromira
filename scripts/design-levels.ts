// Monta as fases 20–100 em src/levels/levels.json. As fases 1–19 (feitas à mão) e as de 101 em diante
// (mecânicas novas) ficam como estão. Cada posição tem uma receita (peças e conceitos que a fase precisa
// usar) e uma meta de dificuldade na curva. O gerador cresce candidatas pela receita, endurece as melhores
// (scripts/harden.ts: mexe nelas até o jogador que segue a luz precisar de tantas tentativas quanto a meta)
// e fica com a que chega mais perto da meta usando bem a grade.
// Uso: node scripts/design-levels.ts 20-40 (gera essas posições numa parte; dá para rodar várias em paralelo)
//      node scripts/design-levels.ts merge (grava as partes em levels.json)
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { coverage, difficulty, features, pips, symmetry, type Features } from '../src/core/difficulty.ts';
import { addDecoys, addRail, build, counts, makeUnique, scramble, type Built, type Spec } from './levelgen.ts';
import { harden, type Hard, type Kind } from './harden.ts';
import type { Color, Level } from '../src/core/types.ts';
import { ascii } from './ascii.ts';

const R = 1 as Color;
const G = 2 as Color;
const B = 4 as Color;
const Wh = 7 as Color;
const Y = 3 as Color;
const M = 5 as Color;
const C = 6 as Color;

interface Slot {
  chapter: string;
  spec: Spec;
  target: number; // meta da nota de busca: log2 das tentativas do jogador que segue a luz
  kinds: Kind[]; // peças que o endurecedor pode pôr (só as que o jogador já conheceu)
  colors: Color[]; // cores de lançador que ele pode pôr
  maxPieces: number;
}
const lerp = (a: number, b: number, k: number): number => a + (b - a) * k;


// Uma receita por fase, em capítulos. Cada capítulo traz uma ideia e depois a mistura com as anteriores;
// a dificuldade-alvo sobe dentro do capítulo e de um capítulo para o outro (com um respiro no começo).
// Receitas coerentes: abrir no prisma pede luz branca (lançador branco ou três cores juntadas antes);
// filtro e espelho de cor pedem luz de mais de uma cor que não vá para um prisma; misturar pede duas luzes.
type Chapter = { name: string; h: [number, number]; recipes: Spec[] };

// Valores que crescem dentro do capítulo: espelhos, distratoras e toques mínimos.
const grow = (i: number, n: number, base: Partial<Spec> = {}): Partial<Spec> => {
  const k = n === 1 ? 0 : i / (n - 1);
  return {
    maxMirrors: Math.round(lerp(7, 11, k)),
    minMirrors: Math.round(lerp(4, 7, k)),
    decoys: [Math.round(lerp(2, 4, k)), Math.round(lerp(3, 6, k))],
    minMoves: Math.round(lerp(5, 9, k)),
    ...base,
  };
};
const chapter = (name: string, h: [number, number], recipes: Spec[]): Chapter => ({
  name,
  h,
  recipes: recipes.map((r, i) => ({ ...grow(i, recipes.length), ...r }) as Spec),
});

const CHAPTERS: Chapter[] = [
  chapter('mistura e cruzamentos', [5, 6.5], [
    // Playtest 2026-12-03: as espalhadas sem desenho foram mal; mais simetria e cruzamentos.
    { emitters: [R, G], need: { mixes: 1 }, symmetric: true },
    { emitters: [R, B], need: { mixes: 1 }, symmetric: true },
    { emitters: [G, B, R], need: { mixes: 1 }, symmetric: true, leaks: 1 },
    { emitters: [R, G], need: { mixes: 1 }, symmetric: true },
    { emitters: [R, G, B, G], need: { mixes: 2 }, symmetric: true },
    { emitters: [R, B, R, B], need: { mixes: 2 }, symmetric: true },
    { emitters: [R, G, B, R], need: { mixes: 2 } },
    { emitters: [R, G, B, B], need: { mixes: 2 }, symmetric: true, leaks: 1 },
  ]),
  chapter('prisma abre a luz', [5.5, 7], [
    { emitters: [Wh], prisms: 1, need: { splits: 1 } },
    { emitters: [Wh, G], prisms: 2, need: { splits: 1, mixes: 1 } },
    { emitters: [Wh], prisms: 2, need: { splits: 1 }, symmetric: true },
    { emitters: [Wh], prisms: 2, need: { splits: 1, passes: 1 } },
    { emitters: [Wh, R], prisms: 2, need: { splits: 1, mixes: 1 } },
    { emitters: [Wh], prisms: 2, need: { splits: 1, mixes: 1 } },
    { emitters: [Wh, B], prisms: 2, need: { splits: 1, passes: 1, mixes: 1 } },
    { emitters: [Wh, Wh], prisms: 3, need: { splits: 2 } },
    { emitters: [Wh, Wh], prisms: 3, need: { splits: 2, mixes: 1 } },
    { emitters: [Wh, Wh, G], prisms: 3, need: { splits: 2, mixes: 2 } },
  ]),
  chapter('filtros', [6, 7.5], [
    { emitters: [Wh, Y], prisms: 1, filters: 1, need: { splits: 1, filters: 1 } },
    { emitters: [Wh, C], prisms: 2, filters: 1, need: { splits: 1, filters: 1, mixes: 1 } },
    { emitters: [Y], filters: 2, need: { filters: 2, mixes: 1 }, symmetric: true },
    { emitters: [Wh, M], prisms: 2, filters: 1, need: { splits: 1, filters: 1, passes: 1 } },
    { emitters: [Wh, Y, C], prisms: 2, filters: 2, need: { splits: 1, filters: 2 } },
    { emitters: [Wh, C, M], prisms: 2, filters: 2, need: { splits: 1, filters: 2, mixes: 1 } },
    { emitters: [Wh, Wh, Y], prisms: 3, filters: 1, need: { splits: 2, filters: 1 } },
    { emitters: [Wh, Y, M], prisms: 2, filters: 2, need: { splits: 1, filters: 2, mixes: 1 } },
    { emitters: [Wh, Wh, C], prisms: 3, filters: 1, need: { splits: 2, filters: 1, mixes: 1 } },
  ]),
  chapter('três cores viram branco', [6.5, 8], [
    { emitters: [], combine: 'emitters', prisms: 0, minTargets: 1, need: { combines: 1 } },
    { emitters: [], combine: 'emitters', prisms: 1, minTargets: 2, need: { combines: 1, splits: 1 } },
    { emitters: [Wh], combine: 'emitters', prisms: 1, need: { combines: 1, splits: 1 } },
    { emitters: [], combine: 'mixed', prisms: 1, minTargets: 1, need: { combines: 1 } },
    { emitters: [], combine: 'split', prisms: 1, minTargets: 1, need: { combines: 1 } },
    { emitters: [G], combine: 'mixed', prisms: 1, need: { combines: 1, mixes: 1 } },
    { emitters: [], combine: 'split', prisms: 2, need: { combines: 1, splits: 2 } },
    { emitters: [R], combine: 'mixed', prisms: 1, need: { combines: 1, mixes: 1 } },
    { emitters: [Wh], combine: 'split', prisms: 2, need: { combines: 1, splits: 2 } },
  ]),
  chapter('espelho de cor', [7, 8.5], [
    { emitters: [Y, B], dichroics: 1, need: { dichroics: 1, mixes: 1 } },
    { emitters: [Wh, M], prisms: 1, dichroics: 1, need: { dichroics: 1, splits: 1 } },
    { emitters: [Y, C], dichroics: 2, need: { dichroics: 2 } },
    { emitters: [Y], dichroics: 2, need: { dichroics: 2, mixes: 1 }, symmetric: true },
    { emitters: [Wh, Y], prisms: 2, dichroics: 1, need: { dichroics: 1, splits: 1, mixes: 1 } },
    { emitters: [Wh, C, M], prisms: 2, dichroics: 2, need: { dichroics: 2, splits: 1 } },
    { emitters: [Wh, Wh, Y], prisms: 3, dichroics: 1, need: { dichroics: 1, splits: 2 } },
    { emitters: [Wh, M, Y], prisms: 2, dichroics: 2, need: { dichroics: 2, splits: 1, mixes: 1 } },
    { emitters: [C], combine: 'mixed', prisms: 1, dichroics: 1, need: { combines: 1, dichroics: 1 } },
  ]),
  chapter('meio espelho', [7.5, 9], [
    { emitters: [Wh, R], prisms: 1, splitters: 1, need: { splitters: 1, splits: 1 } },
    { emitters: [Wh, G, B], prisms: 2, splitters: 1, need: { splitters: 1, splits: 1, mixes: 1 }, leaks: 1 },
    { emitters: [Wh], prisms: 2, splitters: 1, need: { splitters: 1, splits: 2 } },
    { emitters: [R, G], splitters: 2, need: { splitters: 2, mixes: 1 }, symmetric: true, leaks: 1 },
    { emitters: [Wh, R], prisms: 2, splitters: 2, need: { splitters: 2, splits: 1, mixes: 1 }, leaks: 1 },
    { emitters: [Wh, Y], prisms: 2, splitters: 1, dichroics: 1, need: { splitters: 1, dichroics: 1, splits: 1 } },
    { emitters: [Wh], prisms: 3, splitters: 1, need: { splitters: 1, splits: 2, mixes: 1 } },
    { emitters: [Wh, B, G], prisms: 2, splitters: 2, need: { splitters: 2, splits: 1, mixes: 2 }, leaks: 1 },
    { emitters: [], combine: 'split', prisms: 1, splitters: 1, need: { combines: 1, splitters: 1 }, leaks: 1 },
  ]),
  chapter('trilhos', [8, 9.5], [
    { emitters: [Wh, G], prisms: 2, rail: 'mirror', need: { splits: 1, mixes: 1 } },
    { emitters: [Wh], prisms: 2, rail: 'prism', need: { splits: 1, mixes: 1 } },
    { emitters: [Wh, Y], prisms: 2, filters: 1, rail: 'mirror', need: { splits: 1, filters: 1 } },
    { emitters: [Wh, R, B], prisms: 2, rail: 'prism', need: { splits: 1, mixes: 1 } },
    { emitters: [Wh, C], prisms: 2, dichroics: 1, rail: 'mirror', need: { splits: 1, dichroics: 1 } },
    { emitters: [], combine: 'emitters', prisms: 1, rail: 'prism', need: { combines: 1, splits: 1 } },
    { emitters: [Wh, Wh], prisms: 3, rail: 'mirror', need: { splits: 2 } },
    { emitters: [Wh, Wh], prisms: 3, rail: 'prism', need: { splits: 2, mixes: 1 } },
    { emitters: [Wh], combine: 'mixed', prisms: 2, rail: 'mirror', need: { combines: 1, splits: 2 } },
  ]),
  chapter('abrir e juntar', [8.5, 10], [
    { emitters: [], combine: 'split', prisms: 2, need: { combines: 1, splits: 2 } },
    { emitters: [Wh], combine: 'mixed', prisms: 2, need: { combines: 1, splits: 2 } },
    { emitters: [G], combine: 'split', prisms: 2, need: { combines: 1, splits: 1, mixes: 1 } },
    { emitters: [Wh], combine: 'split', prisms: 2, need: { combines: 1, splits: 2, mixes: 1 } },
    { emitters: [Wh, R], combine: 'mixed', prisms: 2, need: { combines: 1, splits: 2, mixes: 1 } },
    { emitters: [C], combine: 'split', prisms: 2, dichroics: 1, need: { combines: 1, dichroics: 1 } },
    { emitters: [Y], combine: 'split', prisms: 2, filters: 1, need: { combines: 1, filters: 1 } },
    { emitters: [M], combine: 'mixed', prisms: 2, dichroics: 1, need: { combines: 1, dichroics: 1, splits: 1 } },
    { emitters: [Wh], combine: 'split', prisms: 3, need: { combines: 1, splits: 3 } },
  ]),
  chapter('final', [9, 10.8], [
    { emitters: [Wh, Wh, C], prisms: 3, dichroics: 1, need: { splits: 2, dichroics: 1, mixes: 1 } },
    { emitters: [Wh, M], combine: 'mixed', prisms: 2, dichroics: 1, rail: 'mirror', need: { combines: 1, splits: 2, dichroics: 1 } },
    { emitters: [Wh, Y], combine: 'split', prisms: 2, filters: 1, need: { combines: 1, splits: 2, filters: 1 } },
    { emitters: [Wh], combine: 'split', prisms: 3, need: { combines: 1, splits: 3, mixes: 1 } },
    { emitters: [Wh, G], prisms: 3, need: { splits: 2, mixes: 1 }, symmetric: true },
    { emitters: [Wh, C], combine: 'mixed', prisms: 2, dichroics: 1, rail: 'prism', need: { combines: 1, splits: 2, dichroics: 1 } },
    { emitters: [Wh, R], combine: 'split', prisms: 2, splitters: 1, need: { combines: 1, splits: 2, splitters: 1, mixes: 1 }, leaks: 1 },
    { emitters: [Wh, M], combine: 'split', prisms: 3, dichroics: 1, need: { combines: 1, splits: 3, dichroics: 1 } },
    { emitters: [Wh, Y, B], combine: 'split', prisms: 2, filters: 1, rail: 'mirror', need: { combines: 1, splits: 2, filters: 1, mixes: 1 } },
  ]),
];

// Metas de busca (log2 das tentativas) por capítulo: as fases feitas à mão vão de 0 (fase 1) a ≈ 5.5 (fase 14)
// e ≈ 10 (fase 19). Cada capítulo começa um pouco abaixo do fim do anterior.
const slots: Slot[] = [];
for (const [ci, ch] of CHAPTERS.entries()) {
  ch.recipes.forEach((spec, i) => {
    const k = ch.recipes.length === 1 ? 0 : i / (ch.recipes.length - 1);
    // Capítulos mais adiante ganham mais espelhos e distratoras.
    const late = CHAPTERS.indexOf(ch) / (CHAPTERS.length - 1);
    const extra = Math.round(late * 3);
    slots.push({
      chapter: ch.name,
      spec: {
        ...spec,
        maxMirrors: (spec.maxMirrors ?? 9) + extra,
        minMirrors: (spec.minMirrors ?? 4) + Math.round(late * 2),
        minMoves: (spec.minMoves ?? 5) + Math.round(late * 2),
        // O final fecha com mais peças distratoras (pistas falsas) que o resto.
        ...(ch.name === 'final' ? { decoys: [5, 7] as [number, number], maxMirrors: (spec.maxMirrors ?? 9) + extra + 2 } : {}),
      },
      target: lerp(ch.h[0], ch.h[1], k),
      kinds: ['mirror', ...(ci >= 1 ? ['prism' as const] : []), ...(ci >= 2 ? ['filter' as const] : []), ...(ci >= 4 ? ['dichroic' as const] : []), ...(ci >= 5 ? ['splitter' as const] : [])],
      colors: ci === 0 ? [R, G, B] : ci === 1 ? [R, G, B, Wh] : [R, G, B, Wh, Y, M, C],
      maxPieces: Math.round(lerp(11, 15, slots.length / 80)),
    });
  });
}
if (slots.length !== 81) throw new Error(`receitas: ${slots.length} posições, esperado 81`);

interface Cand {
  level: Level;
  sol: number[];
  f: Features;
  d: number;
  score: number;
}

// Nota de qualidade: perto da dificuldade-alvo, grade bem usada, pistas falsas e cruzamentos; poucas
// paredes e alvos demais pesam contra.
function score(c: Omit<Cand, 'score'>, slot: Slot): number {
  const cov = coverage(c.level, c.sol);
  const walls = c.level.cells.filter((x) => x.t === 'wall').length;
  const targets = c.level.cells.filter((x) => x.t === 'target').length;
  const sym = symmetry(c.level);
  return (
    6 * cov.box +
    8 * cov.lit +
    0.5 * Math.min(c.f.leads, 8) +
    0.6 * Math.min(c.f.crossings, 5) +
    (slot.spec.symmetric ? 6 * sym : 0) -
    1.5 * Math.max(0, walls - 3) -
    2 * Math.max(0, targets - 5)
  );
}

function candidate(seed: number, slot: Slot): Cand | null {
  const s = slot.spec;
  let b: Built | null = build(seed, { minTargets: 2, minMirrors: Math.max(3, (s.minMoves ?? 5) - 2), ...s });
  if (!b) return null;
  if (s.rail) {
    b = addRail(b, seed + 7, s.rail);
    if (!b) return null;
  }
  const [lo, hi] = s.decoys ?? [0, 0];
  const n = lo + Math.floor(((seed * 2654435761) >>> 0) / 2 ** 32 * (hi - lo + 1));
  b = addDecoys(b, seed + 11, n, s.decoyKinds, s.symmetric);
  const u = makeUnique(b, seed + 13, s.symmetric);
  if (!u) return null;
  const level = scramble(u, seed + 17, s.minMoves ?? 5);
  if (!level) return null;
  const f = features(level, u.sol, { search: false });
  if (!f) return null;
  const c = { level, sol: u.sol, f, d: difficulty(f) };
  return { ...c, score: score(c, slot) };
}

// Receita sem candidata: afrouxa uma exigência por vez (conceitos pedidos, espelhos mínimos, simetria).
function relax(spec: Spec, step: number): Spec {
  const s: Spec = { ...spec, need: { ...spec.need } };
  if (step >= 1) s.symmetric = false;
  if (step >= 2) s.minMirrors = Math.max(2, (s.minMirrors ?? 3) - 2);
  if (step >= 3 && s.need?.mixes) s.need.mixes = Math.max(0, s.need.mixes - 1);
  if (step >= 4) s.minTargets = 1;
  if (step >= 5 && s.need) for (const k of Object.keys(s.need) as (keyof NonNullable<Spec['need']>)[]) if (k !== 'combines') s.need[k] = Math.min(1, s.need[k] ?? 0);
  return s;
}

function design(n: number, log: (s: string) => void): { level: Level; best: Cand } {
  const slot = slots[n - 20]!;
  const pool: Cand[] = [];
  let tried = 0;
  for (let step = 0; step <= 5 && pool.length === 0; step++) {
    const sl = { ...slot, spec: relax(slot.spec, step) };
    for (let seed = n * 10007 + step * 977 + SALT * 100003; tried < SEEDS * (step + 1) && pool.length < POOL; seed++, tried++) {
      const c = candidate(seed, sl);
      if (c) pool.push(c);
    }
    if (pool.length === 0) log(`fase ${n}: sem candidata, afrouxando (${step + 1})`);
  }
  if (pool.length === 0) throw new Error(`fase ${n}: nenhuma candidata (${slot.chapter})`);
  pool.sort((a, b) => b.score - a.score);
  // Endurece as melhores candidatas (cada uma com algumas sementes) e fica com a mais perto da meta.
  const need = Object.fromEntries(Object.entries(slot.spec.need ?? {}).filter(([, v]) => (v ?? 0) > 0));
  const late = (n - 20) / 80;
  let best: { c: Cand; h: Hard; q: number } | null = null;
  let used = 0;
  for (const [i, c] of pool.entries()) {
    if (used >= HARD) break;
    let ok = false;
    // Receita afrouxada: exige o que a candidata tem, até o que a receita pede.
    const have = counts(c.level, c.sol);
    const needC = Object.fromEntries(Object.entries(need).map(([k, v]) => [k, Math.min(v as number, have[k as keyof typeof have])]));
    for (let run = 0; run < RUNS; run++) {
      const h = harden(c.level, n * 131 + i * 17 + run + SALT * 7919, {
        kinds: slot.kinds,
        need: needC,
        target: slot.target,
        iters: ITERS,
        maxPieces: slot.maxPieces,
        maxWalls: 3,
        maxTargets: 5,
        maxPrisms: (slot.spec.prisms ?? 0) + 1,
        maxEmitters: late < 0.3 ? 3 : 4,
        colors: slot.colors,
        caps: { splitter: (slot.spec.splitters ?? 0) + (slot.kinds.includes('splitter') ? 1 : 0), dichroic: (slot.spec.dichroics ?? 0) + (slot.kinds.includes('dichroic') ? 1 : 0), filter: (slot.spec.filters ?? 0) + (slot.kinds.includes('filter') ? 1 : 0) },
        symmetric: slot.spec.symmetric,
      });
      if (!h) break; // a candidata nem serve de partida (receita relaxada, mais de uma solução)
      ok = true;
      const cov = coverage(h.level, h.sol);
      const q = h.obj + 1.5 * cov.lit + (slot.spec.symmetric ? 2 * symmetry(h.level) : 0);
      if (!best || q > best.q) best = { c, h, q };
    }
    if (ok) used++;
  }
  if (!best) throw new Error(`fase ${n}: endurecer falhou`);
  const level = scramble({ level: best.h.level, sol: best.h.sol }, n * 7 + 3, Math.min(9, 4 + Math.round(late * 5)));
  if (!level) throw new Error(`fase ${n}: sem estado inicial`);
  const f = features(level, best.h.sol)!;
  const d = difficulty(f);
  log(`fase ${n} [${slot.chapter}] meta ${slot.target.toFixed(1)} → busca ${f.search.toFixed(2)} D ${d.toFixed(1)} peças ${f.essential + f.decoys}`);
  return { level: { ...level, id: n, difficulty: pips(d) }, best: { level, sol: best.h.sol, f, d, score: best.q } };
}

const dir = new URL('../src/levels/', import.meta.url);
const POOL = Number(process.env.POOL ?? 12);
const HARD = Number(process.env.HARD ?? 3); // candidatas endurecidas
const RUNS = Number(process.env.RUNS ?? 2); // sementes por candidata
const ITERS = Number(process.env.ITERS ?? 5000);
const SEEDS = Number(process.env.SEEDS ?? 3000);
const SALT = Number(process.env.SALT ?? 0); // outra semente: gera fases diferentes na mesma posição
const arg = process.argv[2] ?? '20-100';
const partDir = new URL('../node_modules/.levelgen/', import.meta.url);

if (arg === 'merge') {
  // Junta as partes geradas em paralelo (node scripts/design-levels.ts 20-40 --part, etc.).
  const all = JSON.parse(readFileSync(new URL('levels.json', dir), 'utf8')) as Level[];
  const edits = JSON.parse(readFileSync(new URL('edits.json', dir), 'utf8')) as Record<string, Level>;
  for (const f of readdirSync(partDir)) {
    const part = JSON.parse(readFileSync(new URL(f, partDir), 'utf8')) as Record<string, Level>;
    for (const [k, lv] of Object.entries(part)) {
      all[Number(k) - 1] = lv;
      delete edits[k];
    }
  }
  // Marcadores de dificuldade (1–5) de todas as fases pela mesma matriz, inclusive as editadas.
  const rate = (lv: Level): void => {
    const f = features(lv);
    if (f) lv.difficulty = pips(difficulty(f));
  };
  all.forEach(rate);
  Object.values(edits).forEach(rate);
  writeFileSync(new URL('levels.json', dir), JSON.stringify(all) + '\n');
  writeFileSync(new URL('edits.json', dir), JSON.stringify(edits, null, 2) + '\n');
  rmSync(partDir, { recursive: true });
  process.stdout.write(`marcadores: ${all.map((lv, i) => edits[i + 1]?.difficulty ?? lv.difficulty).join('')}\n`);
} else {
  const [from, to] = arg.split('-').map(Number) as [number, number];
  const out: Record<string, Level> = {};
  for (let n = from; n <= (to ?? from); n++) {
    const { level, best } = design(n, (s) => process.stdout.write(s + '\n'));
    out[n] = level;
    if (process.env.SHOW) process.stdout.write(`${JSON.stringify(best.f)}\n${ascii(best.level, best.sol)}\n`);
  }
  mkdirSync(partDir, { recursive: true });
  writeFileSync(new URL(`part-${from}.json`, partDir), JSON.stringify(out));
}
