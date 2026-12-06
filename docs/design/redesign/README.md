# madscreen — direção final do redesign (Cinema + ferramentas do Estúdio)

Aprovada pelo usuário em 04/12/2026. **Substitui a direção anterior** (navegação lateral de 27/11/2026,
descrita em `docs/design/README.md`, `tokens.json` v2 e `components/Screen*`). Enquanto a esteira
implementa, vale esta pasta; o que ainda não foi implementado continua como está no app.

- Visual e modo de assistir da Direção 1 (Cinema): preto profundo, vidro sobre a imagem da live,
  botão principal branco, vermelho só para ao vivo, Geist e Geist Mono.
- Ferramentas da Direção 2 (Estúdio): teste de conexão ao compartilhar, mistura do som entre duas
  lives, saúde da live e registro de quem entrou.
- Atalhos dentro do jogo, bandeja no Windows e alternativas no Linux.
- Funciona igual no Windows (WebView2) e no Linux (WebKitGTK), com as diferenças ditas em cada tela.

## O que tem aqui

| Caminho | O que é |
| --- | --- |
| `madscreen-direcao-final.fig` | Arquivo do OpenPencil. Páginas: Telas, Fundamentos e componentes (com o mapa de navegação), Imagens. |
| `telas/NN-*.png` | As 25 telas em 1440 × 900. |
| `fundamentos/F1..F3-*.png` | Cor nos três temas; tipo, espaço, raio, movimento, foco e vidro; componentes com todos os estados. |
| `specs/NN-*.md` | Especificação por tela: estrutura, estados, teclado, texto, **Windows e Linux** e critério de aceite visual. |
| `tokens.json` | Fonte dos valores (v3.1). Os nomes da v2 continuam, com valores novos; os novos estão em `meta.names`. |
| `tokens.css` | Gerado por `python3 gerar-tokens-css.py`. Não edite à mão. Inclui `@font-face`, temas, `.glass` com fallback e movimento reduzido. |
| `imagens/` | Imagens de exemplo usadas nas telas (ver Créditos). Não vão para o app. |

## Refino v3.1 (05/12/2026)

Auditoria Hallmark do app 0.1.33 e das telas: escala de texto de 6 passos, rótulos em frase sem
caixa-alta, mono só em tecla e código, espaço na grade de 4, um raio por nível, os oito estados dos
controles (desabilitado sem opacidade) e movimento de hover e imagem. Telas, fundamentos e tokens
desta pasta já estão na v3.1. Detalhes, achados e exceções em
[`../refino-hallmark/README.md`](../refino-hallmark/README.md).

## Mapa de navegação

```mermaid
flowchart LR
  E01[01 Entrada] -->|Continuar com Discord| CAN[05 Canal]
  E01 -->|Entrar sem Discord| E02[02 Entrar sem Discord]
  E02 -->|Criar conta| E03[03 Chave de recuperação] --> CAN
  E02 -->|Entrar com chave| CAN
  W04[04 Convite no navegador] -->|Abrir no app| E01
  W04 -->|Assistir pelo navegador| ASS
  E01 -->|sem servidor| P16[16 Primeiro uso / sem servidor] -->|Convidar amigos| C15[15 Convidar pessoas]
  CAN -->|Assistir| ASS[07 Assistindo]
  CAN -.->|lista longa / carregando| C06[06]
  ASS -->|L| D08[08 Duas lives + mistura]
  ASS -->|I| D09[09 Detalhes e ajuda]
  ASS -->|navegar com live aberta| P14[14 Player compacto / mini-player]
  CAN -->|Compartilhar tela| S10[10 Compartilhar tela] -->|Ir ao vivo| L11[11 Você está ao vivo]
  L11 -->|Minimizar · Windows| T12[12 Bandeja e atalhos]
  L11 -->|Minimizar · Linux| T13[13 Bandeja e atalhos no Linux]
  CAN -->|engrenagem| K17[17 Aparência] --- K18[18 Atalhos] --- K19[19 Atualizações] --- K25[25 Serviço · admin]
  CAN -->|Convidar pessoas| C15
  CAN -->|menus| M22[22 Menus e diálogos]
  CAN -.-> X20[20 Estados]
  CAN -.-> F21[21 Foco de teclado]
```

## Princípios

