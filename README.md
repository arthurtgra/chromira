# Chromira

Puzzle de luz para celular: toque nos espelhos para girá-los e nos filtros para trocar a cor que passa,
até cada alvo receber a cor certa.

Peças: emissor, espelho (2 estados), meio espelho (divisor de feixe: reflete e deixa passar ao mesmo tempo),
espelho de cor (dicroico: reflete só a sua cor), filtro (vermelho/verde/azul), prisma (abre a luz branca e junta
três cores em branco), trilho, parede, alvo (pode exigir cor combinada). Depois da fase 100: portal, sensor/porta,
sombra, ímã, lente que funde, cristal, diodo, lente gravitacional, espelho automático, fibra e carga.

Fases 1–19 feitas à mão. 20–100 montadas por `scripts/design-levels.ts`, em capítulos (mistura, prisma abrindo,
filtros, três cores virando branco, espelho de cor, meio espelho, trilhos, abrir e juntar, final). A primeira
fase de cada peça ou ideia nova mostra uma apresentação (`src/intro.ts`): a peça em destaque, um toque
fantasma mexendo nela e uma frase.

Dificuldade (`src/core/difficulty.ts`): cada fase vira uma linha de uma matriz de características — toques
mínimos, tamanho da busca, peças usadas e distratoras, prismas abrindo/juntando/atravessados, filtros, espelhos
de cor, meios espelhos, trilhos, alvos misturados, cruzamentos, profundidade do caminho, pistas falsas (giros
errados que levam a luz a outra peça) e o esforço de um jogador que mexe "no olho" — e a nota é a soma
ponderada (`WEIGHTS`). Os marcadores no topo (1–5) saem dessa nota.

TypeScript + Vite + Canvas 2D, sem engine. Som sintetizado (Web Audio). PWA instalável e offline.

## Rodar

```bash
npm install
npm run dev            # abre em http://localhost:5173 e expõe na rede (celular: http://192.168.x.x:5173)
npm test               # Vitest em watch
npm run build          # tsc + bundle em dist/
npm run check-levels   # solver em todas as fases; falha se alguma não tiver solução
npm run design-levels -- 20-100   # monta essas fases numa parte (dá para rodar faixas em paralelo)
npm run design-levels -- merge    # grava as partes em levels.json e recalcula os marcadores
npm run intros         # recalcula em que fase cada peça nova é apresentada (src/levels/intros.json)
npm run icons          # regenera public/icon-*.png
```

Se o celular não abrir o endereço, libere a porta 5173 no firewall do Windows.
Os scripts rodam TypeScript direto no Node (>= 23.6).

## Editor de fases (modo desenvolvedor)

Com o modo Developer ligado (menu → Developer → senha), o lápis na barra de baixo abre o editor da fase atual:

- **Mover / girar** (padrão): arraste uma peça para outra célula vazia (a luz acompanha); toque para girar
  (espelho, divisor, dicroico, lançador), trocar a cor do filtro ou do alvo. Soltar fora da grade apaga.
- **Lançador, espelho, meio espelho, filtro, prisma, espelho de cor, parede, alvo**: toque numa célula vazia para adicionar.
- **Cor**: toque num lançador, alvo, dicroico ou filtro para trocar a cor. **Apagar**: toque para remover.
- A fase começa exatamente como aparece no editor (as rotações viram o `start`).
- **Save** guarda a fase no aparelho (vale no modo normal também) e a publica em `src/levels/edits.json`:
  - no `npm run dev` (PC ou celular na rede), direto no arquivo;
  - no site (GitHub Pages), por um commit na `main` pela API do GitHub, que dispara o deploy (~1 min).
    Precisa de um token no painel Developer: GitHub → Settings → Developer settings → Fine-grained tokens,
    só o repositório `chromira`, permissão **Contents: Read and write**. O token fica só no aparelho.
  - Fase sem solução (ou que já começa resolvida) fica só no aparelho: o deploy roda `check-levels` e falharia.
- Ao colar o token, as fases que tinham ficado só no aparelho são publicadas automaticamente.
- **Revert** volta a fase para a versão gerada (também publica). **Done** sai do editor.

Como o celular faz commits na `main`, rode `git pull` antes de mexer no código no PC.

`edits.json` substitui a fase na mesma posição (número da fase), por cima de `levels.json`, e o
`check-levels` também usa as edições. O `design-levels` apaga a edição das posições que ele refaz.

Atalhos de URL: `?level=12` abre direto numa fase; `?debug=1` mostra coordenadas e FPS.

## Estrutura

```
src/core/       regras puras, sem DOM (types, trace, solver, difficulty, generate) + testes
src/render/     layout, draw (grade, peças, feixes), fx (partículas, pulsos, flash)
src/audio/      synth: click, note(i), chord
src/levels/     levels.json (todas), edits.json (editor), intros.json (apresentações)
scripts/        design-levels + levelgen (gerador), intros, check-levels
src/config.ts   todos os números de sensação — ajuste aqui à mão
src/game.ts     estado, animação, transições
```

`src/core/types.ts` é o contrato central: não deixe modelo pequeno alterá-lo.
Ideias fora do MVP ficam em `IDEAS.md`.
