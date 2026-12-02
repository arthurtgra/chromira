// Gera src/levels/intros.json: em que fase cada peça/ideia aparece pela primeira vez e qual célula destacar.
// Uma apresentação por fase; se duas ideias estreiam juntas, a segunda espera a próxima fase em que aparece.
import { readFileSync, writeFileSync } from 'node:fs';
import { litCells, solve } from '../src/core/solver.ts';
import { key, placeCells, trace } from '../src/core/trace.ts';
import type { Cell, Level } from '../src/core/types.ts';

const dir = new URL('../src/levels/', import.meta.url);
const levels = JSON.parse(readFileSync(new URL('levels.json', dir), 'utf8')) as Level[];
const edits = JSON.parse(readFileSync(new URL('edits.json', dir), 'utf8')) as Record<string, Level>;
for (const [k, lv] of Object.entries(edits)) if (levels[Number(k) - 1]) levels[Number(k) - 1] = lv;

// Ordem de prioridade quando várias estreiam na mesma fase.
const ORDER = [
  'mirror', 'mix', 'prism', 'filter', 'rail', 'splitter', 'dichroic', 'combine', 'link', 'portal', 'sensor', 'dark',
  'bender', 'combiner', 'shifter', 'diode', 'well', 'auto', 'fiber', 'charge',
];

// Ideias presentes na fase → índice da célula a destacar (de preferência uma que a luz da solução toca).
function concepts(lv: Level): Map<string, number> {
  const sol = solve(lv);
  const lit = sol ? litCells(lv, sol) : new Set<string>();
  const placed = sol ? placeCells(lv, sol) : lv.cells;
  const combined = new Set(sol ? trace(lv, sol).combined : []);
  const out = new Map<string, number>();
  const add = (id: string, test: (c: Cell, i: number) => boolean): void => {
    const idx = lv.cells.map((c, i) => [c, i] as const).filter(([c, i]) => test(c, i));
    if (idx.length === 0) return;
    const isLit = ([, i]: readonly [Cell, number]): boolean => lit.has(key(placed[i]!.x, placed[i]!.y));
    out.set(id, (idx.find(isLit) ?? idx[0]!)[1]);
  };
  add('mirror', (c) => c.t === 'mirror' && !c.rail && !c.auto && c.link === undefined);
  add('mix', (c) => c.t === 'target' && [3, 5, 6].includes(c.color));
  add('prism', (c) => c.t === 'prism');
  add('filter', (c) => c.t === 'filter');
  add('rail', (c) => (c.t === 'mirror' || c.t === 'prism') && c.rail !== undefined);
  add('splitter', (c) => c.t === 'splitter');
  add('dichroic', (c) => c.t === 'dichroic');
  add('combine', (c, i) => c.t === 'prism' && combined.has(key(placed[i]!.x, placed[i]!.y)));
  add('link', (c) => c.t === 'mirror' && c.link !== undefined);
  add('portal', (c) => c.t === 'portal');
  add('sensor', (c) => c.t === 'sensor');
  add('dark', (c) => c.t === 'dark');
  add('bender', (c) => c.t === 'bender');
  add('combiner', (c) => c.t === 'combiner');
  add('shifter', (c) => c.t === 'shifter');
  add('diode', (c) => c.t === 'diode');
  add('well', (c) => c.t === 'well');
  add('auto', (c) => c.t === 'mirror' && c.auto === true);
  add('fiber', (c) => c.t === 'fiber');
  add('charge', (c) => c.t === 'target' && c.charge !== undefined);
  return out;
}

const shown = new Set<string>();
const out: Record<string, { id: string; cell: number }> = {};
for (const [i, lv] of levels.entries()) {
  const here = concepts(lv);
  const id = ORDER.find((c) => here.has(c) && !shown.has(c));
  if (!id) continue;
  shown.add(id);
  out[String(i + 1)] = { id, cell: here.get(id)! };
  process.stdout.write(`fase ${i + 1}: ${id}\n`);
}
writeFileSync(new URL('intros.json', dir), JSON.stringify(out, null, 2) + '\n');