1. O conteúdo é o fundo: a imagem da live, ou uma versão desfocada dela, ocupa a tela.
2. Uma cor para a ação (`accent`, branco no Cinema) e uma de estado (`live`, só ao vivo). Erro é palavra, ícone e borda de 2 px, nunca vermelho.
3. Neutros em degraus (`bg-rail` → `surface-4`) e bordas finas. Sombra só no que flutua.
4. Números que mudam em Geist com `tabular-nums`; Geist Mono só em tecla, código e chave (v3.1).
5. A miniatura 16:9 é a unidade: selo em cima à esquerda, espectadores em cima à direita, quem transmite embaixo.
6. Presença é forma + texto: anel vermelho = ao vivo, ponto verde = online, vazado = offline.
7. Controles em pílula de vidro sobre o vídeo; somem após 2,5 s sem mouse e ficam com foco de teclado.
8. Assistir é cinema; compartilhar é ferramenta (teste, saúde, registro).
9. Durante o jogo, nada aparece por cima: atalhos, bandeja e aviso depois.
10. Avisos num canto; encerrar não pede confirmação, dá 5 s para desfazer.

## Temas

`Cinema` (escuro, padrão), `Papel` (claro) e `Alto contraste`, com os mesmos nomes de token. Tudo que
fica sobre imagem (miniaturas, destaque, controles sobre vídeo) usa `data-theme="dark"` local no Papel.
No Alto contraste o vidro vira sólido, não há sombra e o anel de foco tem 3 px.

Contraste conferido (WCAG 2.2, cálculo da fórmula de luminância):

| Par | Cinema | Papel | Alto contraste |
| --- | --- | --- | --- |
| `text` sobre `bg` … `surface-4` | 18,4 … 13,4 | 17,8 … 13,5 | 21 … 13,6 |
| `text-2` sobre `bg` … `surface-4` | 8,6 … 6,3 | 7,0 … 5,4 | 15,9 … 10,3 |
| `text-3` sobre `bg` … `surface-4` | 6,2 … 4,5 | 6,0 … 4,6 | 12,6 … 8,1 |
| `live-fg` sobre `live` | 4,51 | 5,02 | 6,22 |
| `accent-fg` sobre `accent` | 18,4 | 17,8 | 21 |
| `border-strong` sobre `bg` … `surface-4` (componentes, 3:1) | 4,2 … 3,0 | 4,4 … 3,4 | — |
| `text` / `text-2` sobre `glass` em cima de branco puro (pior caso) | 10,8 / 5,0 | igual | sólido |

`text-3` não vai sobre `glass` nem sobre imagem.

## Fontes

Geist e Geist Mono, SIL Open Font License 1.1 (<https://github.com/vercel/geist-font>). Vão
empacotadas no app em `apps/madscreen-app/public/fonts/` como woff2 variáveis, sem CDN, e substituem a
Inter. `font-display: block` para não piscar com a fonte do sistema.

## Windows e Linux

- **Uma interface só**, em `apps/madscreen-app/src`. As diferenças ficam em detecção de plataforma e
  em texto, nunca em duas telas paralelas.
- **Vidro:** sempre `-webkit-backdrop-filter` + `backdrop-filter` e fallback `glass-solid` em
  `@supports not`. No WebKitGTK, medir o custo sobre o vídeo; se pesar, `data-glass="solid"` (ver 17).
- **Fundo ambiente:** feito da prévia parada, nunca do vídeo. Preferir reduzir a imagem e esticar em vez
  de `filter: blur`.
- **Barra de título própria** com os três controles desenhados nos dois sistemas.
- **Bandeja:** Windows com painel ancorado ao ícone (12). Linux com menu nativo do StatusNotifierItem e
  janela de controle quando não há posição ou bandeja (13). Pacote Linux depende de
  `libayatana-appindicator3` ou `libappindicator3`.
- **Atalhos globais:** Windows e X11 com `tauri-plugin-global-shortcut`; Wayland pelo portal
  `org.freedesktop.portal.GlobalShortcuts`. Sem portal, a interface diz que não funcionam nesta sessão (18).
- **Captura no Linux** (portal ScreenCast) é trabalho da branch `feat/linux`; as telas daqui só mudam a
  interface.

## Créditos das imagens

As fotos de jogo (`imagens/live-*.jpg`) e os rostos (`imagens/av-*.jpg`) são **marcadores próprios,
gerados por IA para este projeto** em 03–04/12/2026. Não mostram pessoas reais, jogos reais nem marcas
de terceiros, e não usam imagens de bancos externos. Servem só para o design; o app mostra as prévias
reais das lives e os avatares das contas. Ícones: Lucide (ISC).

## Como a esteira usa isto

1. Cada issue com o rótulo `agente` aponta para uma tela daqui e para a especificação dela.
2. A ordem é: tokens, fontes e base → estrutura e navegação → cada tela → atalhos e bandeja.
3. O aceite visual é a captura do app em 1440 × 900 comparada com o PNG da tela.
4. Desvios voltam primeiro para o `.fig` e para os tokens; o código segue depois.
