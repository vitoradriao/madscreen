# 08 · Duas lives e mistura do som

![Duas lives e mistura do som](../telas/08-duas-lives-mistura.png)

**Objetivo:** Assistir duas lives e decidir quanto ouvir de cada uma.

## Estrutura
- Barra superior: voltar, "Assistindo 2 de 2", segmentado Lado a lado / Destaque.
- Duas lives lado a lado (gap 8), a selecionada com contorno `border-on-image`. Embaixo de cada uma: avatar, nome, título, chip de som ("Som 70 %" em accent na que soa mais), expandir e fechar.
- Pílula com Mistura do som (aberta). Popover: "Mistura do som" com "Bruno 70  30 Carol" (valores em Geist tabular, sem ponto médio), controle deslizante entre os dois avatares com marca no meio, atalhos Só Bruno / Meio a meio / Só Carol e a dica de teclado.

## Estados
- Padrão: 100 e 0 (só a live selecionada), que equivale ao "Som desta live".
- Só uma: o chip da outra mostra "Ouvir esta".
- Terceira live: diálogo de limite (ver 22).

## Teclado
←/→ ajustam de 10 em 10 com o controle focado. S alterna entre as duas. Esc fecha o popover.

## Texto
"Mistura do som", "Meio a meio".

## Windows e Linux
Interface em `apps/madscreen-app/src`, igual nos dois sistemas: WebView2 no Windows, WebKitGTK no Linux. Fontes Geist e Geist Mono empacotadas em `public/fonts` (sem CDN). Barra de título própria (`titlebar.ts`) com minimizar, maximizar e fechar desenhados, nos dois sistemas. Vidro (`.glass`): `backdrop-filter` e `-webkit-backdrop-filter` com `blur-glass`, e fundo `glass-solid` em `@supports not`. No Linux, medir o custo sobre o vídeo no WebKitGTK; se pesar, `data-glass="solid"` no `<html>` (ver 17). A mistura é feita com ganho por live no player (WebAudio `GainNode` ou volume do elemento de vídeo), igual nos dois sistemas.

## Critério de aceite visual
Captura bate com `telas/08-duas-lives-mistura.png`; mover o controle muda os dois chips na hora.
