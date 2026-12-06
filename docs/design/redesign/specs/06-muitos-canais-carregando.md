# 06 · Servidor com muitos canais e carregando

![Servidor com muitos canais e carregando](../telas/06-muitos-canais-carregando.png)

**Objetivo:** Lista longa de canais continua usável; o carregamento não pisca.

## Estrutura
- A partir de 9 canais aparece "Filtrar canais" (Ctrl+K) acima da lista.
- A lista rola dentro da barra lateral; Sua live e a conta ficam presas embaixo; esmaecer de 40 px no fim da área de rolagem.
- Contagem total ao lado de "Canais". Canais com live mostram "N ao vivo" em `live-text`, sem ponto; canal com novidade fica em peso 600.
- Conteúdo carregando: esqueleto parado com a forma real (destaque, laterais, linha de miniaturas).

## Estados
- Esqueleto só aparece depois de 300 ms.
- Filtro sem resultado: "Nenhum canal com 'xyz'" e Limpar.
- Erro ao carregar: faixa de status (ver 20).

## Teclado
Ctrl+K foca o filtro; Esc limpa; setas percorrem os resultados.

## Texto
"Filtrar canais", "carregando…" no subtítulo do cabeçalho.

## Windows e Linux
Interface em `apps/madscreen-app/src`, igual nos dois sistemas: WebView2 no Windows, WebKitGTK no Linux. Fontes Geist e Geist Mono empacotadas em `public/fonts` (sem CDN). Barra de título própria (`titlebar.ts`) com minimizar, maximizar e fechar desenhados, nos dois sistemas. Barra de rolagem fina e escura nos dois (`scrollbar-width: thin` + `::-webkit-scrollbar` para o WebKitGTK).

## Critério de aceite visual
Com 14 canais, captura bate com `telas/06-muitos-canais-carregando.png`; nada anima no esqueleto.
