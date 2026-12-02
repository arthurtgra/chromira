import { describe, expect, it } from 'vitest';
import levelsJson from '../levels/levels.json';
import introsJson from '../levels/intros.json';
import editsJson from '../levels/edits.json';
import { difficulty, effort, features, pips } from './difficulty.ts';
import type { Level } from './types.ts';

// Como no jogo: as fases do editor (edits.json) valem por cima das geradas.
const levels = [...(levelsJson as unknown as Level[])];
for (const [k, lv] of Object.entries(editsJson as unknown as Record<string, Level>)) levels[Number(k) - 1] = lv;

describe('difficulty matrix', () => {
  it('rates a one-mirror level below a long one', () => {
    const easy = features(levels[0]!)!;
    const hard = features(levels[levels.length - 1]!)!;
    expect(difficulty(easy)).toBeLessThan(difficulty(hard));
    expect(pips(difficulty(easy))).toBe(1);
  });

  it('player effort is deterministic', () => {
    expect(effort(levels[5]!)).toBe(effort(levels[5]!));
  });
});

describe('intros', () => {
  it('point to an existing cell of the right kind', () => {
    const intros = introsJson as Record<string, { id: string; cell: number }>;
    for (const [n, { id, cell }] of Object.entries(intros)) {
      const c = levels[Number(n) - 1]?.cells[cell];
      expect(c, `fase ${n}`).toBeDefined();
      if (['prism', 'filter', 'splitter', 'dichroic', 'portal', 'sensor', 'dark', 'bender', 'combiner', 'shifter', 'diode', 'well', 'fiber'].includes(id)) {
        expect(c!.t, `fase ${n}`).toBe(id);
      }
    }
  });
});
