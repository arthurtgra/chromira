const KEY = 'prisma.save.v1';
const DAILY_KEY = 'chromira.daily.v1';

export interface Save {
  level: number; // fase atual (índice)
  muted: boolean;
  done: number[]; // índices das fases concluídas
  symbols: boolean; // marcadores R/G/B para acessibilidade (daltonismo)
}

export interface DailyEntry {
  moves: number;
  par: number;
}

export type DailyStore = Record<string, DailyEntry>; // chave = YYYY-MM-DD

export function loadSave(): Save {
  try {
    const raw = localStorage.getItem(KEY);
    const s = raw ? (JSON.parse(raw) as Partial<Save>) : {};
    const level = Number.isInteger(s.level) ? s.level! : 0;
    const done = Array.isArray(s.done) ? s.done.filter(Number.isInteger) : [];
    // Saves antigos não tinham 'done': tudo antes da fase atual conta como concluído.
    if (!Array.isArray(s.done)) for (let i = 0; i < level; i++) done.push(i);
    return { level, muted: s.muted === true, done, symbols: s.symbols === true };
  } catch {
    return { level: 0, muted: false, done: [], symbols: false };
  }
}

export function writeSave(s: Save): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    // modo privado / armazenamento bloqueado: o jogo segue sem salvar
  }
}

export function loadDaily(): DailyStore {
  try {
    const raw = localStorage.getItem(DAILY_KEY);
    return raw ? (JSON.parse(raw) as DailyStore) : {};
  } catch {
    return {};
  }
}

export function writeDaily(date: string, entry: DailyEntry): void {
  try {
    const store = loadDaily();
    const prev = store[date];
    // Guarda o menor número de toques do dia.
    if (!prev || entry.moves < prev.moves) {
      store[date] = entry;
      localStorage.setItem(DAILY_KEY, JSON.stringify(store));
    }
  } catch {
    // armazenamento bloqueado
  }
}
