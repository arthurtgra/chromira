import { describe, expect, it } from 'vitest';
import levelsJson from '../levels/levels.json';
import introsJson from '../levels/intros.json';
import editsJson from '../levels/edits.json';
import { difficulty, features, pips } from './difficulty.ts';
import { followSolve, searchScore } from './human.ts';
import { trace } from './trace.ts';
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

});

describe('player that follows the light', () => {
  it('is deterministic', () => {
    expect(searchScore(levels[18]!)).toBe(searchScore(levels[18]!));
  });

  it('finds a real solution of every level up to 100', () => {
    for (const lv of levels.slice(0, 100)) {
      const { sol } = followSolve(lv, 1);
      expect(sol, `fase ${lv.id}`).not.toBeNull();
      expect(trace(lv, sol!).solved, `fase ${lv.id}`).toBe(true);
    }
  });

  it('needs more tries on a level with false leads than on a single path', () => {
    expect(searchScore(levels[0]!)).toBeLessThan(2);
    expect(searchScore(levels[59]!)).toBeGreaterThan(7); // a antiga fase 19 (feita à mão), hoje no fim do capítulo do espelho de cor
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
