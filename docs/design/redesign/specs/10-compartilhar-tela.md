# 10 · Compartilhar tela

![Compartilhar tela](../telas/10-compartilhar-tela.png)

**Objetivo:** Escolher o que mostrar, conferir a conexão e ir ao vivo.

## Estrutura
- Painel de 1080 × 800 (`r-2xl`) sobre o canal desfocado.
- Esquerda: título, subtítulo com o canal, grupos JOGOS ABERTOS / JANELAS / TELAS INTEIRAS com prévia 192 × 108 de cada fonte, estado (Tocando som) e check na escolhida. Aviso de tela inteira em `warn`. Nota de privacidade no rodapé.
- Direita (380 px): PRÉVIA com resolução, Som do jogo (interruptor), Qualidade (segmentado com aviso no 1440p), Quadros, **Teste de conexão** (frase + envio disponível, esta live usa, atraso ao servidor, Testar de novo), Canal, atalhos dentro do jogo, quem recebe o aviso, Ir ao vivo.

## Estados
- Sem fonte escolhida: Ir ao vivo a 40 % com "Escolha o que compartilhar".
- Testando conexão: métricas em esqueleto e "Testando…".
- Conexão não aguenta a qualidade: frase em `warn-text` e sugestão de 720p.
- Falha ao iniciar: erro acima do botão + Copiar diagnóstico; o botão vira Tentar de novo.

## Teclado
Setas percorrem as fontes; Enter escolhe; Tab vai para ajustes.

## Texto
"Ir ao vivo", "Só a janela do jogo", "Tela inteira mostra notificações e outras janelas para todos."

## Windows e Linux
Interface em `apps/madscreen-app/src`, igual nos dois sistemas: WebView2 no Windows, WebKitGTK no Linux. Fontes Geist e Geist Mono empacotadas em `public/fonts` (sem CDN). Barra de título própria (`titlebar.ts`) com minimizar, maximizar e fechar desenhados, nos dois sistemas. Linux (Wayland): a captura passa pelo portal ScreenCast; o sistema mostra o próprio seletor. Nesse caso a lista de fontes do madscreen vira um botão "Escolher no seletor do sistema" e a prévia aparece depois da escolha. A captura em si é da branch `feat/linux`; esta tela só muda a interface.

## Critério de aceite visual
Captura bate com `telas/10-compartilhar-tela.png`; o teste mostra três números em mono.
