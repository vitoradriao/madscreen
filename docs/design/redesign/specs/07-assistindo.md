# 07 · Assistindo

![Assistindo](../telas/07-assistindo.png)

**Objetivo:** A live ocupa a janela; a interface some.

## Estrutura
- Vídeo em tela inteira dentro da janela.
- Em cima (glass): voltar `# geral`, quem transmite (avatar, nome, jogo, selo "Ao vivo", tempo), espectadores à direita, controles da janela. Um só "voltar" (este); resolução, fps e Mb/s ficam em Detalhes (09), não na barra (v3.1).
- Embaixo: pílula de controles (glass, 56 px): volume, qualidade ("Auto", com a resolução atual ao lado), Assistir outra ao lado, Detalhes (i), tela cheia. Dicas de teclado à direita.
- Popover "Abrir ao lado de Bruno": lista curta das outras lives do canal, "até 2 lives", tecla L.

## Estados
- Sem mouse por 2,5 s: tudo some (`dur-slow`); com foco de teclado dentro dos controles, não some.
- Reconectando, pausada, acabou: ver 20.
- Som bloqueado pelo sistema: aviso central "Clique para ouvir".

## Teclado
M som, F tela cheia, L abrir ao lado, I detalhes, Esc sair. Tab mostra os controles.

## Texto
"Assistir outra ao lado", "Abrir ao lado de Bruno".

## Windows e Linux
Interface em `apps/madscreen-app/src`, igual nos dois sistemas: WebView2 no Windows, WebKitGTK no Linux. Fontes Geist e Geist Mono empacotadas em `public/fonts` (sem CDN). Barra de título própria (`titlebar.ts`) com minimizar, maximizar e fechar desenhados, nos dois sistemas. Vidro (`.glass`): `backdrop-filter` e `-webkit-backdrop-filter` com `blur-glass`, e fundo `glass-solid` em `@supports not`. No Linux, medir o custo sobre o vídeo no WebKitGTK; se pesar, `data-glass="solid"` no `<html>` (ver 17). Tela cheia: `appWindow.setFullscreen` nos dois; no Wayland o compositor decide a animação.

## Critério de aceite visual
Captura bate com `telas/07-assistindo.png`; os controles somem e voltam no tempo dos tokens.
