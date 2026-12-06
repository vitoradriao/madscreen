# 01 · Entrada

![Entrada](../telas/01-entrada.png)

**Objetivo:** Primeira tela sem conta. Uma ação principal: Continuar com Discord. O convite opcional vem antes e mostra o destino.

## Estrutura
- Barra de título própria em cima (36 px).
- À esquerda: marca, `display` (29 px, quebra equilibrada), frase de apoio em `text-2` e uma ilustração com três miniaturas de exemplo ("Assim fica o seu servidor"). Sem dado real de ninguém antes do login.
- À direita: cartão de 460 px em `surface-1`, `r-2xl`, borda `border`: título, campo Convite (opcional), confirmação do convite (avatar de quem convidou, servidor, membros, validade), botão principal, nota sobre o Discord, divisor "ou" e link Entrar sem Discord.
- Fundo: prévia ambiente desfocada (`blur-ambient`) a 30 % com véu de `bg`.

## Estados
- Campo vazio: sem cartão de destino.
- Convite conferido: cartão com ícone de check em `online`.
- Convite inválido ou vencido: borda 2 px em `text`, ícone de alerta e "Este convite venceu. Peça um novo a quem convidou."
- Carregando (conferindo convite): texto "Conferindo convite…" em `text-2`, sem spinner por menos de 300 ms.
- Discord abrindo: botão vira carregando "Abrindo o Discord…" e continua clicável para tentar de novo.

## Teclado
Tab: campo → Continuar com Discord → Entrar sem Discord. Enter no campo confere o convite.

## Texto
Título: "Entrar no madscreen". Botão: "Continuar com Discord" (sem logotipo de terceiros).

## Windows e Linux
Sem diferença de layout. O Discord abre no navegador padrão (Windows: `ShellExecute`; Linux: `xdg-open`). No Linux, o retorno do login usa o mesmo esquema de URL registrado pelo instalador (.desktop com `x-scheme-handler`); verificar no AppImage.

## Critério de aceite visual
Captura do app a 1440 × 900 bate com `telas/01-entrada.png`: cartão à direita com 460 px, um único botão branco, link sublinhado, fundo ambiente.
