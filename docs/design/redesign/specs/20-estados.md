# 20 · Estados

![Estados](../telas/20-estados.png)

**Objetivo:** Tudo o que não é o caminho feliz, com o que fazer.

## Estrutura
- A live acabou (resumo + Voltar ao # geral / Assistir Carol).
- Reconectando (última imagem a 40 %).
- Imagem pausada (quem assiste não vê a área de trabalho).
- Sua conexão piorou (aviso no canto da prévia + Baixar para 720p).
- Ninguém ao vivo (vazio com Compartilhar tela).
- Desfazer e limite (toasts).

## Estados
- Cada estado tem texto útil e uma ação.

## Teclado
Toasts não roubam foco; ficam acessíveis por F6 na região de avisos.

## Texto
Frases do quadro, sem exclamação.

## Windows e Linux
Interface em `apps/madscreen-app/src`, igual nos dois sistemas: WebView2 no Windows, WebKitGTK no Linux. Fontes Geist e Geist Mono empacotadas em `public/fonts` (sem CDN). Barra de título própria (`titlebar.ts`) com minimizar, maximizar e fechar desenhados, nos dois sistemas.

## Critério de aceite visual
Cada estado reproduzível no app bate com o quadro correspondente de `telas/20-estados.png`.
