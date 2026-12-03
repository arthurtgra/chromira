// Reordena as fases por capítulo de elemento: cada peça/ideia estreia numa fase própria (a feita à mão que a
// apresenta), ganha fases dela e só depois vem a próxima. Dentro do capítulo, depois da estreia, as fases vão
// da mais fácil para a mais difícil (nota de busca do jogador que segue a luz).
// Move levels.json e edits.json juntos (as fases feitas à mão vivem em edits.json, pela posição).
// Uso: node scripts/reorder.ts   (depois: node scripts/intros.ts)
import { readFileSync, writeFileSync } from 'node:fs';
import { features } from '../src/core/difficulty.ts';
import type { Level } from '../src/core/types.ts';

// Posições ATUAIS (1-based). `first` fica no começo do capítulo, na ordem dada; `rest` é ordenado por dificuldade.
const CHAPTERS: { name: string; first: number[]; rest: number[] }[] = [
  { name: 'espelho', first: [1, 2, 3], rest: [] },
  { name: 'mistura', first: [4, 5, 6], rest: [20, 21, 22, 23, 24, 25, 26, 27] },
  { name: 'prisma', first: [7, 8], rest: [28, 29, 30, 31, 32, 33, 34, 35, 36, 37] },
  { name: 'filtro', first: [9, 10, 12], rest: [38, 39, 40, 41, 42, 43, 44, 45, 46] },
  { name: 'juntar no prisma', first: [16], rest: [47, 48, 49, 50, 51, 52, 53, 54, 55] },
  { name: 'espelho de cor', first: [15, 18], rest: [19, 56, 57, 58, 59, 60, 61, 62, 63, 64] },
  { name: 'meio espelho', first: [14, 17], rest: [65, 66, 67, 68, 69, 70, 71, 72, 73] },
  { name: 'trilho', first: [11, 13], rest: [74, 75, 76, 77, 78, 79, 80, 81, 82] },
  { name: 'tudo junto', first: [], rest: range(83, 100) },
  { name: 'mecânicas novas', first: range(101, 112), rest: [] },
];

function range(a: number, b: number): number[] {
  return Array.from({ length: b - a + 1 }, (_, i) => a + i);
}

const dir = new URL('../src/levels/', import.meta.url);
const levels = JSON.parse(readFileSync(new URL('levels.json', dir), 'utf8')) as Level[];
const edits = JSON.parse(readFileSync(new URL('edits.json', dir), 'utf8')) as Record<string, Level>;
const shown = (n: number): Level => edits[n] ?? levels[n - 1]!;

const order: number[] = [];
for (const ch of CHAPTERS) {
  const rated = ch.rest.map((n) => ({ n, s: features(shown(n))?.search ?? 0 }));
  rated.sort((a, b) => a.s - b.s);
  order.push(...ch.first, ...rated.map((r) => r.n));
  process.stdout.write(`${ch.name}: ${[...ch.first, ...rated.map((r) => `${r.n}(${r.s.toFixed(1)})`)].join(' ')}\n`);
}
const all = range(1, levels.length);
const missing = all.filter((n) => !order.includes(n));
const dup = order.filter((n, i) => order.indexOf(n) !== i);
if (missing.length || dup.length || order.length !== levels.length)
  throw new Error(`ordem inválida: faltam ${missing.join(',')} repetidas ${dup.join(',')}`);

const nextLevels: Level[] = [];
const nextEdits: Record<string, Level> = {};
for (const [i, old] of order.entries()) {
  nextLevels.push({ ...levels[old - 1]!, id: i + 1 });
  if (edits[old]) nextEdits[i + 1] = { ...edits[old]!, id: i + 1 };
}
writeFileSync(new URL('levels.json', dir), JSON.stringify(nextLevels) + '\n');
writeFileSync(new URL('edits.json', dir), JSON.stringify(nextEdits, null, 2) + '\n');
process.stdout.write(`nova ordem (posição antiga): ${order.join(' ')}\n`);
