# 18 · Conta: Atalhos

![Conta: Atalhos](../telas/18-conta-atalhos.png)

**Objetivo:** Configurar os atalhos da live e dizer a verdade sobre o que o sistema permite.

## Estrutura
- Durante a sua live: banner do sistema (só no Linux Wayland com portal), três atalhos com teclas editáveis e estado (Registrado, Em uso por outro app, Recusado no sistema, Indisponível nesta sessão).
- Assistindo: M, F, S, L, sempre disponíveis com a janela em foco.
- Nota com os outros casos (Windows, X11, Wayland sem portal). Um aviso só por tela, no topo da lista; teclas em Geist Mono (v3.1).

## Estados
- Conflito: borda 2 px em `text` na tecla, ponto `warn` e frase.
- Wayland sem portal: banner "Atalhos dentro do jogo não funcionam nesta sessão" + sugestão de usar a bandeja ou o controle da live; os campos ficam a 40 %.

## Teclado
Enter numa tecla entra em modo de gravação; Esc cancela.

## Texto
"O madscreen não rouba atalhos."

## Windows e Linux
Windows e Linux X11: `tauri-plugin-global-shortcut`. Linux Wayland: portal `org.freedesktop.portal.GlobalShortcuts` (via `ashpd` ou D-Bus); detectar `XDG_SESSION_TYPE=wayland`. Esta máquina de teste é KDE Plasma (Wayland).

## Critério de aceite visual
Os quatro estados aparecem conforme o sistema; nada promete atalho que o sistema recusou.
