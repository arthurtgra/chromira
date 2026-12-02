import { describe, expect, it } from 'vitest';
import { countSolutions } from './core/solver.ts';
import { startRots, trace } from './core/trace.ts';
import { dailyLevel, dailySeed, dailyShareText, todayKey } from './daily.ts';

describe('daily puzzle', () => {
  it('formats YYYY-MM-DD from local date', () => {
    expect(todayKey(new Date(2026, 11, 1))).toBe('2026-12-01');
  });

  it('generates deterministic, solvable puzzles for 7 consecutive days', () => {
    const dates = ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06', '2026-12-07'];
    for (const d of dates) {
      const a = dailyLevel(d);
      const b = dailyLevel(d);
      expect(a).toEqual(b);
      expect(dailySeed(d)).toBeGreaterThan(0);
      expect(trace(a.level, startRots(a.level)).solved).toBe(false);
      expect(countSolutions(a.level, 1).count).toBe(1);
      expect(a.par).toBeGreaterThan(0);
    }
  });

  it('builds a compact shareable summary', () => {
    const { level, par } = dailyLevel('2026-12-01');
    const txt = dailyShareText('2026-12-01', par, par, level);
    expect(txt).toContain('Chromira Daily 2026-12-01 ✨');
    expect(txt).toContain(`Solved in ${par} move`);
  });
});
