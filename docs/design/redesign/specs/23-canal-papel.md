# 23 · Canal no tema Papel

![Canal no tema Papel](../telas/23-canal-papel.png)

**Objetivo:** Tema claro a partir dos mesmos tokens.

## Estrutura
- Mesma estrutura da 05 com `data-theme="light"`.
- Tudo que fica sobre imagem (miniaturas, destaque, controles sobre vídeo) continua escuro: `data-theme="dark"` local.

## Estados
- Iguais aos da 05.

## Teclado
Igual à 05.

## Texto
Igual à 05.

## Windows e Linux
Interface em `apps/madscreen-app/src`, igual nos dois sistemas: WebView2 no Windows, WebKitGTK no Linux. Fontes Geist e Geist Mono empacotadas em `public/fonts` (sem CDN). Barra de título própria (`titlebar.ts`) com minimizar, maximizar e fechar desenhados, nos dois sistemas.

## Critério de aceite visual
Captura no Papel bate com `telas/23-canal-papel.png`.
