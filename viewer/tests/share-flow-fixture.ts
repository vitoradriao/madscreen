import { createShareView, ultraBitrateBps } from "../../apps/madscreen-app/src/views/share";
import type { TrayViewers } from "../../apps/madscreen-app/src/api";
import type { StreamEvent } from "../shared/client";
import { client } from "../../apps/madscreen-app/src/session";
import { createServers } from "../shared/servers-ui";

export async function checkShareFlow(check: (condition: unknown, name: string) => void, flush: () => Promise<void>,
  streamEvent: (event: StreamEvent) => void) {
  const internals = (window as any).__TAURI_INTERNALS__, session = client.session;
  const clipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  let copiedDiagnostic = '';
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text: string) => { copiedDiagnostic = text; } } });
  client.session = { token: "flow-fixture", exp: 9999999999, user: { id: "host", username: "host", displayName: "Host", avatar: null } };
  const starts: any[] = [];
  let av1Preference = false;
  const privacy: any[] = [];
  let stops = 0;
  const endingCommands: string[] = [];
  let backs = 0, minimizations = 0, watched = "";
  const destination = { serverId: "server", serverName: "Teste", channelId: "channel", channelName: "Geral" };
  (window as any).__TAURI_INTERNALS__ = { metadata: { currentWindow: { label: "main" } }, invoke: async (command: string, args: any) => {
    if (command === "get_settings") return { quality_height: 1080, quality_fps: 60, av1_enabled: av1Preference };
    if (command === "list_sources" || command === "list_monitors") return {
      windows: [{ hwnd: 456, title: "Fonte do fluxo", process: "fixture.exe", width: 1920, height: 1080, icon_png_base64: null, thumbnail_png_base64: null }],
      monitors: [{ index: 0, name: "Tela de teste", width: 1920, height: 1080, primary: true, thumbnail_png_base64: null }], encoder: null, nvenc_av1_available: true,
    };
    if (command === "list_audio_apps") return [{ pid: 12, display_name: "Som do teste", process_name: "fixture.exe", active: true, peak: 1 }];
    if (command === "estimate_bitrate") return args.height <= 720 ? 6_200_000 : 14_000_000;
    if (command === "output_options") return [720, 1080, 1440, 2160, 0].map(choice => ({ choice, label: choice === 0 ? "Nativa" : `${choice}p`, available: choice === 0 || choice <= args.height, width: choice === 0 ? args.width : Math.round(choice * 16 / 9), height: choice === 0 ? args.height : choice, reduced: false, ultrawide: false, note: null }));
    if (command === "start_share_cloudflare") { starts.push(args); return; }
    if (command === "set_share_privacy") { privacy.push(args); return; }
    if (["request_end", "cancel_end", "retry_end"].includes(command)) { endingCommands.push(command); return; }
    if (command === "stop_share") { stops++; return; }
    if (command === "plugin:window|minimize") { minimizations++; return; }
    if (command === "get_publisher_diagnostics") return { schema: 1, app_version: "fixture", samples: [{ at_ms: 100, fixture: true }] };
    throw Error(`Comando inesperado: ${command}`);
  } };
  const trayViewers: (TrayViewers | null)[] = [];
  const view = createShareView({ onBack: () => { backs++; }, onWatch: person => { watched = person.username; }, onViewers: summary => { trayViewers.push(summary); } }); document.body.append(view.root);
  const button = (text: string) => [...view.root.querySelectorAll<HTMLButtonElement>("button")].find(item => item.textContent === text)!;
  try {
    view.updateDirectory({ servers: [{ id: "server", name: "Teste", channels: [{ id: "channel", name: "Geral" }] }] } as any);
    { const audience=view.root.querySelector<HTMLSelectElement>('select[aria-label="Canal da transmissão"]')!; audience.value="channel"; audience.dispatchEvent(new Event("change")); }
    await flush();
    check(view.root.querySelectorAll('.share-step').length === 3 && button("Compartilhar tela").disabled && !view.root.querySelector<HTMLDetailsElement>('.share-diagnostics')!.open, "Três passos visíveis; compartilhar exige fonte e diagnóstico começa recolhido");
    check(view.root.querySelector<HTMLElement>('.share-stage')!.hidden && !view.root.classList.contains('is-live'),
      "Preparação não reserva espaço para uma prévia desligada nem mostra a tela da live");
    button("Escolher janela ou tela").click();await flush();
    (window as any).pickerUiHtml=document.querySelector('.pk-overlay')!.outerHTML;
    const go = () => document.querySelector<HTMLButtonElement>('.pk-go')!;
    check(go().disabled && go().textContent === "Escolha o que compartilhar" && !document.querySelector('.pk-card[aria-pressed="true"]'),
      "Sem fonte marcada, Ir ao vivo fica inativo e diz para escolher");
    check(['Janelas', 'Telas inteiras'].every(name => [...document.querySelectorAll('.pk-group-title')].some(title => title.textContent?.startsWith(name)))
      && !!document.querySelector('.pk-side [aria-label="Resolução"]') && !!document.querySelector('.pk-side select[aria-label="Canal da transmissão"]'),
      "Painel agrupa janelas e telas inteiras e traz qualidade, quadros e canal à direita");
    check(document.querySelectorAll('.pk-side .share-test .share-value').length === 3 && !document.querySelector<HTMLButtonElement>('.share-test button')!.disabled,
      "Teste de conexão mostra três números e permite repetir a medição");
    document.querySelector<HTMLButtonElement>('.pk-close')!.click();await flush();
    check(starts.length === 0 && !document.querySelector('.pk-overlay') && button("Compartilhar tela").disabled
      && !!view.root.querySelector('.share-step select[aria-label="Canal da transmissão"]'), "Cancelar o painel não transmite e devolve o canal à página");
    button("Escolher janela ou tela").click();await flush();
    document.querySelector<HTMLButtonElement>('.pk-card[aria-label^="Tela 1"]')!.click();await flush();
    check(starts.length === 0 && document.querySelector('.pk-card[aria-pressed="true"]')?.getAttribute('aria-label')?.startsWith("Tela 1") && !go().disabled
      && go().textContent === "Ir ao vivo" && document.querySelector('.pk-preview .pk-size')?.textContent === "1920 × 1080", "Marcar a fonte mostra prévia e libera Ir ao vivo sem transmitir");
    check(!!(document.querySelector('.pk-audio')!.compareDocumentPosition(go()) & Node.DOCUMENT_POSITION_FOLLOWING),
      "Som fica com a prévia, antes de Ir ao vivo na ordem visual e de teclado");
    const system = [...document.querySelectorAll<HTMLLabelElement>('.pk-check')].find(item => item.textContent?.includes("Som do PC todo"))!.querySelector('input')!;
    system.focus();system.checked = true; system.dispatchEvent(new Event('change'));await flush();
    check(document.activeElement === document.querySelector('.pk-audio input'), "Alterar Som do PC todo mantém o foco no controle e dentro do seletor");
    check(document.querySelector('.pk-foot')?.textContent?.includes("Nada aparece por cima do seu jogo"), "Rodapé do painel explica a tela de pausa");
    (window as any).pickerMarkedHtml=document.querySelector('.pk-overlay')!.outerHTML;
    av1Preference = true;
    go().click();await flush();
    check(starts[0]?.av1 === true, "Ir ao vivo usa o AV1 salvo depois de abrir a tela");
    check(starts.length === 1 && starts[0].source.kind === "monitor" && starts[0].audio.system === true && starts[0].channelId === "channel"
      && starts[0].height === 1080 && starts[0].fps === 60, "Ir ao vivo transmite fonte, som, qualidade e canal escolhidos usando contrato existente");
    const diagnosticButton=button('Copiar diagnóstico da transmissão');
    check(!diagnosticButton.closest('details') && !diagnosticButton.closest('header'), 'Copiar diagnóstico continua acessível em uma região secundária fora das seções recolhidas');
    diagnosticButton.click();await flush();
    check(JSON.parse(copiedDiagnostic).schema===1,'Copiar diagnóstico da transmissão usa o relatório real do contrato IPC');
    view.update({ phase: "starting", publishing: false } as any);
    view.update({ phase: "idle", publishing: false, message: "Falha de conexão. Tente novamente.", message_is_error: true } as any);
    await flush();
    (window as any).shareReviewHtml = view.root.outerHTML;
    check(starts.length === 1 && view.root.textContent?.includes("Tela 1") && view.root.textContent?.includes("Som do PC todo")
      && !button("Tentar novamente").disabled, "Falha ao iniciar preserva fonte e som e oferece nova tentativa sem transmitir sozinha");
    button("Trocar fonte ou som").click();await flush();
    document.querySelector<HTMLButtonElement>('.pk-close')!.click();await flush();
    check(view.root.textContent?.includes("Tela 1") && view.root.textContent?.includes("Som do PC todo"), "Cancelar troca antes de iniciar preserva fonte e escolha de som");
    av1Preference = false;
    button("Tentar novamente").click();await flush();
    check(starts[1]?.av1 === false, "Tentar novamente usa a troca mais recente para H.264");
    check(starts.length === 2 && starts[1].source.kind === "monitor" && starts[1].audio.system === true && starts[1].channelId === "channel",
      "Nova tentativa usa a fonte, o som e o canal revisados");
    const liveState: any = { phase:"live", session_id:1, width:1280, height:720, source_width:1920, source_height:1080,
      quality_height:720, fps:60, fps_target:60, bitrate_bps:1000000, bitrate_target_bps:1000000, audio_active:1,
      publishing:false, privacy_supported:true, privacy_video:"active", privacy_pending:false, rtt_ms: 34, loss_fraction: 0.05 };
    view.update(liveState);
    const mute = () => view.root.querySelector<HTMLButtonElement>('.share-live-controls [aria-label*="som compartilhado"]')!;
    check(view.root.classList.contains('is-live') && view.root.querySelector('h1')?.textContent?.startsWith("Sua live") && !!button("Encerrar live")
      && !button("Encerrar live").classList.contains("danger") && !button("Encerrar live").classList.contains("primary")
      && view.root.querySelectorAll('.share-health .share-metric').length === 4 && view.root.querySelector('.share-health')?.textContent?.includes("60"),
      "Tela da live traz Sua live, saúde com quatro números e Encerrar live neutro");
    check(view.root.querySelector('.share-health')?.textContent?.includes('34 ms') && view.root.querySelector('.share-health')?.textContent?.includes('5 %'), "Saúde mostra o RTT ao servidor e a perda recebida");
    button("Voltar ao canal").click(); button("Minimizar madscreen").click(); await flush();
    check(backs === 1 && minimizations === 1, "Voltar ao canal e minimizar usam as ações reais da tela");
    check(view.root.querySelector<HTMLElement>('.share-other-lives')!.hidden, "Enquanto isso não aparece sem outras lives");
    const sinceSeconds = Math.floor((Date.now() - 761_000) / 1000);
    view.updateDirectory({ servers: [{ id: "server", name: "Teste", members: [
      { id: "watcher", username: "watcher", displayName: "Pessoa de teste", avatar: "/fixtures/ana.jpg", online: true },
    ], channels: [{ id: "channel", name: "Geral", live: [
      { id: "host", username: "host", displayName: "Host", avatar: null, online: true, live: { title: "Minha live", since: sinceSeconds, viewers: 2 } },
      { id: "other", username: "other", displayName: "Outra pessoa", avatar: null, online: true, live: { title: "Jogo", since: 1, viewers: 0 } },
    ] }] }] } as any);
    view.root.querySelector<HTMLButtonElement>('.share-other-lives button')!.click();
    check(watched === "other", "Enquanto isso mostra a outra live e permite assistir");
    check(!button("i"), "Controles da live não têm o botão i");
    button("Saúde da live").click();
    check(view.root.querySelector<HTMLDialogElement>('.share-info-dialog')?.open && !!view.root.querySelector('.share-info-dialog .share-quality'), "Detalhes da live abrem a qualidade pelo título Saúde da live");
    view.root.querySelector<HTMLButtonElement>('.share-info-dialog > button:last-child')!.click(); await flush();
    button("Pausar imagem").click(); await flush();
    check(privacy.length===1 && privacy[0].pause===true && privacy[0].muted===null
      && !view.root.textContent?.includes("Transmissão pausada."), "Pausa envia comando explícito sem anunciar confirmação antecipada");
    view.update({...liveState,privacy_video:"pausing",privacy_pending:true});
    check(button("Pausando…").disabled && mute().disabled
      && button("Trocar fonte").disabled && !button("Encerrar live").disabled, "Pausa pendente bloqueia alterações e mantém Encerrar live");
    view.update({...liveState,privacy_video:"paused"});
    check(view.root.textContent?.includes("Transmissão pausada. O áudio compartilhado continua ativo.")
      && !button("Voltar a imagem").disabled && view.root.querySelector('.share-live-stage')!.classList.contains('paused'), "Pausa confirmada escurece a prévia e o botão vira Voltar a imagem");
    mute().click(); await flush();
    check(privacy[1].pause===null && privacy[1].muted===true, "Mudo do áudio compartilhado é independente da pausa de vídeo");
    view.update({...liveState,privacy_video:"paused",audio_muted:true});
    button("Voltar a imagem").click(); await flush();
    check(privacy[2].pause===false && privacy[2].muted===null, "Retomada exige ação explícita");
    view.update({...liveState,privacy_supported:false});
    check(button("Pausar imagem").disabled, "Engine antigo não oferece pausa sem suporte confirmado");
    view.update(liveState);await flush();
    view.update({...liveState,publishing:true,publishing_connected:true});await flush();
    streamEvent({ type:"hello", live:true, viewers:2, participants:[
      { viewerId:"first", uid:"watcher", name:"Pessoa de teste" },
      { viewerId:"second", uid:"watcher", name:"Pessoa de teste" },
    ] });
    (window as any).shareLiveHtml = view.root.outerHTML;
    const summary = trayViewers.at(-1);
    check(summary?.sessionId === 1 && summary.connections === 2 && summary.names.join() === "Pessoa de teste (2 conexões)"
      && summary.channel === "Geral"
      && summary.since === sinceSeconds * 1000
      && summary.viewers?.length === 1 && summary.viewers[0].name === "Pessoa de teste" && summary.viewers[0].avatarUrl === "/fixtures/ana.jpg"
      && view.root.querySelector(".share-viewer-list li strong")?.textContent === summary.names[0]
      && view.root.querySelector('.share-event-list')?.textContent?.includes('Pessoa de teste começou a assistir'),
      "A página da live entrega ao painel local a lista, o início e a foto existentes sem duplicar quem abriu duas conexões");
    const connected = {...liveState,publishing:true,publishing_connected:true};
    view.update({...connected,height:540}); view.update(connected);
    view.update({...connected,publishing_connected:false}); view.update(connected); await flush();
    const events = view.root.querySelector('.share-event-list')!.textContent!;
    check(events.includes('Qualidade caiu para 540p') && events.includes('Qualidade voltou para 720p'), "Registro mostra a queda e a volta da qualidade");
    check(events.includes('Conexão oscilou por 1 s'), "Registro mostra por quanto tempo a conexão oscilou");
    view.update(liveState);await flush();
    check(trayViewers.at(-1) === null, "Perder a conexão da live avisa o painel local para limpar a lista");
    check(view.root.querySelector<HTMLElement>(".share-live-top .ultra-pill")!.hidden && !view.root.querySelector<HTMLElement>(".share-health")!.textContent?.includes("Ultra"), "Tela 11 oculta pílula Ultra em live padrão");
    view.update({ ...liveState, encoder: "NVIDIA NVENC", codec: "av1", av1_fallback: false }); await flush();
    const healthFormat = view.root.querySelector<HTMLElement>(".share-health-format")!;
    check(!healthFormat.hidden && healthFormat.textContent === "FormatoAV1 · NVENC" && !healthFormat.hasAttribute("role"), "Tela 11 exibe Formato AV1 · NVENC");
    view.update({ ...liveState, encoder: "NVIDIA NVENC", codec: "h264", av1_fallback: true }); await flush();
    check(!healthFormat.hidden && healthFormat.textContent === "AV1 indisponível nesta live; usando H.264"
      && healthFormat.dataset.fallback === "true" && healthFormat.getAttribute("role") === "status",
      "Tela 11 exibe aviso de fallback AV1 com role status");
    view.update(liveState); await flush();
    const toast = view.root.querySelector<HTMLElement>('.share-toast')!;
    const countdown = toast.querySelector<HTMLElement>('.mono')!;
    const shell = createServers(client, { onWatch() {}, onShare() {} });
    shell.update({ me: client.session.user as any, friends: [], incoming: [], outgoing: [], servers: [{ id: "server", name: "Teste", ownerId: "host", role: "owner", channels: [{ id: "channel", name: "Geral", live: [] }], members: [] }] });
    document.body.append(shell.root); shell.pageHost.append(view.root); shell.setPage("share");
    const pressF6 = (shiftKey = false) => (document.activeElement as HTMLElement | null)?.dispatchEvent(new KeyboardEvent("keydown", { key: "F6", shiftKey, bubbles: true, cancelable: true }));
    const endButton = button("Encerrar live");
    const undoButton = button("Desfazer");
    const pending = { state: "ending" as const, deadlineMs: Date.now() + 5000 };
    endButton.click(); await flush();
    check(endingCommands.at(-1) === "request_end" && toast.hidden, "Pedido aguarda snapshot do engine");
    view.update({...liveState, ending: pending}); await flush();
    check(stops === 0 && !toast.hidden && toast.textContent?.includes("Encerrando live…") && countdown.textContent === "5 s"
      && document.activeElement === undoButton && !countdown.closest('[role="status"]'), "Snapshot expõe contagem e foca Desfazer");
    pressF6(true); check(document.activeElement === shell.pageHost, "Shift+F6 devolve foco à área");
    pressF6(); check(document.activeElement === undoButton, "F6 volta ao aviso visível");
    (window as any).endingCapture = [toast.outerHTML];
    undoButton.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); await flush();
    check(endingCommands.at(-1) === "cancel_end" && stops === 0, "Escape pede cancelamento ao engine");
    view.update({...liveState, ending: null}); await flush();
    check(toast.hidden && document.activeElement === endButton, "Cancelamento confirmado fecha aviso e devolve foco");
    endButton.click(); await flush();
    view.update({...liveState, ending: pending}); await flush();
    view.update({...liveState, phase:"stopping", ending: {state:"ending", deadlineMs:null}}); await flush();
    check(!toast.textContent?.includes("Live encerrada"), "Stopping não confirma fim");
    view.update({...liveState, phase:"idle", ending: {state:"ended", deadlineMs:null}}); await flush();
    check(toast.textContent?.includes("Live encerrada") && document.activeElement === toast, "Snapshot do engine confirma fim e foca aviso");
    (window as any).endingCapture.push(toast.outerHTML);
    view.update({...liveState, ending:null}); await flush();
    view.update({...liveState, ending:{state:"failed",deadlineMs:null}}); await flush();
    check(toast.textContent?.includes("Não foi possível encerrar.") && undoButton.textContent === "Tentar novamente" && document.activeElement === undoButton, "Falha foca Tentar novamente");
    (window as any).endingCapture.push(toast.outerHTML);
    undoButton.click(); await flush();
    check(endingCommands.at(-1) === "retry_end", "Nova tentativa pede ação ao engine");
    view.update({...liveState, phase:"idle", ending:{state:"ended",deadlineMs:null}}); await flush();
    check(toast.textContent?.includes("Live encerrada"), "Nova tentativa confirma fim pelo snapshot");
    const outsideFocus = document.createElement("button"); outsideFocus.type = "button"; outsideFocus.textContent = "Fora";
    document.body.append(outsideFocus);
    view.update({...liveState, ending: null}); await flush();
    outsideFocus.focus();
    view.update({...liveState, phase:"idle", ending:{state:"ended",deadlineMs:null}}); await flush();
    check(document.activeElement === outsideFocus, "Ended não rouba foco de outra área");
    outsideFocus.remove();
    document.body.append(view.root); shell.dispose(); shell.root.remove();
    view.update({...liveState,phase:"stopping"});view.update({...liveState,phase:"idle"});await flush();
    check(button("Compartilhar tela").disabled && view.root.textContent?.includes("Nenhuma fonte selecionada"), "Encerramento normal continua limpando a fonte e exige nova escolha");
    view.dispose?.();view.root.remove();
    const quick = createShareView();document.body.append(quick.root);
    try {
      quick.updateDirectory({ servers: [{ id: "server", name: "Teste", channels: [{ id: "channel", name: "Geral" }] }] } as any);
      quick.startInChannel(destination);await flush();
      check(document.querySelector('.pk-heading')?.textContent?.includes("o pessoal do # Geral vai ver"), "Início pelo canal abre o painel com o canal na frase de abertura");
      document.querySelector<HTMLButtonElement>('.pk-card')!.click();await flush();
      check(starts.length === 2, "Marcar a fonte pelo canal não transmite antes de Ir ao vivo");
      go().click();await flush();
      check(starts.length === 3 && starts[2].source.kind === "window_handle" && starts[2].height === 1080 && starts[2].fps === 60, "Ação do canal transmite com a qualidade salva depois de Ir ao vivo");
    } finally { quick.dispose?.();quick.root.remove(); }
    const canceled = createShareView();document.body.append(canceled.root);
    try {
      canceled.updateDirectory({ servers: [{ id: "server", name: "Teste", channels: [{ id: "channel", name: "Geral" }] }] } as any);
      canceled.startInChannel(destination);await flush();
      canceled.cancelPending();await flush();
      check(!document.querySelector('.pk-overlay') && starts.length === 3, "Logout ou updater aborta a escolha rápida sem transmissão tardia");
    } finally { canceled.dispose?.();canceled.root.remove(); }
    const direct = createShareView(); document.body.append(direct.root);
    const originalRequest = client.request;
    try {
      client.request = async (_method, path) => (path === "/health" ? {capabilities:["direct-sessions"]} : {sessionId:"d_fixture"}) as any;
      direct.startWithFriend({id:"friend",username:"friend",displayName:"Bruno",avatar:null,online:true,live:null}); await flush();
      document.querySelector<HTMLButtonElement>(".pk-card")!.click(); await flush();
      check(starts.length === 3 && document.querySelector('.pk-heading')?.textContent?.includes("o pessoal de Bruno vai ver")
        && document.querySelector('.pk-side select')?.textContent?.includes("Somente Bruno poderá assistir"), "Destino privado aparece no painel antes de confirmar, sem captura automática");
      document.querySelector<HTMLButtonElement>(".pk-go")!.click(); await flush();
      check(starts.length === 4 && starts[3].directSessionId === "d_fixture" && starts[3].channelId === null, "App envia sessão privada explícita ao supervisor sem canal inferido");
    } finally { client.request = originalRequest; direct.dispose?.(); direct.root.remove(); }

    let fixtureUltraSetting = true;
    let fixtureNvenc: boolean | null = true;
    const prevInvoke = (window as any).__TAURI_INTERNALS__.invoke;
    const prevFetch = window.fetch;
    const prevNow = performance.now.bind(performance);
    (window as any).__TAURI_INTERNALS__.invoke = async (command: string, args: any) => {
      if (command === "get_settings") return { quality_height: 1080, quality_fps: 60, ultra_enabled: fixtureUltraSetting };
      if (command === "list_sources" || command === "list_monitors") return {
        windows: [{ hwnd: 456, title: "Fonte do fluxo", process: "fixture.exe", width: 1920, height: 1080, icon_png_base64: null, thumbnail_png_base64: null }],
        monitors: [{ index: 0, name: "Tela de teste", width: 1920, height: 1080, primary: true, thumbnail_png_base64: null }],
        encoder: null, nvenc_available: fixtureNvenc,
      };
      return prevInvoke(command, args);
    };
    const ultraPrefView = createShareView(); document.body.append(ultraPrefView.root);
    try {
      ultraPrefView.updateDirectory({ servers: [{ id: "server", name: "Teste", channels: [{ id: "channel", name: "Geral" }] }] } as any);
      ultraPrefView.startInChannel(destination); await flush();
      const ultraInput = document.querySelector<HTMLInputElement>("#share-ultra-toggle")!;
      check(ultraInput.checked === true, "Ultra inicia ligado conforme preferência salva");
    } finally { ultraPrefView.dispose?.(); ultraPrefView.root.remove(); }

    fixtureUltraSetting = false;
    let nowStep = 0;
    performance.now = () => { nowStep++; return nowStep >= 8 ? 2150 : 0; };
    window.fetch = (async () => new Response(new Uint8Array(8))) as any;
    const ultraFlowView = createShareView(); document.body.append(ultraFlowView.root);
    try {
      ultraFlowView.updateDirectory({ servers: [{ id: "server", name: "Teste", channels: [{ id: "channel", name: "Geral" }] }] } as any);
      ultraFlowView.startInChannel(destination); await flush();
      document.querySelector<HTMLButtonElement>(".pk-card")!.click(); await flush();
      const metrics = () => document.querySelector(".pk-side .share-test .share-metrics")?.textContent ?? "";
      const radio = (label: string) => [...document.querySelectorAll<HTMLButtonElement>(".pk-side .res-option")]
        .find(item => item.querySelector(".res-title")?.textContent === label)!;
      radio("720p").click(); await flush();
      check(metrics().includes("6,2"), "Trocar para 720p recalcula Esta live usa para 6,2 Mb/s");
      const probeStatus = () => document.querySelector(".pk-side .share-test-status")?.textContent;
      check(probeStatus()?.includes("Pouca margem"), "O envio comporta 720p com pouca margem");
      radio("1080p").click(); await flush();
      check(metrics().includes("14,0"), "Trocar para 1080p recalcula Esta live usa para 14,0 Mb/s");
      check(probeStatus()?.includes("abaixo"), "O mesmo envio fica abaixo da taxa de 1080p");
      const ultraInput = document.querySelector<HTMLInputElement>("#share-ultra-toggle")!;
      ultraInput.click(); await flush();
      const warn = document.querySelector<HTMLElement>(".share-ultra-warn")!;
      const goBtn = document.querySelector<HTMLButtonElement>(".pk-go")!;
      check(!warn.hidden && warn.getAttribute("role") === "status" && warn.textContent?.includes("A Ultraqualidade pede pelo menos 10") && !goBtn.disabled, "Aviso de envio abaixo de 10 Mb/s aparece sem bloquear Ir ao vivo");
      document.querySelector<HTMLButtonElement>(".share-ultra-fallback")!.click(); await flush();
      check(!ultraInput.checked && warn.hidden && document.querySelector(".pk-side .share-test .share-metrics")?.textContent?.includes("14,0"), "Usar o padrão desliga o Ultra, fecha o aviso e volta a taxa para 14,0 Mb/s");
      ultraInput.click(); await flush();
      document.querySelector<HTMLButtonElement>(".share-ultra-keep")!.click(); await flush();
      check(document.querySelector(".pk-side .share-test .share-metrics")?.textContent?.includes("16,0"), "Esta live usa mostra 16,0 Mb/s com Ultra ligado");
      radio("720p").click(); await flush();
      check(metrics().includes("7,1"), "Ultra em 720p recalcula Esta live usa para 7,1 Mb/s");
      check(probeStatus()?.includes("abaixo do recomendado para Ultra"), "720p em Ultra ainda informa o mínimo recomendado de envio");
      radio("1080p").click(); await flush();
      check(metrics().includes("16,0"), "Voltar a 1080p em Ultra recalcula Esta live usa para 16,0 Mb/s");
      check(ultraBitrateBps(6_200_000) === 7_100_000 && ultraBitrateBps(14_000_000) === 16_000_000 && ultraBitrateBps(24_900_000) === 28_500_000, "Paridade Ultra TS/Rust para 720p60, 1080p60 e 1440p60");
      const testPanel = document.querySelector<HTMLElement>(".pk-side .share-test")!;
      goBtn.click(); await flush();
      check(starts.at(-1)?.measuredUploadBps === Math.floor(2 * 1024 * 1024 * 8 / 2.15), "Medição recente acompanha o início da live");
      check(starts.at(-1)?.ultra === true, "Ligar Ultra envia ultra:true ao engine");
      ultraFlowView.update({ phase: "live", session_id: 21, width: 1920, height: 1080, source_width: 1920, source_height: 1080, fps: 60, fps_target: 60, bitrate_bps: 16_000_000, bitrate_target_bps: 16_000_000, publishing: true, publishing_connected: true, source: "Fonte do fluxo", encoder: "NVENC", audio_active: 1, level: 42, profile_level_id: "42e02a", message: null, message_is_error: false, diagnostic: null }); await flush();
      const livePill = ultraFlowView.root.querySelector<HTMLElement>(".share-live-top .ultra-pill")!;
      const liveMetrics = testPanel.querySelectorAll(".share-value");
      check(liveMetrics[0]?.textContent === "—" && liveMetrics[2]?.textContent === "—" && testPanel.querySelector("button")?.disabled,
        "Live sem telemetria deixa envio e atraso indisponíveis e desativa o teste de upload");
      check(!livePill.hidden && ultraFlowView.root.querySelector<HTMLElement>(".share-health")!.textContent?.includes("1080p Ultra"), "Tela 11 exibe pílula Ultra e Quadros 1080p Ultra em live Ultra");
    } finally { ultraFlowView.dispose?.(); ultraFlowView.root.remove(); performance.now = prevNow; window.fetch = prevFetch; }

    fixtureNvenc = false;
    const ultraNoNvencView = createShareView(); document.body.append(ultraNoNvencView.root);
    try {
      ultraNoNvencView.updateDirectory({ servers: [{ id: "server", name: "Teste", channels: [{ id: "channel", name: "Geral" }] }] } as any);
      ultraNoNvencView.startInChannel(destination); await flush();
      const ultraInput = document.querySelector<HTMLInputElement>("#share-ultra-toggle")!;
      const hint = document.querySelector<HTMLElement>("#share-ultra-hint")!;
      check(ultraInput.disabled && ultraInput.getAttribute("aria-describedby") === "share-ultra-hint" && hint.textContent?.includes("Disponível só com placa NVIDIA por enquanto"), "Ultra fica indisponível sem NVENC com motivo acessível");
    } finally {
      ultraNoNvencView.dispose?.(); ultraNoNvencView.root.remove();
      (window as any).__TAURI_INTERNALS__.invoke = prevInvoke;
    }
  } finally {
    view.dispose?.();view.root.remove();
    (window as any).__TAURI_INTERNALS__ = internals; client.session = session;
    localStorage.removeItem('ms.audio.pick');
    if (clipboardDescriptor) Object.defineProperty(navigator, 'clipboard', clipboardDescriptor);
    else delete (navigator as any).clipboard;
  }
}
