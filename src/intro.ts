// Apresentação de cada peça ou ideia nova, na primeira fase em que ela aparece: a peça fica em destaque (o
// resto escurece), um toque fantasma mostra o que acontece ao mexer nela e uma frase curta explica. Some no
// primeiro toque e não volta (fica salvo no aparelho).
import introsJson from './levels/intros.json';

export interface Intro {
  id: string;
  title: string;
  text: string;
  demo: 'tap' | 'drag' | 'look'; // tap/drag: o jogo mostra o toque fantasma e a peça mexendo
}

export const INTROS: Record<string, Intro> = {
  mirror: { id: 'mirror', title: 'Mirror', text: 'Tap to turn it. Lead the light to the ring of its color.', demo: 'tap' },
  mix: { id: 'mix', title: 'Mixing', text: 'Light adds up: red and green make yellow, all three make white.', demo: 'look' },
  prism: { id: 'prism', title: 'Prism', text: 'White light opens into red, green and blue. One color passes straight.', demo: 'look' },
  filter: { id: 'filter', title: 'Filter', text: 'Tap to choose the one color that gets through.', demo: 'tap' },
  rail: { id: 'rail', title: 'Rail', text: 'Drag the piece along its track.', demo: 'drag' },
  splitter: { id: 'splitter', title: 'Half Mirror', text: 'Reflects half of the light and lets the other half through.', demo: 'tap' },
  dichroic: { id: 'dichroic', title: 'Color Mirror', text: 'Reflects only its own color. Every other color passes.', demo: 'tap' },
  combine: { id: 'combine', title: 'Recombine', text: 'Red, green and blue entering a prism from three sides leave as white.', demo: 'look' },
  link: { id: 'link', title: 'Linked', text: 'Pieces joined by a thread turn together.', demo: 'tap' },
  portal: { id: 'portal', title: 'Portal', text: 'Light entering one portal leaves the other, same direction.', demo: 'look' },
  sensor: { id: 'sensor', title: 'Sensor', text: 'Light the sensor with its color to open its gate.', demo: 'look' },
  dark: { id: 'dark', title: 'Shadow', text: 'Keep its color away. Other colors pass.', demo: 'look' },
  bender: { id: 'bender', title: 'Bender', text: 'Turns light to one side, from any direction. Tap to flip.', demo: 'tap' },
  combiner: { id: 'combiner', title: 'Fuser', text: 'Every beam that enters leaves together, colors added. Tap to aim.', demo: 'tap' },
  shifter: { id: 'shifter', title: 'Crystal', text: 'Shifts the color: red to green, green to blue, blue to red.', demo: 'look' },
  diode: { id: 'diode', title: 'Diode', text: 'Light passes one way only.', demo: 'look' },
  well: { id: 'well', title: 'Gravity Lens', text: 'Light grazing it bends toward it.', demo: 'look' },
  auto: { id: 'auto', title: 'Auto Mirror', text: 'Turns on its own. Be ready when it does.', demo: 'look' },
  fiber: { id: 'fiber', title: 'Fiber', text: 'Light entering the mouth comes out at the other end.', demo: 'look' },
  charge: { id: 'charge', title: 'Charge', text: 'Keep this ring lit until it fills.', demo: 'look' },
};

// Fase (número) → ideia nova e a célula que ela destaca (índice em level.cells). Gerado por
// scripts/intros.ts a partir da primeira aparição de cada ideia.
const BY_LEVEL = introsJson as Record<string, { id: string; cell: number }>;

export function introFor(levelNumber: number): { intro: Intro; cell: number } | null {
  const e = BY_LEVEL[String(levelNumber)];
  const intro = e && INTROS[e.id];
  return intro ? { intro, cell: e.cell } : null;
}

const KEY = 'chromira.intro.v2'; // v2: fases reordenadas por elemento, apresentações voltam

function seen(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(KEY) ?? '[]') as string[]);
  } catch {
    return new Set();
  }
}

export const introSeen = (id: string): boolean => seen().has(id);

export function markIntroSeen(id: string): void {
  const s = seen();
  s.add(id);
  try {
    localStorage.setItem(KEY, JSON.stringify([...s]));
  } catch {
    // armazenamento bloqueado: a apresentação volta na próxima vez
  }
}
