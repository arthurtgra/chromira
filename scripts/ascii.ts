import { placeCells, isPiece } from '../src/core/trace.ts';
import type { Level, Rots } from '../src/core/types.ts';
const BS = String.fromCharCode(92);
const col = (c:number)=> 'xRGYBMCW'[c];
const arrow:any = {N:'^',E:'>',S:'v',W:'<'};
// Desenho em texto (para conferir no terminal).
export function ascii(lv: Level, rots: Rots): string {
  const placed = placeCells(lv, rots);
  const g = Array.from({length:lv.h},()=>Array(lv.w).fill(' .'));
  let p=0;
  for (const c of placed as any[]) {
    const r = isPiece(c)? rots[p++]:0;
    let s='';
    switch(c.t){
      case 'emitter': s=col(c.color)+arrow[c.dir]; break;
      case 'mirror': s=(c.rail?'r':' ')+((r%2)?BS:'/'); break;
      case 'splitter': s='s'+((r%2)?BS:'/'); break;
      case 'dichroic': s=col(c.color).toLowerCase()+((r%2)?BS:'/'); break;
      case 'filter': s='f'+'RGB'[r]; break;
      case 'target': s='T'+col(c.color); break;
      case 'prism': s=c.rail?'rP':' P'; break;
      case 'wall': s='##'; break;
      default: s=c.t.slice(0,2);
    }
    g[c.y][c.x]=s;
  }
  return g.map(r=>r.join(' ')).join('\n');
}
