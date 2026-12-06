# Refino v3.1 do redesign (auditoria Hallmark)

Feito em 05/12/2026 sobre o app **0.1.33** (`main` em 82bc1c7) e sobre a direção final em
`docs/design/redesign/` (issues #27–#44). Não muda a direção aprovada: Cinema, vermelho só para ao
vivo, botão principal branco, Geist. Corrige o que, no app já implementado e no `.fig`, parece
gerado por máquina ou está quebrado.

Ferramentas usadas:

- **[Hallmark](https://github.com/Nutlope/hallmark)** é o método principal. Passos `audit` e
  `polish`, regras de tela de app (escala fixa, acento contido, quatro estados por região de dados,
  oito estados por controle, movimento só para estado) e o `sloplint` sobre o CSS real.
- **[taste-skill](https://github.com/Leonxlnx/taste-skill)** só em parte: a camada de hover e
  toque (150/120/90 ms, imagem 1,02 em 600/400 ms) e, para a página do convite no navegador, a regra
  de no máximo duas ações. As regras de página de marketing dela não se aplicam a um app.

| Arquivo | O que é |
| --- | --- |
| `antes-e-depois.png` | Quatro telas do app atual, antes e depois do refino (capturas reais do harness). |
| `F4-sistema-v3.1.png` | Página do sistema v3.1: escala, rótulos, metadados, raios, estados, movimento. |
| `prototipo/refino.css` | **Protótipo**, não código do produto. Folha carregada por último só para gerar as capturas "depois". |
| `../redesign/tokens.json` / `tokens.css` | Valores v3.1 (fonte da verdade). |
| `../redesign/madscreen-direcao-final.fig` | Telas e fundamentos com o refino aplicado; página nova "Refino v3.1 — Hallmark (antes e depois)". |

## Leitura

- **Propósito.** Ver quem do servidor está ao vivo e assistir com um clique; compartilhar o próprio
  jogo sem atrapalhar a partida.
- **O que fica.** Preto profundo, imagem da live como fundo, miniatura 16:9 como unidade, vermelho
  só para ao vivo, branco para a ação, ferramentas do Estúdio (teste de conexão, mistura, saúde).
- **O que parece gerado.** Rótulos em caixa-alta com espaçamento (`AO VIVO NO SERVIDOR`, `CANAIS`,
  `PRÉVIA`) em todo lugar; pontinho vermelho antes de toda contagem; metadados colados com ponto médio
  (`3 ao vivo · 8 online`, `1080p · 60`); Geist Mono em tempo, contagem e porcentagem; onze tamanhos
  de texto; meios passos de espaço (6, 10, 14, 18); pílula em caixas que não são botões; cartão dentro
  de cartão em Conta; o cartão de convite competindo com a live em destaque.
- **O que está quebrado.** Desabilitado só com opacidade (18 lugares); nenhum estado pressionado;
  largura animada; `overflow-x: hidden` no `body` (quebra `sticky`); cores soltas fora dos tokens;
  miniatura sem prévia vira um retângulo vazio; dois "voltar" no modo assistir.

## Achados do `sloplint` (antes)

Rodado sobre o CSS e HTML do app 0.1.33: **56 FAIL, 288 REFLEX, 19 WARN**. Os REFLEX são quase todos
7b (preto e branco puros vindos dos tokens do Cinema, ver Exceções) e 24b (meios passos).

| Regra | Onde (exemplos) | Decisão |
| --- | --- | --- |
| 67 rótulo em caixa-alta com espaçamento | `viewer/shared/design-components.css:24` `.eyebrow`, `:104` `.role`, `:310` `.slot-label`, `:326` `.state`, `:379` `.playing`, `:470` `.or`; `viewer/shared/redesign.css:368` `.badge`, `:489` `.side-label`, `:656` `.badge.live` | Frase, 12 px, peso 600, sem `letter-spacing`. |
| 39a desabilitado só por opacidade | `viewer/shared/design-components.css:61` `.btn`, `:86`, `:93`, `:252`; `viewer/shared/tokens.css:81`, `:152`; `viewer/shared/redesign.css:29`, `:101`, `:148`, `:548`, `:595`; `apps/madscreen-app/src/views/picker.css:17`, `:50`, `:51`, `:77`; `apps/madscreen-app/src/styles.css:143` | Três canais: `disabled-fill`, `disabled-ink`, `cursor: not-allowed`, mais o atributo `disabled`. |
| 39a foco por borda e borda 1→2 px no erro | `viewer/shared/design-components.css:77`, `:78` | Contorno interno de 2 px (`outline-offset: -3px`); erro muda a cor da borda, não a largura. |
| 26b nenhum `:active` | todo o CSS | Toque: desce 1 px e encolhe a 0,985 em 90 ms; fundo `control-pressed` ou `accent-pressed`. |
| 10a largura animada | `viewer/shared/tokens.css:171` `.stage .volume`, `apps/madscreen-app/src/styles.css:195` `.update-bar > span` | `transform: scaleX()` com `transform-origin: left`. |
| 34 rolagem lateral | `apps/madscreen-app/src/styles.css:3` `overflow-x: hidden`; `viewer/web/web.css:1` | `overflow-x: clip` em `html` e `body`. As larguras `min(…, 100vw - …)` em `styles.css:88`, `:186` e `redesign.css:26`, `:27`, `:210`, `:333` passam a usar `100%` do contêiner. |
| 48 / 7a cor solta | `apps/madscreen-app/src/styles.css:118`–`123` (prévias de tema), `:242` (`#fff` no selo) | Tokens `theme-preview-*` e `live-fg`. |
| 27 movimento sem alternativa | `apps/madscreen-app/src/views/picker.css:95` | Bloco `prefers-reduced-motion`. |
| 56 dois `sticky` no topo | `viewer/shared/redesign.css:476` | Só a navegação de Conta fica presa. |
| F7 pílula fora de controle | `viewer/shared/redesign.css:17` (19 seletores) | Pílula só em botão e interruptor; o resto usa o raio do nível. |
| F7 mesma receita de caixa em 9 seletores | `viewer/shared/redesign.css:93` | Seções de Conta e doca de compartilhar sem moldura: separador de 1 px. |
| F3 título sem quebra equilibrada | `apps/madscreen-app/src/styles.css:57`, `picker.css:6`, `viewer/web/web.css:25` | `text-wrap: balance` em h1–h3. |
| F23 sem `meta description` | `apps/madscreen-app/index.html`, `viewer/web/index.html` | Só na página do convite (web). |

Não há contagem "depois" do `sloplint`: o protótipo sobrepõe regras com `!important`, então medir
ele não diz nada sobre o produto. A contagem "depois" é o aceite das issues de implementação.

## Sistema v3.1

| Tema | v3 | v3.1 |
| --- | --- | --- |
| Texto | 11 tamanhos (9 a 44 px) | 12, 14, 17, 20, 24, 29 px no app (razão 1,2); 35 px só no convite do navegador. Um papel por estilo: `display` 29 (herói de 01 e 16), `title` 24 (título da vista ou folha, cartão de entrada, nome na live em destaque), `h1` 20 (cartão secundário), `h2` 17 (seção, diálogo, menu, estado vazio), `display-web` 35 (04). Peso 400 texto, 600 rótulo e botão, 650 título. |
| Rótulos | `AO VIVO NO SERVIDOR`, tracking 0,06–0,08 em | "Ao vivo no servidor", em frase, sem tracking. Iniciais do avatar seguem maiúsculas (são letras do nome). |
| Selo ao vivo | ponto + `AO VIVO` | "Ao vivo" em branco sobre vermelho, sem ponto. O anel e a cor já dizem o estado. |
| Contagem | ponto vermelho + "3 ao vivo" cinza | "3 ao vivo" em `live-text`, peso 600, sem ponto. |
| Metadados | `3 ao vivo · 8 online`, `1080p · 60` | Fatos em palavras com vírgula ("3 ao vivo, 8 online"); números em elementos separados com espaço de 12 px; "1080p60". |
| Outras lives | `Gui · Ranqueada` / `Servidor · # geral` | Título da live em cima; embaixo "Gui em Ranqueada, # geral". |
| Título da live | — | Texto da pessoa: travessão e pontuação ficam como ela escreveu. |
| Mono | tempo, contagem, %, fps, resolução, links | Só tecla, código do convite, chave de recuperação e caminho. Números que mudam: Geist com `tabular-nums`. |
| Espaço | 2, 3, 4, 5, 6, 8, 10, 12, 14, 16, 18, 20… | Grade de 4: 2 (fio), 4, 8, 12, 16, 20, 24, 32, 48. `sp-1h`…`sp-4h` viram apelidos. |
| Raio | 4, 5, 8, 12, 16, 18, 20, pílula | 6 marca e tecla, 10 campo e item, 14 bloco e miniatura, 20 diálogo. Pílula só em botão e interruptor. |
| Estados | hover, foco, desabilitado por opacidade | Os oito: normal, hover, foco, pressionado, desabilitado (três canais), carregando, erro, selecionado. |
| Movimento | pulsos no ponto ao vivo e na doca | Hover 150/120 ms (só cor), toque 90 ms, imagem da miniatura 1,02 em 600/400 ms dentro da moldura. Nada pulsa. Movimento reduzido: 0 ms e escala 1. |

Tokens novos: `display-web`, `disabled-fill`, `disabled-ink`, `disabled-border`, `dur-hover-in`, `dur-hover-out`,
`dur-press`, `dur-image-in`, `dur-image-out`, `image-zoom`.

Contraste dos pares novos (WCAG 2.2, fórmula de luminância), todos ≥ 4,5:1:

| Par | Cinema | Papel | Alto contraste |
| --- | --- | --- | --- |
| `disabled-ink` sobre `disabled-fill` | 5,51 | 5,50 | 11,01 |
| `live-text` sobre `bg-sidebar` | 7,06 | 5,67 | 10,89 |
| `live-text` sobre `surface-2` | 6,46 | — | — |
| `live-fg` sobre `live` (selo) | 4,51 | 5,02 | 6,22 |

## Decisões por tela

- **05 Canal.** Sem o cartão de convite quando há live em destaque: uma ação principal por tela. O
  convite continua no vazio (20) e no primeiro uso (16). Contagens sem ponto. Miniatura sem prévia
  ganha um estado próprio (superfície com nome e título), nunca um retângulo vazio.
- **07 Assistindo.** Um só "voltar" (o da barra de vidro). Resolução, fps e Mb/s saem da barra e
  ficam em Detalhes (09).
- **08 Mistura.** "Bruno 70  30 Carol": valores em Geist tabular, cada um ao lado do nome, sem ponto
  médio entre eles.
- **10 e 11 Compartilhar e Sua live.** Doca sem moldura (separador de 1 px), ponto sem pulso, números
  em Geist tabular.
- **17–19, 25 Conta.** Seções sem cartão: título de seção e separador de 1 px. Sem cartão dentro de
  cartão.
- **18 Atalhos.** Um aviso só sobre Wayland/portal, no topo da lista; as teclas continuam em mono.
- **04 Convite no navegador.** No máximo duas ações: Assistir pelo navegador (principal) e Abrir no
  app. Baixar o app fica como link de texto. O título quebra equilibrado (`text-wrap: balance`) e o
  ponto médio entre os dois links de download vira espaço.
- **Prévia real da live.** O design conta com a imagem parada da live na miniatura. Enquanto ela não
  existe, vale o estado sem prévia acima; o retângulo cinza vazio sai.

## Exceções aceitas

| Regra | Por quê |
| --- | --- |
| 7b preto e branco puros | O Cinema usa `#000` e `#fff` de propósito (fundo de vídeo e ação). Alto contraste também. |
| 29 vidro sobre vídeo | É o material do Cinema; já tem `glass-solid` em `@supports not` e no Alto contraste. |
| 47a `#titlebar` | É a barra de título real da janela Tauri, não um desenho de janela. |
| 20 carimbo Hallmark | Opcional em CSS de produto; só o protótipo leva. |
| 67 `.recovery-key`, `.keybox` | Código e tecla: o espaçamento ajuda a ler caractere por caractere. |
| Selo branco sobre vermelho | 4,51:1 no Cinema; vem da direção aprovada. |

## Windows e Linux

Nada no refino depende do sistema. Tudo é CSS na interface única (`apps/madscreen-app/src` e
`viewer/shared`), igual no WebView2 (Windows) e no WebKitGTK (Linux).

- `text-wrap: balance`: WebView2 suporta; no WebKit chegou com o Safari 17.5, então depende da
  versão do WebKitGTK da distribuição. Sem suporte, o título só quebra como antes.
- `:has()`: WebView2 suporta; no WebKit desde o Safari 15.4. Sem suporte, o cartão de convite
  continua visível, que é o comportamento atual. A implementação pode trocar `:has()` por uma classe
  posta pelo código.
- `overflow-x: clip`: suportado nos dois.
- Fontes: Geist e Geist Mono já empacotadas em `apps/madscreen-app/public/fonts/` (OFL 1.1).

## Risco de licença: OpenAI Sans

O repositório tem `OpenAISans-*.woff2` em `viewer/shared/fonts/openai-sans/` (sem uso no CSS) e
`apps/madscreen-app/src-tauri/windows/fonts/OpenAISans-Regular.ttf`, que o instalador do Windows
(`theme.nsh`) copia e usa no cabeçalho. A CSP do app ainda permite `https://cdn.openai.com`. A OpenAI
Sans não tem licença aberta conhecida para redistribuição. Recomendação: trocar por Geist no
instalador, apagar as cópias e tirar `cdn.openai.com` da CSP (issue própria).

## Como as capturas foram feitas

- **Antes:** harness de fixtures da esteira (`viewer/browser-test.mjs`, Chrome sem janela) sobre o
  app 0.1.33, 81 capturas em 1440 × 900 e outras larguras.
- **Depois:** mesmo harness com `prototipo/refino.css` carregado por último e um script que troca
  " · " por espaço ou vírgula e pinta prévias de exemplo (`../redesign/imagens/live-*.jpg`) nas
  miniaturas.
- As capturas completas ficam em `C:/Users/<usuario>/OpenBot/Shared/design/madscreen/refino-hallmark/`
  (fora do repositório, pelo tamanho).

## O que não foi verificado

- Nada rodou no Windows nem no Linux com o app instalado; as capturas são do Chrome sem janela.
- Leitor de tela não foi testado.
- Na captura de fixture, a doca diz "Você não está ao vivo" durante a live. Pode ser artefato da
  fixture; está numa issue para conferir no app.
- A tela de entrada aparece sem estilo no harness; parece artefato da fixture, não do app.
- No editor do OpenPencil no Windows, a Geist aparece com pesos misturados em alguns textos. É do
  renderizador do editor: a exportação sem janela (`openpencil export`) sai correta, e os PNGs daqui
  vêm dela.
