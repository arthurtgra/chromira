import type { Game } from './game.ts';
import { difficultyHue } from './config.ts';

type Screen = 'home' | 'levels' | null;

const $ = <T extends HTMLElement>(sel: string): T => document.querySelector<T>(sel)!;

export interface MenuHandle {
  toggleMini: () => void;
  isOverlayOpen: () => boolean;
}

// Menus em HTML por cima do canvas: o jogo continua desenhando atrás, desfocado.
export function setupMenu(game: Game, startOnHome: boolean, mark?: (i: number) => string | undefined): MenuHandle {
  const home = $<HTMLElement>('#home');
  const levels = $<HTMLElement>('#levels');
  const mini = $<HTMLElement>('#mini');
  const complete = $<HTMLElement>('#complete');
  const menuBtn = $<HTMLButtonElement>('#menu-btn');
  const grid = $<HTMLElement>('#grid');
  let screen: Screen = null;
  $('#logo').innerHTML = `<img src="${import.meta.env.BASE_URL}logo.webp" alt="" width="640" height="640" decoding="async" />`;
  let back: Screen = null;

  const syncPause = (): void => {
    game.paused = screen !== null || !mini.hidden || !complete.hidden;
  };

  const closeModals = (): void => {
    complete.hidden = true;
  };

  const setMini = (open: boolean): void => {
    mini.hidden = !open;
    if (open) {
      closeModals();
      $('#mini-panel').hidden = false;
      $('#dev-panel').hidden = true;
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
    if (s === 'home') $('#play-sub').textContent = `level ${game.current + 1}`;
    if (s === 'levels') renderGrid();
    syncPause();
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
      if (i === game.current) b.classList.add('current');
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
    show(null);
  });
  $('#complete-replay').addEventListener('click', () => {
    game.synth.uiSelect();
    game.load(0);
    show(null);
  });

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

  show(startOnHome ? 'home' : null);

  return {
    toggleMini: () => {
      if (screen !== null) return;
      if (!complete.hidden) {
        closeModals();
        syncPause();
        return;
      }
      setMini(Boolean(mini.hidden));
    },
    isOverlayOpen: () => screen !== null || !mini.hidden || !complete.hidden,
  };
}
