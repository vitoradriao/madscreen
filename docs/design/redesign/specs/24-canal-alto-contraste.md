# 24 · Canal em Alto contraste

![Canal em Alto contraste](../telas/24-canal-alto-contraste.png)

**Objetivo:** Tema de alto contraste: fundo preto, texto a 7:1 ou mais, bordas que separam, sem transparência nem sombra.

## Estrutura
- Mesma estrutura da 05 com `data-theme="contrast"`.
- Botões neutros ganham borda `border-strong`; vidro vira sólido.

## Estados
- Iguais aos da 05.

## Teclado
Igual à 05; anel de foco de 3 px.

## Texto
Igual à 05.

## Windows e Linux
Interface em `apps/madscreen-app/src`, igual nos dois sistemas: WebView2 no Windows, WebKitGTK no Linux. Fontes Geist e Geist Mono empacotadas em `public/fonts` (sem CDN). Barra de título própria (`titlebar.ts`) com minimizar, maximizar e fechar desenhados, nos dois sistemas.

## Critério de aceite visual
Captura bate com `telas/24-canal-alto-contraste.png`.
