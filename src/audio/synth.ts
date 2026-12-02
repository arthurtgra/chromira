import { CONFIG } from '../config.ts';

const A = CONFIG.audio;

// Sons sintetizados com Web Audio. O AudioContext só nasce no primeiro toque (regra do navegador).
export class Synth {
  private _muted = false;
  private musicWanted = false;
  private music: { gain: GainNode; timer: number; nextChord: number; nextNote: number; chord: number } | null = null;
  private ctx: AudioContext | null = null;
  private noise: AudioBuffer | null = null;
  private echo: AudioNode | null = null;
  private lastTone = -1;
  private bus: AudioNode | null = null; // entrada do master: suaviza e manda para a reverberação

  unlock(): void {
    if (!this.ctx) {
      // Safari iOS: sem isso a chave de silencioso corta todo o Web Audio.
      const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
      if (session) session.type = 'playback';
      this.ctx = new AudioContext();
      const len = Math.ceil((this.ctx.sampleRate * A.clickMs) / 1000);
      this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = this.noise.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
      this.bus = this.makeBus(this.ctx);
      this.echo = this.makeEcho(this.ctx);
    }
    if (this.musicWanted && !this.music) this.startMusic();
    if (this.ctx.state !== 'running') {
      void this.ctx.resume().catch(() => {});
      // iOS só libera o áudio depois de tocar algo dentro do gesto.
      const src = this.ctx.createBufferSource();
      src.buffer = this.ctx.createBuffer(1, 1, this.ctx.sampleRate);
      src.connect(this.ctx.destination);
      src.start();
    }
  }

