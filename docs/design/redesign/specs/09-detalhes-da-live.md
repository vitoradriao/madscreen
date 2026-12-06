# 09 · Detalhes e ajuda da live

![Detalhes e ajuda da live](../telas/09-detalhes-da-live.png)

**Objetivo:** Responder "está tudo certo?" e ajudar a resolver sem sair da live.

## Estrutura
- Painel glass de 352 px à direita, sobre o vídeo, aberto pelo botão i da pílula (fica ligado).
- Resumo com ponto `online` e frase. Imagem: resolução, quadros, recebendo, atraso, perdidos (valores em Geist tabular). Som: estado e fonte. Se algo der errado: duas dicas curtas.
- Copiar diagnóstico (principal) e o que ele copia.

## Estados
- Algo errado: o ponto vira `warn` e a frase diz o problema ("Imagem travando desde 21:44").
- Copiado: botão mostra "Copiado" por 2 s.

## Teclado
I abre e fecha; Esc fecha; o foco volta para o botão i.

## Texto
"Copiar diagnóstico". Estados em palavra, nunca só cor.

## Windows e Linux
Interface em `apps/madscreen-app/src`, igual nos dois sistemas: WebView2 no Windows, WebKitGTK no Linux. Fontes Geist e Geist Mono empacotadas em `public/fonts` (sem CDN). Barra de título própria (`titlebar.ts`) com minimizar, maximizar e fechar desenhados, nos dois sistemas. Vidro (`.glass`): `backdrop-filter` e `-webkit-backdrop-filter` com `blur-glass`, e fundo `glass-solid` em `@supports not`. No Linux, medir o custo sobre o vídeo no WebKitGTK; se pesar, `data-glass="solid"` no `<html>` (ver 17). O diagnóstico inclui o sistema (Windows/Linux), a WebView (WebView2 ou WebKitGTK) e a sessão (Wayland/X11).

## Critério de aceite visual
Captura bate com `telas/09-detalhes-da-live.png`.
