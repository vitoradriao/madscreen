# 16 · Primeiro uso e sem servidor

![Primeiro uso e sem servidor](../telas/16-primeiro-uso-sem-servidor.png)

**Objetivo:** Levar a primeira pessoa a chamar os amigos.

## Estrutura
- Servidor novo: rótulo "Primeiro uso" em frase, título "Chame seus amigos para cá", frase, Convidar amigos (principal), Compartilhar tela e Trocar o nome; três passos com o atual marcado; três molduras tracejadas onde as lives vão aparecer.
- Variante sem servidor (cartão à direita): campo de convite e Entrar com convite / Criar um servidor.

## Estados
- Passo 2 concluído quando alguém entra.
- Convite inválido no campo: mesmo erro da 01.

## Teclado
Ordem: Convidar amigos → Compartilhar tela → Trocar o nome.

## Texto
"Chame seus amigos para cá".

## Windows e Linux
Interface em `apps/madscreen-app/src`, igual nos dois sistemas: WebView2 no Windows, WebKitGTK no Linux. Fontes Geist e Geist Mono empacotadas em `public/fonts` (sem CDN). Barra de título própria (`titlebar.ts`) com minimizar, maximizar e fechar desenhados, nos dois sistemas.

## Critério de aceite visual
Captura bate com `telas/16-primeiro-uso-sem-servidor.png`.
