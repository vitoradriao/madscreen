# 21 · Foco de teclado

![Foco de teclado](../telas/21-foco-de-teclado.png)

**Objetivo:** Usar tudo sem mouse.

## Estrutura
- Anel de 2 px em `focus`, afastado 2 px, em todo controle; sobre vídeo soma halo de 4 px em `focus-halo`.
- Ordem do Tab: link Pular para as lives (1º Tab), rail, Convidar, canais, Sua live, conteúdo, outras lives, Membros.
- Legenda de teclas: Tab, setas, Enter, Esc, F6, Ctrl+K.

## Estados
- Foco nunca some atrás de vidro ou imagem.

## Teclado
Ver legenda.

## Texto
"Pular para as lives".

## Windows e Linux
Interface em `apps/madscreen-app/src`, igual nos dois sistemas: WebView2 no Windows, WebKitGTK no Linux. Fontes Geist e Geist Mono empacotadas em `public/fonts` (sem CDN). Barra de título própria (`titlebar.ts`) com minimizar, maximizar e fechar desenhados, nos dois sistemas. `:focus-visible` funciona nas duas WebViews.

## Critério de aceite visual
Navegar o canal só com teclado segue a ordem dos números da `telas/21-foco-de-teclado.png`.
