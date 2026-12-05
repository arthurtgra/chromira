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
      // O jogo é um canvas: sem isto a gravação mostra só a página vazia. Poucos quadros e
      // resolução reduzida para não pesar no celular.
      session_recording: {
        captureCanvas: { recordCanvas: true, canvasFps: 4, canvasQuality: '0.4' },
        canvasCapture: { resolutionScale: 0.5 },
      },
    });
    ph = posthog;
    for (const [e, p] of queue.splice(0)) posthog.capture(e, p);
  });

  // Um evento por fase jogada, com o número no nome: "Level 12 complete" ou "Level 12 left".
  let startedAt = performance.now();
  let ended = false;
  let hints = 0;
  let undos = 0;
  let resets = 0;
  const end = (outcome: 'complete' | 'left', beacon = false): void => {
    if (ended) return;
    const seconds = Math.round((performance.now() - startedAt) / 1000);
    // Só passou pela fase (setas, menu) sem jogar: não conta.
    if (outcome === 'left' && game.moveCount === 0 && hints === 0 && seconds < 5) return;
    ended = true;
    const n = game.current + 1;
    track(
      `Level ${n} ${outcome}`,
      {
        level: n,
        level_id: game.levelId,
        outcome,
        difficulty: game.difficulty(game.current),
        seconds,
        moves: game.moveCount,
        hints,
        undos,
        resets,
      },
      beacon,
    );
  };

  game.onLeave = () => end('left');
  const prevLoad = game.onLoad;
  game.onLoad = () => {
    prevLoad?.();
    startedAt = performance.now();
    ended = false;
    hints = undos = resets = 0;
  };
  const prevWin = game.onWin;
  game.onWin = () => {
    prevWin?.();
    end('complete');
  };
  window.addEventListener('pagehide', () => end('left', true));

  countAction = (a) => {
    if (a === 'hint') hints++;
    else if (a === 'undo') undos++;
    else resets++;
  };
}

let countAction: (a: 'hint' | 'undo' | 'reset') => void = () => {};

export function trackAction(a: 'hint' | 'undo' | 'reset'): void {
  countAction(a);
}

export function track(event: string, props?: Record<string, unknown>, beacon = false): void {
  if (ph) ph.capture(event, props, beacon ? { transport: 'sendBeacon' } : undefined);
  else if (KEY) queue.push([event, props]);
}
