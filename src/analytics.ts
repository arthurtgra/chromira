import type { PostHog } from 'posthog-js';
import type { Game } from './game.ts';

// Chave pública do projeto PostHog (phc_...), vinda do build. Sem chave (dev local) nada é enviado.
const KEY = import.meta.env.VITE_POSTHOG_KEY as string | undefined;
const HOST = (import.meta.env.VITE_POSTHOG_HOST as string | undefined) || 'https://us.i.posthog.com';

let ph: PostHog | null = null;
const queue: [string, Record<string, unknown> | undefined][] = [];

// Modo desenvolvedor não entra nas métricas: são jogadas de teste.
export function setupAnalytics(game: Game, dev: boolean): void {
  if (!KEY || dev || import.meta.env.DEV) return;
  // Carregado à parte, depois do jogo: não atrasa a abertura.
  void import('posthog-js').then(({ default: posthog }) => {
    posthog.init(KEY, {
      api_host: HOST,
      person_profiles: 'identified_only',
      autocapture: false,
      capture_pageview: true,
      capture_pageleave: true,
      persistence: 'localStorage',
    });
    ph = posthog;
    for (const [e, p] of queue.splice(0)) posthog.capture(e, p);
  });

  let startedAt = performance.now();
  let hints = 0;
  let undos = 0;
  let resets = 0;
  const level = (): Record<string, number> => ({
    level: game.current + 1,
    level_id: game.levelId,
    difficulty: game.difficulty(game.current),
  });

  const prevLoad = game.onLoad;
  game.onLoad = () => {
    prevLoad?.();
    startedAt = performance.now();
    hints = undos = resets = 0;
    track('level_start', level());
  };
  const prevWin = game.onWin;
  game.onWin = () => {
    prevWin?.();
    track('level_complete', {
      ...level(),
      seconds: Math.round((performance.now() - startedAt) / 1000),
      moves: game.moveCount,
      hints,
      undos,
      resets,
    });
  };
  window.addEventListener('pagehide', () => {
    if (game.won) return;
    track('level_abandon', { ...level(), seconds: Math.round((performance.now() - startedAt) / 1000), moves: game.moveCount });
  });

  countAction = (a) => {
    if (a === 'hint') hints++;
    else if (a === 'undo') undos++;
    else resets++;
    track(`level_${a}`, level());
  };
  track('level_start', level()); // a fase aberta ao carregar o jogo
}

let countAction: (a: 'hint' | 'undo' | 'reset') => void = () => {};

export function trackAction(a: 'hint' | 'undo' | 'reset'): void {
  countAction(a);
}

export function track(event: string, props?: Record<string, unknown>): void {
  if (ph) ph.capture(event, props);
  else if (KEY) queue.push([event, props]);
}
