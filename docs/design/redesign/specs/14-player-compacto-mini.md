# 14 · Player compacto e mini-player

![Player compacto e mini-player](../telas/14-player-compacto-mini.png)

**Objetivo:** Continuar vendo a live enquanto navega ou usa outra janela.

## Estrutura
- Player compacto: cartão de 340 px no canto inferior direito do conteúdo, com vídeo, selo, tempo, som, mini-player, expandir e fechar; embaixo avatar, nome, canal e Voltar. Sombra `shadow-floating`.
- Mini-player: janela própria de 640 × 360 sem moldura, sempre por cima, com Fixar, som e Voltar ao passar o mouse; abre ao minimizar o madscreen com uma live aberta.

## Estados
- Live acabou: o cartão mostra "Bruno encerrou a live" e some em 5 s.
- Canal vazio no fundo: ver 20.

## Teclado
Esc no compacto fecha; Enter em Voltar volta à tela da live.

## Texto
"Voltar", "Fixar".

## Windows e Linux
Interface em `apps/madscreen-app/src`, igual nos dois sistemas: WebView2 no Windows, WebKitGTK no Linux. Fontes Geist e Geist Mono empacotadas em `public/fonts` (sem CDN). Barra de título própria (`titlebar.ts`) com minimizar, maximizar e fechar desenhados, nos dois sistemas. "Sempre por cima": `setAlwaysOnTop` funciona no Windows e no X11; no Wayland depende do compositor (KWin aceita via regra, outros não). Se não for possível, esconder Fixar e mostrar a dica.

## Critério de aceite visual
Capturas batem com `telas/14-player-compacto-mini.png`.
