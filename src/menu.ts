import type { Game } from './game.ts';
import { difficultyHue } from './config.ts';
import { dailyLevel, dailyShareText, todayKey } from './daily.ts';
import { logoSvg } from './logo.ts';
import { loadDaily } from './save.ts';

type Screen = 'home' | 'levels' | null;

const $ = <T extends HTMLElement>(sel: string): T => document.querySelector<T>(sel)!;

export interface MenuHandle {
  toggleMini: () => void;
  startDaily: () => void;
  isOverlayOpen: () => boolean;
}

// Menus em HTML por cima do canvas: o jogo continua desenhando atrás, desfocado.
export function setupMenu(game: Game, startOnHome: boolean, mark?: (i: number) => string | undefined): MenuHandle {
  const home = $<HTMLElement>('#home');
  const levels = $<HTMLElement>('#levels');
  const mini = $<HTMLElement>('#mini');
  const dailyWin = $<HTMLElement>('#daily-win');
  const complete = $<HTMLElement>('#complete');
  const menuBtn = $<HTMLButtonElement>('#menu-btn');
  const grid = $<HTMLElement>('#grid');
  const symbolsBtn = $<HTMLButtonElement>('#symbols-btn');
  const dailyBtn = $<HTMLButtonElement>('#daily-btn');
  const dailyShare = $<HTMLButtonElement>('#daily-share');
  let screen: Screen = null;
  let shareText = '';
  $('#logo').innerHTML = logoSvg();
  let back: Screen = null;

  const syncPause = (): void => {
    game.paused = screen !== null || !mini.hidden || !dailyWin.hidden || !complete.hidden;
  };

  const renderSymbols = (): void => {
    symbolsBtn.textContent = `Symbols: ${game.symbols ? 'On' : 'Off'}`;
  };

  const renderDailyBtn = (): void => {
    const key = todayKey();
    const entry = loadDaily()[key];
    dailyBtn.classList.toggle('done', entry !== undefined);
    $('#daily-sub').textContent = entry ? `✓ ${entry.moves} moves` : key;
  };

  const closeModals = (): void => {
    dailyWin.hidden = true;
    complete.hidden = true;
  };

  const setMini = (open: boolean): void => {
    mini.hidden = !open;
    if (open) {
      closeModals();
      $('#mini-panel').hidden = false;
      $('#dev-panel').hidden = true;
      renderSymbols();
    }
    menuBtn.setAttribute('aria-expanded', String(open));
    syncPause();
  };

  const show = (s: Screen): void => {
    if (s === 'levels') back = screen;
    screen = s;
    closeModals();
    home.hidden = s !== 'home';
    levels.hidden = s !== 'levels';
    menuBtn.hidden = s !== null;
    document.body.dataset.screen = s ?? 'game';
    setMini(false);
    game.synth.setMusic(s !== null);
    if (s === 'home') {
      $('#play-sub').textContent = `level ${game.current + 1}`;
      renderDailyBtn();
    }
    if (s === 'levels') renderGrid();
    syncPause();
  };

  const startDaily = (): void => {
    const key = todayKey();
    const { level, par } = dailyLevel(key);
    game.loadDaily(key, level, par);
    show(null);
  };

  function renderGrid(): void {
    const open = game.unlocked;
    $('#progress').textContent = `${game.done.size}/${game.count}`;
    const tiles = Array.from({ length: game.count }, (_, i) => {
      const b = document.createElement('button');
      b.className = 'lvl';
      b.textContent = String(i + 1);
      b.style.setProperty('--c', `hsl(${difficultyHue(game.difficulty(i))}, 90%, 64%)`);
      const locked = !game.done.has(i) && i > open;
      if (game.done.has(i)) b.classList.add('done');
      else if (!locked) b.classList.add('open');
      else {
        b.classList.add('locked');
        b.disabled = true;
      }
      if (!game.isDaily && i === game.current) b.classList.add('current');
      const m = mark?.(i);
      if (m) b.classList.add(`fb-${m}`);
      b.setAttribute('aria-label', `Level ${i + 1}${game.done.has(i) ? ', completed' : locked ? ', locked' : ''}`);
      b.addEventListener('click', () => {
        if (locked) return;
        game.synth.uiSelect();
        game.load(i);
        show(null);
      });
      return b;
    });
    grid.replaceChildren(...tiles);
    grid.querySelector('.current')?.scrollIntoView({ block: 'center' });
  }

  for (const el of document.querySelectorAll<HTMLElement>('[data-go]')) {
    el.addEventListener('click', () => {
      game.synth.uiTap();
      const go = el.dataset.go;
      if (go === 'levels') show('levels');
      else if (go === 'home') show('home');
      else if (go === 'back') show(back);
      else if (go === 'close') setMini(false);
    });
  }
  $('#play').addEventListener('click', () => {
    game.synth.uiSelect();
    if (game.isDaily) game.load(game.current);
    show(null);
  });
  dailyBtn.addEventListener('click', () => {
    game.synth.uiSelect();
    startDaily();
  });
  symbolsBtn.addEventListener('click', () => {
    game.synth.uiTap();
    game.setSymbols(!game.symbols);
    renderSymbols();
  });

  dailyShare.addEventListener('click', async () => {
    game.synth.uiTap();
    try {
      await navigator.clipboard.writeText(shareText);
      dailyShare.textContent = 'Copied!';
      window.setTimeout(() => (dailyShare.textContent = 'Share'), 1600);
    } catch {
      dailyShare.textContent = 'Copy failed';
      window.setTimeout(() => (dailyShare.textContent = 'Share'), 1600);
    }
  });
  $('#daily-continue').addEventListener('click', () => {
    game.synth.uiSelect();
    game.load(game.current);
    show(null);
  });
  $('#complete-daily').addEventListener('click', () => {
    game.synth.uiSelect();
    startDaily();
  });
  $('#complete-replay').addEventListener('click', () => {
    game.synth.uiSelect();
    game.load(0);
    show(null);
  });

  game.onDailyWin = (date, moves, par, level) => {
    shareText = dailyShareText(date, moves, par, level);
    const parLabel = par > 0 ? ` · par ${par}` : '';
    $('#daily-win-sub').textContent = `${date}\nSolved in ${moves} move${moves === 1 ? '' : 's'}${parLabel}`;
    dailyShare.textContent = 'Share';
    dailyWin.hidden = false;
    syncPause();
  };

  game.onAllComplete = () => {
    $('#complete-sub').textContent = `${game.done.size}/${game.count} levels solved`;
    complete.hidden = false;
    syncPause();
  };

  menuBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
  menuBtn.addEventListener('click', () => {
    game.synth.uiTap();
    setMini(Boolean(mini.hidden));
  });
  // Toque fora do painel fecha o mini menu (sem girar peça por baixo).
  window.addEventListener(
    'pointerdown',
    (e) => {
      const t = e.target as Node;
      if (mini.hidden || (t as Element).closest?.('.panel') || menuBtn.contains(t)) return;
      setMini(false);
      e.stopPropagation();
      e.preventDefault();
    },
    { capture: true },
  );

  renderSymbols();
  show(startOnHome ? 'home' : null);

  return {
    toggleMini: () => {
      if (screen !== null) return;
      if (!dailyWin.hidden || !complete.hidden) {
        closeModals();
        syncPause();
        return;
      }
      setMini(Boolean(mini.hidden));
    },
    startDaily,
    isOverlayOpen: () => screen !== null || !mini.hidden || !dailyWin.hidden || !complete.hidden,
  };
}
