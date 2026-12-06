# 17 · Conta: Aparência

![Conta: Aparência](../telas/17-conta-aparencia.png)

**Objetivo:** Escolher tema, efeitos e tamanho do texto.

## Estrutura
- Barra lateral da Conta: ← # geral, seções (Conta, Aparência, Atalhos, Avisos, Reprodução de vídeo, Atualizações e, para admin do serviço, Serviço de transmissão), conta embaixo com a engrenagem ligada.
- Seções sem cartão em volta: título da seção e separador de 1 px (v3.1).
- Tema: três cartões com miniatura (Cinema, Papel, Alto contraste); o escolhido com borda 2 px em `text` e check.
- Efeitos: Transparência e desfoque (liga `glass`), nota do Linux, Reduzir movimento (Seguir o sistema / Sempre / Nunca).
- Tamanho do texto: 90–130 %.

## Estados
- Linux com desfoque pesado: o interruptor desliga sozinho e a nota diz "Desligamos o desfoque porque pesava no vídeo".

## Teclado
Setas escolhem o tema; Espaço liga o interruptor.

## Texto
"Muda na hora e fica salvo neste computador."

## Windows e Linux
Interface em `apps/madscreen-app/src`, igual nos dois sistemas: WebView2 no Windows, WebKitGTK no Linux. Fontes Geist e Geist Mono empacotadas em `public/fonts` (sem CDN). Barra de título própria (`titlebar.ts`) com minimizar, maximizar e fechar desenhados, nos dois sistemas. Vidro (`.glass`): `backdrop-filter` e `-webkit-backdrop-filter` com `blur-glass`, e fundo `glass-solid` em `@supports not`. No Linux, medir o custo sobre o vídeo no WebKitGTK; se pesar, `data-glass="solid"` no `<html>` (ver 17). A medição: comparar o tempo de quadro do vídeo com e sem `backdrop-filter` nos primeiros 10 s da primeira live; se o vidro custar mais de 2 ms por quadro, salvar `glass=solid`.

## Critério de aceite visual
Capturas nos três temas seguem `telas/17-conta-aparencia.png`, `23-canal-papel.png` e `24-canal-alto-contraste.png`.
