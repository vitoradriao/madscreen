# 04 · Convite antes de entrar (navegador)

![Convite antes de entrar (navegador)](../telas/04-convite-navegador.png)

**Objetivo:** Página web do link de convite. Mostra quem convidou e para onde, e as formas de entrar.

## Estrutura
- Topo com marca e "Já tenho o app".
- Esquerda: avatar de quem convidou com anel `live` se estiver ao vivo, título em `display-web` (35 px) com quebra equilibrada (`text-wrap: balance`), frase, Assistir pelo navegador (principal), Abrir no app (neutro), links Baixar para Windows e Baixar para Linux separados por espaço (sem ponto médio), nota sobre login. No máximo duas ações em botão (v3.1).
- Direita: cartão do servidor (tint, nome, membros, ao vivo agora), miniatura da live **desfocada** com "A imagem aparece depois que você entra", validade e usos restantes.

## Estados
- Convite vencido ou revogado: título "Este convite não vale mais" e "Peça um novo a quem convidou".
- Sem ninguém ao vivo: sem miniatura; o cartão mostra só o servidor.
- Com `?u=`: título vira "Assistir à live de <nome>" e o navegador vem primeiro (como agora).

## Teclado
Ordem: Assistir pelo navegador → Abrir no app → links.

## Texto
"Baixar para Windows" e "Baixar para Linux" apontam para as releases oficiais.

## Windows e Linux
A página roda no viewer web; detectar o sistema só para ordenar os links de download, sem esconder o outro.

## Critério de aceite visual
Captura do viewer bate com `telas/04-convite-navegador.png`; nenhuma imagem nítida de live antes do login.
