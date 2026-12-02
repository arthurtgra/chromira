import type { Game } from './game.ts';
import { difficultyHue } from './config.ts';
import { dailyLevel, dailyShareText, todayKey } from './daily.ts';
import { CHAPTERS, GUIDE, guideForLevel, isTipSeen, markTipSeen, renderGuideIcon } from './guide.ts';
import { logoSvg } from './logo.ts';
import { loadDaily } from './save.ts';

type Screen = 'home' | 'levels' | null;

const $ = <T extends HTMLElement>(sel: string): T => document.querySelector<T>(sel)!;

export interface MenuHandle {
  toggleMini: () => void;
  openGuide: () => void;
  startDaily: () => void;
  syncTip: () => void;
  isOverlayOpen: () => boolean;
}

// Menus em HTML por cima do canvas: o jogo continua desenhando atrás, desfocado.
export function setupMenu(game: Game, startOnHome: boolean, mark?: (i: number) => string | undefined): MenuHandle {
  const home = $<HTMLElement>('#home');
  const levels = $<HTMLElement>('#levels');
  const mini = $<HTMLElement>('#mini');
  const guideModal = $<HTMLElement>('#guide');
  const guideList = $<HTMLElement>('#guide-list');
  const tipEl = $<HTMLElement>('#tip');
  const dailyWin = $<HTMLElement>('#daily-win');
  const complete = $<HTMLElement>('#complete');
  const menuBtn = $<HTMLButtonElement>('#menu-btn');
  const grid = $<HTMLElement>('#grid');
  const symbolsBtn = $<HTMLButtonElement>('#symbols-btn');
  const dailyBtn = $<HTMLButtonElement>('#daily-btn');
  const dailyShare = $<HTMLButtonElement>('#daily-share');
  let screen: Screen = null;
  let shareText = '';
  let activeTipId: string | null = null;
  $('#logo').innerHTML = logoSvg();
  let back: Screen = null;

  const syncPause = (): void => {
    game.paused = screen !== null || !mini.hidden || !guideModal.hidden || !dailyWin.hidden || !complete.hidden;
  };

  const dismissTip = (): void => {
    if (!activeTipId) return;
    markTipSeen(activeTipId);
    activeTipId = null;
    tipEl.hidden = true;
  };

  const syncTip = (): void => {
    if (game.isDaily || game.editing || game.won || game.moveCount > 0) {
      if (game.moveCount > 0) dismissTip();
      else tipEl.hidden = true;
      return;
    }
    const item = guideForLevel(game.current + 1);
    if (!item || isTipSeen(item.id)) {
      activeTipId = null;
      tipEl.hidden = true;
      return;
    }
    activeTipId = item.id;
    $('#tip-icon').replaceChildren(renderGuideIcon(item.cell, 34));
    $('#tip-title').textContent = item.title;
    $('#tip-text').textContent = item.text;
    tipEl.hidden = false;
  };

  const renderGuideModal = (): void => {
    const maxReached = game.unlocked + 1;
    const rows = GUIDE.map((item) => {
      const unlocked = maxReached >= item.level || game.unlockAll;
      const row = document.createElement('div');
      row.className = `guide-row${unlocked ? '' : ' locked'}`;
      const icon = document.createElement('div');
      icon.className = 'tip-icon';
      icon.append(renderGuideIcon(item.cell, 32));
      const body = document.createElement('div');
      body.className = 'tip-body';
      const title = document.createElement('div');
      title.className = 'tip-title';
      title.textContent = unlocked ? item.title : 'Locked Mechanic';
      const lv = document.createElement('span');
      lv.className = 'guide-lvl';
      lv.textContent = `LV ${item.level}`;
      title.append(lv);
      const text = document.createElement('div');
      text.className = 'tip-text';
      text.textContent = unlocked ? item.text : `Unlocks at level ${item.level}.`;
      body.append(title, text);
      row.append(icon, body);
      return row;
    });
    guideList.replaceChildren(...rows);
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
    guideModal.hidden = true;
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

  const openGuide = (): void => {
    setMini(false);
    renderGuideModal();
    guideModal.hidden = false;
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
    if (s === null) syncTip();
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
    const frag: HTMLElement[] = [];
    for (let i = 0; i < game.count; i++) {
      const ch = CHAPTERS.find((c) => c.from === i + 1);
      if (ch) {
        const hdr = document.createElement('div');
        hdr.className = 'chapter';
        hdr.textContent = ch.title;
        frag.push(hdr);
      }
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
      frag.push(b);
    }
    grid.replaceChildren(...frag);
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
  tipEl.addEventListener('pointerdown', (e) => e.stopPropagation());
  tipEl.addEventListener('click', () => {
    game.synth.uiTap();
    dismissTip();
  });
  $('#play').addEventListener('click', () => {
    game.synth.uiSelect();
    if (game.isDaily) game.load(game.current);
    show(null);
  });
  dailyBtn.addEventListener('click', () => {
    game.synth.uiSelect();
    startDaily();
  });
  $('#guide-btn').addEventListener('click', () => {
    game.synth.uiTap();
    openGuide();
  });
  $('#guide-close').addEventListener('click', () => {
    game.synth.uiTap();
    guideModal.hidden = true;
    syncPause();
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
  // Toque fora do painel fecha o mini menu ou guia (sem girar peça por baixo).
  window.addEventListener(
    'pointerdown',
    (e) => {
      const t = e.target as Node;
      if ((t as Element).closest?.('.panel') || menuBtn.contains(t)) return;
      if (!mini.hidden) {
        setMini(false);
        e.stopPropagation();
        e.preventDefault();
      } else if (!guideModal.hidden) {
        guideModal.hidden = true;
        syncPause();
        e.stopPropagation();
        e.preventDefault();
      }
    },
    { capture: true },
  );

  renderSymbols();
  show(startOnHome ? 'home' : null);

  return {
    toggleMini: () => {
      if (screen !== null) return;
      if (!guideModal.hidden || !dailyWin.hidden || !complete.hidden) {
        closeModals();
        syncPause();
        return;
      }
      setMini(Boolean(mini.hidden));
    },
    openGuide,
    startDaily,
    syncTip,
    isOverlayOpen: () => screen !== null || !mini.hidden || !guideModal.hidden || !dailyWin.hidden || !complete.hidden,
  };
}