  // Eco curto com realimentação: dá ar e cauda aos sons de toque.
  // Master: passa-baixa suave (tira o brilho áspero) + reverberação de sala sintética em paralelo
  // + compressor leve no fim para os acordes não estourarem.
  private makeBus(ctx: AudioContext): AudioNode {
    const R = A.reverb;
    const input = ctx.createGain();
    const soft = ctx.createBiquadFilter();
    soft.type = 'lowpass';
    soft.frequency.value = A.softHz;
    soft.Q.value = 0.5;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -18;
    comp.ratio.value = 3;
    comp.attack.value = 0.005;
    comp.release.value = 0.2;
    input.connect(soft);
    soft.connect(comp);

    const len = Math.floor(ctx.sampleRate * R.seconds);
    const ir = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = ir.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        const t = i / len;
        // Ruído decaindo, com início suave (pré-delay) para a cauda não embolar o ataque.
        data[i] = (Math.random() * 2 - 1) * (1 - t) ** R.decay * Math.min(1, i / (ctx.sampleRate * 0.012));
      }
    }
    const conv = ctx.createConvolver();
    conv.buffer = ir;
    const wet = ctx.createGain();
    wet.gain.value = R.wet;
    const dark = ctx.createBiquadFilter();
    dark.type = 'lowpass';
    dark.frequency.value = R.toneHz;
    soft.connect(conv).connect(dark).connect(wet).connect(comp);
    comp.connect(ctx.destination);
    return input;
  }

  private makeEcho(ctx: AudioContext): AudioNode {
    const input = ctx.createGain();
    const delay = ctx.createDelay(1);
    delay.delayTime.value = A.echo.delayMs / 1000;
    const fb = ctx.createGain();
    fb.gain.value = A.echo.feedback;
    const damp = ctx.createBiquadFilter();
    damp.type = 'lowpass';
    damp.frequency.value = 3000;
    const wet = ctx.createGain();
    wet.gain.value = A.echo.wet;
    input.connect(delay).connect(damp).connect(fb).connect(delay);
    damp.connect(wet).connect(this.bus!);
    return input;
  }

  get muted(): boolean {
    return this._muted;
  }

  set muted(m: boolean) {
    this._muted = m;
    if (this.music && this.ctx) this.music.gain.gain.setTargetAtTime(m ? 0 : A.music.volume, this.ctx.currentTime, 0.2);
  }

  // Sino zen: seno com um harmônico fraco, ataque macio e cauda longa na reverberação.
  private bell(freq: number, at: number, vol: number, ms: number, out?: AudioNode): void {
    const ctx = this.ctx;
    if (!ctx || !this.bus) return;
    const t0 = ctx.currentTime + at / 1000;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(vol, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + ms / 1000);
    g.connect(out ?? this.bus);
    for (const [mul, v] of [[1, 1], [2.01, 0.18], [3, 0.05]] as const) {
      const o = ctx.createOscillator();
      o.frequency.value = freq * mul;
      const og = ctx.createGain();
      og.gain.value = v;
      o.connect(og).connect(g);
      o.start(t0);
      o.stop(t0 + ms / 1000 + 0.05);
    }
  }

  // Suspende/retoma o AudioContext quando a aba/app fica oculto no celular.
  setSuspended(hidden: boolean): void {
    const ctx = this.ctx;
    if (!ctx) return;
    if (hidden) {
      if (ctx.state === 'running') void ctx.suspend().catch(() => {});
    } else if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
  }

  // Botões do menu: um sino suave.
  uiTap(): void {
    if (!this.ready()) return;
    this.bell(A.ui.tapHz, 0, A.volume * A.ui.volume, A.ui.ms);
  }

  // Escolher fase / jogar: duas notas subindo.
  uiSelect(): void {
    if (!this.ready()) return;
    const [a, b] = A.ui.selectHz;
    this.bell(a, 0, A.volume * A.ui.volume, A.ui.ms);
    this.bell(b, A.ui.stepMs, A.volume * A.ui.volume, A.ui.ms * 1.4);
  }

  // Música do menu: pedido fica guardado até o áudio ser liberado pelo primeiro toque.
  setMusic(on: boolean): void {
    this.musicWanted = on;
    if (on && !this.music && this.ctx) this.startMusic();
    if (!on && this.music) this.stopMusic();
  }

  private startMusic(): void {
    const ctx = this.ctx;
    if (!ctx || !this.bus) return;
    const M = A.music;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, ctx.currentTime);
    gain.gain.linearRampToValueAtTime(this._muted ? 0 : M.volume, ctx.currentTime + M.fadeInMs / 1000);
    gain.connect(this.bus);
    const m = { gain, timer: 0, nextChord: ctx.currentTime + 0.1, nextNote: ctx.currentTime + 1.5, chord: 0 };
    // Agenda com folga de 1 s à frente; o setInterval só precisa acordar de vez em quando.
    const tick = (): void => {
      if (ctx.state !== 'running') return;
      const now = ctx.currentTime;
      while (m.nextChord < now + 1) {
        const chord = M.chords[m.chord % M.chords.length]!;
        for (const f of chord) this.pad(f, m.nextChord, M.chordMs / 1000, gain);
        m.chord++;
        m.nextChord += M.chordMs / 1000;
      }
      while (m.nextNote < now + 1) {
        if (Math.random() < M.noteChance) {
          const f = M.melody[Math.floor(Math.random() * M.melody.length)]!;
          this.bell(f, (m.nextNote - now) * 1000, M.noteVolume, M.noteMs, gain);
        }
        m.nextNote += M.noteGapMs[0] / 1000 + (Math.random() * (M.noteGapMs[1] - M.noteGapMs[0])) / 1000;
      }
    };
    tick();
    m.timer = window.setInterval(tick, 250);
    this.music = m;
  }

  private stopMusic(): void {
    const m = this.music;
    const ctx = this.ctx;
    if (!m || !ctx) return;
    this.music = null;
    window.clearInterval(m.timer);
    m.gain.gain.cancelScheduledValues(ctx.currentTime);
    m.gain.gain.setTargetAtTime(0, ctx.currentTime, A.music.fadeOutMs / 3000);
    window.setTimeout(() => m.gain.disconnect(), A.music.fadeOutMs + 4000);
  }

  // Nota de pad: dois senos levemente desafinados, entrada e saída bem lentas.
  private pad(freq: number, t0: number, dur: number, out: AudioNode): void {
    const ctx = this.ctx!;
    const M = A.music;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(M.padVolume, t0 + M.padAttackMs / 1000);
    g.gain.setValueAtTime(M.padVolume, t0 + dur);
    g.gain.linearRampToValueAtTime(0, t0 + dur + M.padReleaseMs / 1000);
    g.connect(out);
    for (const det of [-4, 4]) {
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.value = freq;
      o.detune.value = det;
      o.connect(g);
      o.start(t0);
      o.stop(t0 + dur + M.padReleaseMs / 1000 + 0.05);
    }
  }

  private ready(): AudioContext | null {
    return this._muted || !this.ctx ? null : this.ctx;
  }

  click(hz: number = A.clickFilterHz): void {
    const ctx = this.ready();
    if (!ctx || !this.noise) return;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = hz;
    const gain = ctx.createGain();
    gain.gain.value = A.volume * 1.5;
    src.connect(filter).connect(gain).connect(this.bus!);
    src.start();
  }

  // Girar espelho/filtro: tim de vidro.
  turn(filter = false): void {
    const ctx = this.ready();
    if (!ctx || !this.noise || !this.echo) return;
    const T = A.turn;
    const t0 = ctx.currentTime;
    const n = T.glassHz.length;
    let pick = Math.floor(Math.random() * (this.lastTone < 0 ? n : n - 1));
    if (this.lastTone >= 0 && pick >= this.lastTone) pick++; // nunca o mesmo tom duas vezes seguidas
    this.lastTone = pick;
    const base = T.glassHz[pick]! * (filter ? T.filterMul : 1) * (1 + (Math.random() * 2 - 1) * T.detune);

    const out = ctx.createGain();
    out.gain.value = A.volume * T.volume;
    out.connect(this.bus!);
    out.connect(this.echo);

    const tick = ctx.createBufferSource();
    tick.buffer = this.noise;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 5000;
    const tg = ctx.createGain();
    tg.gain.setValueAtTime(T.tickVolume, t0);
    tg.gain.exponentialRampToValueAtTime(0.0001, t0 + T.tickMs / 1000);
    tick.connect(hp).connect(tg).connect(out);
    tick.start(t0);
    tick.stop(t0 + T.tickMs / 1000 + 0.01);

    for (const [ratio, vol, ms] of T.partials) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = base * ratio;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t0);
      g.gain.linearRampToValueAtTime(vol, t0 + T.attackMs / 1000);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + ms / 1000);
      osc.connect(g).connect(out);
      osc.start(t0);
      osc.stop(t0 + ms / 1000 + 0.02);
    }
  }

  private tone(freq: number, ms: number, vol: number, at = 0, type: OscillatorType = 'sine'): void {
    const ctx = this.ready();
    if (!ctx) return;
    const t0 = ctx.currentTime + at / 1000;
    const dur = ms / 1000;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.value = freq;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, t0);
    gain.gain.linearRampToValueAtTime(vol, t0 + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(gain).connect(this.bus!);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  private freq(i: number): number {
    const n = A.scale.length;
    return A.scale[((i % n) + n) % n]! * 2 ** Math.floor(i / n);
  }

  // i-ésimo grau da escala pentatônica; cada alvo aceso sobe um grau.
  note(i: number): void {
    this.tone(this.freq(i), A.noteMs, A.volume, 0, 'triangle');
  }

  down(): void {
    const ctx = this.ready();
    if (!ctx) return;
    const t0 = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.frequency.setValueAtTime(this.freq(2), t0);
    osc.frequency.exponentialRampToValueAtTime(this.freq(-2), t0 + A.downMs / 1000);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(A.volume * A.downVolume, t0);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + A.downMs / 1000);
    osc.connect(gain).connect(this.bus!);
    osc.start(t0);
    osc.stop(t0 + A.downMs / 1000 + 0.02);
  }

  // Luz atravessando o prisma: o mesmo vidro do giro das peças, só que um vidro grande e ressonante.
  // Primeiro uma tigela grave (luz branca) soa no centro; logo depois três taças nas notas do jogo
  // (lá, dó, mi) batem em sequência, vermelho à esquerda, verde no meio, azul à direita: a luz se dividindo.
  // Cada parcial é um par de senos levemente desafinados: o batimento entre eles faz o som "cantar" e
  // pulsar enquanto ressoa, como uma tigela tibetana. Tudo vai para o eco do jogo e para o espaço longo.
  prism(): void {
    const ctx = this.ready();
    if (!ctx || !this.echo) return;
    const P = A.prism;
    const t0 = ctx.currentTime;
    const out = ctx.createGain();
    out.gain.value = A.volume * P.volume;
    out.connect(this.bus!);
    out.connect(this.echo);
    out.connect(this.space(ctx, t0, t0 + P.ms / 1000, this.bus!));
    this.prismVoice(ctx, out, t0);
  }

  // Luz entrando no prisma pelos três lados e saindo branca: o mesmo som, gravado uma vez em memória
  // e tocado de trás para frente (o eco vira um sopro que cresce até o golpe da tigela).
  prismIn(): void {
    const ctx = this.ready();
    if (!ctx || !this.echo) return;
    this.reversed ??= this.renderReversed(ctx.sampleRate).catch(() => null);
    void this.reversed.then((buf) => {
      const c = this.ready();
      if (!c || !buf || !this.echo) return;
      const src = c.createBufferSource();
      src.buffer = buf;
      const g = c.createGain();
      g.gain.value = A.volume * A.prismIn.volume;
      src.connect(g);
      g.connect(this.bus!);
      g.connect(this.echo);
      src.start();
    });
  }

  private reversed: Promise<AudioBuffer | null> | null = null;

  private async renderReversed(rate: number): Promise<AudioBuffer> {
    const R = A.prismIn;
    const len = Math.ceil((rate * R.ms) / 1000);
    const off = new OfflineAudioContext(2, len, rate);
    const out = off.createGain();
    out.connect(off.destination);
    out.connect(this.space(off, 0, A.prism.ms / 1000, off.destination));
    this.prismVoice(off, out, 0);
    const buf = await off.startRendering();
    const fade = Math.ceil((rate * R.fadeInMs) / 1000);
    for (let ch = 0; ch < buf.numberOfChannels; ch++) {
      const d = buf.getChannelData(ch);
      d.reverse();
      for (let i = 0; i < fade && i < d.length; i++) d[i]! *= i / fade; // começa do silêncio, sem estalo
    }
    return buf;
  }

  private prismVoice(ctx: BaseAudioContext, out: AudioNode, t0: number): void {
    const P = A.prism;
    const bowl = (hz: number, at: number, x: number, vol: number): void => {
      const pan = ctx.createStereoPanner?.();
      const dest: AudioNode = pan ?? out;
      if (pan) {
        pan.pan.value = x;
        pan.connect(out);
      }
      for (const [ratio, v, ms] of P.partials) {
        for (const side of [-1, 1]) {
          const o = ctx.createOscillator();
          o.frequency.value = hz * ratio + (side * P.beatHz * ratio) / 2;
          const g = ctx.createGain();
          const stopAt = at + (ms * P.ring) / 1000;
          g.gain.setValueAtTime(0, t0);
          g.gain.setValueAtTime(0, at);
          g.gain.linearRampToValueAtTime((vol * v) / 2, at + P.attackMs / 1000);
          g.gain.exponentialRampToValueAtTime(0.0001, stopAt);
          o.connect(g).connect(dest);
          o.start(t0);
          o.stop(stopAt + 0.05);
        }
      }
    };

    bowl(P.rootHz, t0, 0, P.rootVolume);
    P.notes.forEach((hz, k) => {
      const x = (k - (P.notes.length - 1) / 2) * P.pan;
      bowl(hz, t0 + (P.splitMs + k * P.stepMs) / 1000, x, P.noteVolume);
    });
  }

  // Espaço do prisma: eco pingue-pongue longo, escurecendo a cada volta. Criado por som e desligado no fim.
  private space(ctx: BaseAudioContext, t0: number, end: number, dest: AudioNode): AudioNode {
    const S = A.prism.space;
    const input = ctx.createGain();
    const wet = ctx.createGain();
    wet.gain.value = S.wet;
    const merge = ctx.createChannelMerger(2);
    const dl = ctx.createDelay(2);
    const dr = ctx.createDelay(2);
    dl.delayTime.value = S.leftMs / 1000;
    dr.delayTime.value = S.rightMs / 1000;
    const fb = ctx.createGain();
    fb.gain.value = S.feedback;
    const dark = ctx.createBiquadFilter();
    dark.type = 'lowpass';
    dark.frequency.value = S.toneHz;
    input.connect(dl);
    dl.connect(dr);
    dl.connect(merge, 0, 0);
    dr.connect(merge, 0, 1);
    dr.connect(dark).connect(fb).connect(dl);
    merge.connect(wet).connect(dest);
    const off = end + S.tailMs / 1000;
    wet.gain.setValueAtTime(S.wet, off - 0.3);
    wet.gain.linearRampToValueAtTime(0, off);
    window.setTimeout(() => {
      input.disconnect();
      fb.disconnect();
      wet.disconnect();
    }, (off - t0) * 1000 + 100);
    return input;
  }

  // Trocar a cor do filtro: roda de filtros de lente girando até o próximo encaixe. Dois cliques
  // mecânicos curtos (a trava saindo e entrando) e, por baixo, um tom abafado e curto da nova cor,
  // sem deslizar a nota. Nada de vidro (é o som do espelho).
  filter(color: number): void {
    const ctx = this.ready();
    if (!ctx) return;
    const F = A.filter;
    const t0 = ctx.currentTime;
    const out = ctx.createGain();
    out.gain.value = A.volume * F.volume;
    out.connect(this.bus!);

    F.clicks.forEach(([atMs, hz, vol]) => {
      const t = t0 + atMs / 1000;
      const src = ctx.createBufferSource();
      src.buffer = this.whooshNoise(ctx);
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = hz;
      bp.Q.value = F.clickQ;
      const g = ctx.createGain();
      g.gain.setValueAtTime(vol, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + F.clickMs / 1000);
      src.connect(bp).connect(g).connect(out);
      src.start(t);
      src.stop(t + F.clickMs / 1000 + 0.01);
    });

    const t = t0 + F.toneAtMs / 1000;
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.value = F.hz[color] ?? F.hz[0]!;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = F.toneLowpassHz;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(F.toneVolume, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + F.toneMs / 1000);
    osc.connect(lp).connect(g).connect(out);
    osc.start(t);
    osc.stop(t + F.toneMs / 1000 + 0.02);
  }

  private longNoise: AudioBuffer | null = null;
  private whooshNoise(ctx: AudioContext): AudioBuffer {
    if (!this.longNoise) {
      const len = Math.ceil(ctx.sampleRate * 2);
      this.longNoise = ctx.createBuffer(1, len, ctx.sampleRate);
      const d = this.longNoise.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    }
    return this.longNoise;
  }

  // Porta aberta por um sensor: dois sinos agudos curtos e leves.
  gateOpen(): void {
    if (!this.ready()) return;
    this.bell(this.freq(5), 0, A.volume * 0.45, 420);
    this.bell(this.freq(7), 65, A.volume * 0.4, 520);
  }

  // Anti-alvo atingido: pulso grave e abafado de alerta.
  darkHit(): void {
    const ctx = this.ready();
    if (!ctx) return;
    const t0 = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(140, t0);
    osc.frequency.exponentialRampToValueAtTime(82, t0 + 0.16);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 420;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.linearRampToValueAtTime(A.volume * 0.55, t0 + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.18);
    osc.connect(lp).connect(gain).connect(this.bus!);
    osc.start(t0);
    osc.stop(t0 + 0.2);
  }

  chord(big = false): void {
    const ms = big ? A.bigChordMs : A.chordMs;
    const steps = big ? [0, 2, 4, 5, 7, 10] : [0, 2, 4, 5];
    steps.forEach((s, k) => this.tone(this.freq(s), ms, A.volume * 0.7, k * A.arpStepMs, 'triangle'));
  }
}
