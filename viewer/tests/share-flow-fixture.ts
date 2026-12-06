import { createShareView } from "../../apps/madscreen-app/src/views/share";
import type { TrayViewers } from "../../apps/madscreen-app/src/api";
import type { StreamEvent } from "../shared/client";
import { client } from "../../apps/madscreen-app/src/session";

export async function checkShareFlow(check: (condition: unknown, name: string) => void, flush: () => Promise<void>,
  streamEvent: (event: StreamEvent) => void) {
  const internals = (window as any).__TAURI_INTERNALS__, session = client.session;
  const clipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  let copiedDiagnostic = '';
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text: string) => { copiedDiagnostic = text; } } });
  client.session = { token: "flow-fixture", exp: 9999999999, user: { id: "host", username: "host", displayName: "Host", avatar: null } };
  const starts: any[] = [];
  const privacy: any[] = [];
  let stops = 0;
  const destination = { serverId: "server", serverName: "Teste", channelId: "channel", channelName: "Geral" };
  (window as any).__TAURI_INTERNALS__ = { invoke: async (command: string, args: any) => {
    if (command === "get_settings") return { quality_height: 1080, quality_fps: 60 };
    if (command === "list_sources" || command === "list_monitors") return {
      windows: [{ hwnd: 456, title: "Fonte do fluxo", process: "fixture.exe", width: 1920, height: 1080, icon_png_base64: null, thumbnail_png_base64: null }],
      monitors: [{ index: 0, name: "Tela de teste", width: 1920, height: 1080, primary: true, thumbnail_png_base64: null }], encoder: null,
    };
    if (command === "list_audio_apps") return [{ pid: 12, display_name: "Som do teste", process_name: "fixture.exe", active: true, peak: 1 }];
    if (command === "output_options") return [720, 1080, 1440, 2160, 0].map(choice => ({ choice, label: choice === 0 ? "Nativa" : `${choice}p`, available: choice === 0 || choice <= args.height, width: choice === 0 ? args.width : Math.round(choice * 16 / 9), height: choice === 0 ? args.height : choice, reduced: false, ultrawide: false, note: null }));
    if (command === "start_share_cloudflare") { starts.push(args); return; }
    if (command === "set_share_privacy") { privacy.push(args); return; }
    if (command === "stop_share") { stops++; return; }
    if (command === "get_publisher_diagnostics") return { schema: 1, app_version: "fixture", samples: [{ at_ms: 100, fixture: true }] };
    throw Error(`Comando inesperado: ${command}`);
  } };
  const trayViewers: (TrayViewers | null)[] = [];
  const view = createShareView({ onViewers: summary => { trayViewers.push(summary); } }); document.body.append(view.root);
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
    check(document.querySelectorAll('.pk-side .share-test .share-value.mono').length === 3 && document.querySelector<HTMLButtonElement>('.share-test button')!.disabled
      && !!document.querySelector<HTMLButtonElement>('.share-test button')!.title, "Teste de conexão mostra três números em mono e Testar de novo inativo com o motivo");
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
    check(document.querySelector('.pk-foot')?.textContent?.includes("Nada é transmitido antes de Ir ao vivo"), "Painel explica que nada vai ao ar antes de Ir ao vivo");
    (window as any).pickerMarkedHtml=document.querySelector('.pk-overlay')!.outerHTML;
    go().click();await flush();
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
    button("Tentar novamente").click();await flush();
    check(starts.length === 2 && starts[1].source.kind === "monitor" && starts[1].audio.system === true && starts[1].channelId === "channel",
      "Nova tentativa usa a fonte, o som e o canal revisados");
    const liveState: any = { phase:"live", session_id:1, width:1280, height:720, source_width:1920, source_height:1080,
      quality_height:720, fps:60, fps_target:60, bitrate_bps:1000000, bitrate_target_bps:1000000, audio_active:1,
      publishing:false, privacy_supported:true, privacy_video:"active", privacy_pending:false };
    view.update(liveState);
    const mute = () => view.root.querySelector<HTMLButtonElement>('.share-live-controls [aria-label*="som compartilhado"]')!;
    check(view.root.classList.contains('is-live') && view.root.querySelector('h1')?.textContent === "Sua live" && !!button("Encerrar live")
      && !button("Encerrar live").classList.contains("danger") && !button("Encerrar live").classList.contains("primary")
      && view.root.querySelectorAll('.share-health .share-metric').length === 4 && view.root.querySelector('.share-health')?.textContent?.includes("60"),
      "Tela da live traz Sua live, saúde com quatro números e Encerrar live neutro");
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
    (window as any).shareLiveHtml = view.root.outerHTML;
    streamEvent({ type:"hello", live:true, viewers:2, participants:[
      { viewerId:"first", uid:"watcher", name:"Pessoa de teste" },
      { viewerId:"second", uid:"watcher", name:"Pessoa de teste" },
    ] });
    const summary = trayViewers.at(-1);
    check(summary?.sessionId === 1 && summary.connections === 2 && summary.names.join() === "Pessoa de teste (2 conexões)"
      && view.root.querySelector(".share-viewer-list li")?.textContent === summary.names[0],
      "A página da live entrega ao painel local a lista existente sem duplicar quem abriu duas conexões");
    view.update(liveState);await flush();
    check(trayViewers.at(-1) === null, "Perder a conexão da live avisa o painel local para limpar a lista");
    const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
    const toast = view.root.querySelector<HTMLElement>('.share-toast')!;
    button("Encerrar live").click();await flush();
    check(stops === 0 && !toast.hidden && toast.textContent?.includes("Live encerrada") && document.activeElement?.textContent === "Desfazer" && button("Encerrar live").disabled,
      "Encerrar live mostra o aviso com Desfazer e não para no clique");
    await wait(1000);button("Desfazer").click();await wait(4600);
    check(stops === 0 && toast.hidden && !button("Encerrar live").disabled && document.activeElement === button("Encerrar live"), "Desfazer dentro de 5 s não para a live");
    button("Encerrar live").click();await wait(4500);
    check(stops === 0, "Antes de 5 s sem desfazer a live continua");
    await wait(800);
    check(stops === 1 && toast.hidden, "Sem desfazer, a live para depois de 5 s pelo comando de parar atual");
    view.update({...liveState,phase:"stopping"});view.update({...liveState,phase:"idle"});await flush();
    check(button("Compartilhar tela").disabled && view.root.textContent?.includes("Nenhuma fonte selecionada"), "Encerramento normal continua limpando a fonte e exige nova escolha");
    view.dispose?.();view.root.remove();
    const quick = createShareView();document.body.append(quick.root);
    try {
      quick.updateDirectory({ servers: [{ id: "server", name: "Teste", channels: [{ id: "channel", name: "Geral" }] }] } as any);
      quick.startInChannel(destination);await flush();
      check(document.querySelector('.pk-heading')?.textContent?.includes("o pessoal de # Geral vai ver"), "Início pelo canal abre o painel com o canal na frase de abertura");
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
  } finally {
    view.dispose?.();view.root.remove();
    (window as any).__TAURI_INTERNALS__ = internals; client.session = session;
    localStorage.removeItem('ms.audio.pick');
    if (clipboardDescriptor) Object.defineProperty(navigator, 'clipboard', clipboardDescriptor);
    else delete (navigator as any).clipboard;
  }
}
