import { mountChannel } from "./channel-fixture";
import { mountSidebar } from "./sidebar-fixture";
import { mountWatch } from "./watch-fixture";
import { checkFriends } from "./friends-fixture";
import { createInviteLanding, createInviteManager } from "../shared/invite-ui";
import { createLogin, createWatchLayout, createWatchPanel } from "../shared/ui";
import { createLiveControls } from "../../apps/madscreen-app/src/live-controls";
import { showTrayNotice } from "../../apps/madscreen-app/src/tray-notice";
import { MadClient, ApiFailure, WatchSession, type InvitePreview } from "../shared/client";
import { createSfuAdminPanel } from "../shared/sfu-admin";
import { createServers } from "../shared/servers-ui";
import { createShortcutSettings } from "../../apps/madscreen-app/src/views/shortcuts";
import { createSettingsView } from "../../apps/madscreen-app/src/views/settings";
import { createUpdateNotice } from "../../apps/madscreen-app/src/views/update-notice";
import { createWatchView } from "../../apps/madscreen-app/src/views/watch";
import { client as appClient } from "../../apps/madscreen-app/src/session";
import { createUpdateController } from "../../apps/madscreen-app/src/updates";
import { checkShareResolution } from "./share-resolution-fixture";
import { checkShareChanges } from "./share-change-fixture";
import { checkShareFlow } from "./share-flow-fixture";
import { checkMiniPlayer } from "./miniplayer-fixture";
import { checkMiniPlayerLayout } from "./miniplayer-layout-fixture";
import { checkShareHistory } from "./share-history-fixture";
import { Room, RoomEvent, publication, track } from "./fake-sdk.mjs";
import { icon, type IconName } from "../shared/icons";
import { currentTheme, initializeTheme, setTheme } from "../shared/theme";
import { setWatchKey, watchKey } from "../shared/watch-keys";
import { isMutedForMe, onMutedChange, setMutedForMe } from "../shared/muted-users";
import { isAlerting } from "../shared/live-alerts";

Object.assign(window, { mountSidebar, mountChannel, mountWatch: (app: boolean) => mountWatch(app, {
  client, sendTracks,
  room: owner => Room.instances.findLast((item: any) => item.connection?.token === owner),
  // O canvas só gera quadro novo quando é redesenhado.
  paint: () => { context.fillStyle = "#1a1a1a"; context.fillRect(0, 0, 1, 1); },
  message:(owner, data) => Socket.instances.findLast(socket => new URL(socket.url).searchParams.get("owner") === owner)!.onmessage({ data: JSON.stringify(data) }),
  starts: owner => requests.filter(item => item.path === "/api/watch/start" && item.body.owner === owner).length,
  connected: () => Room.instances.filter((item: any) => item.state === "connected").map((item: any) => item.connection.token),
}) });

const checks: string[] = [];
const check = (condition: unknown, name: string): void => { if (!condition) throw new Error(name); checks.push(name); };
const flush = async (): Promise<void> => { for (let i=0;i<50;i++) await Promise.resolve(); await new Promise(resolve=>setTimeout(resolve,25)); };
const waitUntil = async (ready: () => boolean, label: string): Promise<void> => {
  const deadline = performance.now() + 1500;
  while (!ready() && performance.now() < deadline) await flush();
  if (!ready()) throw new Error(`Timeout: ${label}`);
};
Object.defineProperty(navigator,"userActivation",{value:{hasBeenActive:true}});
const canvas=document.createElement("canvas"); canvas.width=1920; canvas.height=1080;
const context=canvas.getContext("2d")!; context.scale(3,3); context.fillStyle="#1a1a1a"; context.fillRect(0,0,640,360); context.fillStyle="#fafafa"; context.font="36px sans-serif"; context.fillText("madscreen · teste local",50,170);
const source=canvas.captureStream(30).getVideoTracks()[0]!;
const audioContext=new AudioContext();
const audio=audioContext.createMediaStreamDestination().stream.getAudioTracks()[0]!;
const requests: {path:string;body:any}[]=[];
const client=new MadClient(location.origin,{token:"local-fixture",exp:9999999999,user:{id:"viewer",username:"viewer",displayName:"Viewer",avatar:null}});
client.iceServers=async()=>({iceServers:[]});
client.request=async (_method,path,body:any)=>{
  requests.push({path,body});
  return (path==="/api/watch/start" ? body.owner==="legacy" ? {provider:"cloudflare",viewerId:"legacy.fixture",generation:1,offer:"v=0\r\n",audio:body.audio} : {provider:"livekit",viewerId:`${body.owner}.fixture`,generation:1,audio:body.audio,livekit:{url:"wss://fixture.example.com",token:body.owner,room:body.owner,identity:"viewer",publisherIdentity:`p-${body.owner}`}} : {ok:true}) as never;
};
class Socket {
  static instances: Socket[] = [];
  static autoHello = true;
  url: string;
  static OPEN=1;readyState=1;onopen:any;onmessage:any;onclose:any;
  constructor(url:string){this.url=url;Socket.instances.push(this);queueMicrotask(()=>{
    this.onopen?.();
    if (Socket.autoHello) this.onmessage?.({data:JSON.stringify({type:"hello",live:true,generation:1})});
  });}
  send(){} close(){this.readyState=3;}
}
class Peer {
  connectionState="connected";iceGatheringState="complete";ontrack:any;onconnectionstatechange:any;localDescription:any;
  async setRemoteDescription(){this.ontrack?.({track:source.clone(),receiver:{}});this.ontrack?.({track:audio.clone(),receiver:{}});}
  async createAnswer(){return {type:"answer",sdp:"v=0\r\n"};}
  async setLocalDescription(value:any){this.localDescription=value;}
  async getStats(){return new Map();} close(){this.connectionState="closed";}
}
Object.assign(window,{WebSocket:Socket,RTCPeerConnection:Peer});
function sendTracks(owner:string,withAudio=true): any {
  const room=Room.instances.findLast((item:any)=>item.connection?.token===owner);
  if(!room)throw Error("room not connected: "+owner);
  for(const kind of withAudio?["video","audio"]:["video"]){
    const remote=track(kind);remote.mediaStreamTrack=kind==="video"?source.clone():audio.clone();
    room.emit(RoomEvent.TrackSubscribed,remote,publication(kind),{identity:`p-${owner}`});
  }
  return room;
}

async function checkWatchPrivacy(): Promise<void> {
  const video = document.createElement("video");
  video.volume = 0.35;
  const changes: boolean[] = [];
  const owner = "privacy";
  const session = new WatchSession(client, owner, video, {
    onState() {},
    onVideoPaused: paused => changes.push(paused),
  });
  const expect = (expected: boolean[], label: string): void => {
    check(changes.join() === expected.join(), label);
  };
  Socket.autoHello = false;
  try {
    session.start();
    let socket = Socket.instances.at(-1)!;
    const send = (message: unknown): void => socket.onmessage({ data: JSON.stringify(message) });
    const privacy = (videoPaused: unknown, generation: unknown = 1): void => send({ type: "video-privacy", generation, videoPaused });
    privacy(true);
    expect([], "Evento de pausa exige uma live ativa");
    send({ type: "hello", live: true, generation: 1, videoPaused: true });
    expect([true], "Espectador novo recebe live já pausada no hello");
    await waitUntil(() => Room.instances.some((room: any) => room.connection?.token === owner && room.state === "connected"), "LiveKit da sessão de pausa");
    const room = sendTracks(owner);
    const stream = video.srcObject;
    check(!!stream, "Sessão de pausa recebe mídia");
    privacy(true);
    privacy(false, 0);
    privacy(false, "1");
    send({ type: "video-privacy", videoPaused: false });
    privacy("false");
    send(null);
    expect([true], "Pausa repetida e eventos antigos ou inválidos são ignorados");
    privacy(false);
    expect([true, false], "Retomada chega na mesma geração");
    await flush();
    check(video.srcObject === stream && video.volume === 0.35 && !video.muted && room.state === "connected"
      && requests.filter(request => request.path === "/api/watch/start" && request.body.owner === owner).length === 1,
      "Pausa e retomada preservam mídia, volume e inscrição");

    privacy(true);
    socket.close();
    socket.onclose();
    session.reconnect();
    socket = Socket.instances.at(-1)!;
    expect([true, false, true], "Reconexão da sinalização preserva a pausa até o hello");
    send({ type: "hello", live: true, generation: 1 });
    expect([true, false, true, false], "Hello legado sem estado informa imagem ativa");

    changes.length = 0;
    privacy(true);
    send({ type: "ended", generation: 1 });
    privacy(true);
    expect([true, false], "Fim limpa a pausa e ignora eventos até a próxima live");
    send({ type: "hello", live: true, generation: 1, videoPaused: true });
    send({ type: "hello", live: false, generation: 1, videoPaused: true });
    expect([true, false, true, false], "Hello fora do ar limpa a pausa");

    changes.length = 0;
    send({ type: "hello", live: true, generation: 1, videoPaused: true });
    send({ type: "live", generation: 2 });
    expect([true, false], "Nova geração sem estado começa ativa");
    privacy(true, 2);
    session.stop();
    expect([true, false, true, false], "Parar a sessão limpa a pausa");
  } finally {
    session.stop();
    Socket.autoHello = true;
  }
}

try {
  localStorage.clear();
  await checkWatchPrivacy();
  (window as any).shellSidebarHtml = `<div class="brand">${icon("logo")}madscreen</div><nav class="nav" aria-label="Navegação">${([['users','Servidores'],['monitor','Compartilhar'],['play','Assistir'],['settings','Conta']] as const).map(([name,label])=>`<button class="nav-item" aria-label="${label}" title="${label}">${icon(name)}<span class="grow">${label}</span></button>`).join('')}</nav>`;
  const oldPreview: InvitePreview = {
    kind: "server",
    inviter: { id: "antigo", username: "antigo", displayName: "Antigo", avatar: null },
    expiresAt: 1796601600,
    maxUses: 5,
    uses: 0,
    server: { id: "srv-old", name: "Destino antigo" },
  };
  const newExpiresAt = Math.floor(Date.now() / 1000) + 7 * 86400;
  const newPreview: InvitePreview = {
    kind: "server",
    inviter: { id: "amigo", username: "amigo", displayName: "Amigo", avatar: null },
    expiresAt: newExpiresAt,
    maxUses: 5,
    uses: 1,
    server: { id: "srv-new", name: "Servidor novo", memberCount: 8, liveCount: 2 },
    channel: { id: "jogos", name: "Jogos" },
  };
  let previewCalls = 0;
  let previewResolve: (value: InvitePreview) => void = () => {};
  const loginClient = new MadClient(location.origin);
  loginClient.providers = async () => ({discord:true,google:false,firstUser:false});
  loginClient.previewInvite = async (value: string) => {
    previewCalls++;
    return value === "OLD" ? await new Promise<InvitePreview>(resolve => { previewResolve = resolve; }) : newPreview;
  };
  const login = createLogin(loginClient, {openUrl(){},onLoggedIn(){},invite:"OLD"});
  document.body.append(login); await flush();
  const inviteInput = login.querySelector<HTMLInputElement>('input[autocomplete="off"]')!;
  inviteInput.value = "NEW"; inviteInput.dispatchEvent(new Event("input")); await new Promise(resolve=>setTimeout(resolve,450)); await flush();
  previewResolve(oldPreview); await flush();
  const inviteCard = login.querySelector(".auth-invite .auth-invite-card");
  const expectedDate = new Date(newExpiresAt * 1000).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
  check(!!inviteCard && inviteCard.querySelector(".auth-invite-line")?.textContent === "Amigo convidou você para Servidor novo"
    && !!inviteCard.querySelector(".avatar") && !!inviteCard.querySelector(".auth-invite-ok svg")
    && inviteCard.textContent?.includes(`8 membros, 2 ao vivo agora, convite válido até ${expectedDate}`)
    && !login.textContent?.includes("Destino antigo"), "Destino do convite aparece ao digitar e ignora respostas antigas");
  const fallbackDetails = login.querySelector<HTMLDetailsElement>("details")!;
  fallbackDetails.open = true; await flush();
  const order = Array.from(login.querySelectorAll<HTMLElement>("summary, button, input")).filter(node => !node.closest("[hidden]")).map(node => node.textContent?.trim() || node.getAttribute("placeholder"));
  check(order.indexOf("Entrar sem Discord") < order.indexOf("Continuar com Discord") && order.indexOf("Criar conta") < order.indexOf("Continuar com Discord"), "Com a alternativa aberta, a ordem do DOM segue a ordem visual");
  const inviteLine = login.querySelector(".auth-invite .auth-invite-line");
  check(!!inviteLine && inviteLine.textContent === "Amigo convidou você para Servidor novo"
    && !login.querySelector(".auth-invite .auth-invite-card") && !login.querySelector(".auth-invite .avatar") && previewCalls === 2,
    "Na alternativa aberta, convite vira linha verde sem cartão e sem buscar de novo");
  fallbackDetails.open = false; await flush();
  check(!login.querySelector("details")!.open && Array.from(login.querySelectorAll("button")).find(b=>b.textContent?.includes("Google"))!.hidden, "Discord principal, contingência expansível e provedor desabilitado oculto");
  const restoredCard = login.querySelector(".auth-invite .auth-invite-card");
  check(!!restoredCard && restoredCard.querySelector(".auth-invite-line")?.textContent === "Amigo convidou você para Servidor novo"
    && !!restoredCard.querySelector(".avatar") && !!restoredCard.querySelector(".auth-invite-ok svg") && previewCalls === 2,
    "Ao voltar para a entrada principal, cartão do convite reaparece sem buscar de novo");
  (window as any).loginUiHtml=login.outerHTML;
  login.querySelector("details")!.open = true;
  await flush();
  (window as any).alternateLoginUiHtml=login.outerHTML;
  login.remove();
  let landingLiveCount: number | undefined = 2;
  const inviteClient = new MadClient(location.origin);
  inviteClient.previewInvite = async () => ({ kind:"server", inviter:{id:"ana",username:"ana",displayName:"Ana",avatar:null},
    server:{id:"os",name:"Os de Sempre",memberCount:8,...(landingLiveCount === undefined ? {} : {liveCount:landingLiveCount})}, channel:{id:"geral",name:"geral"}, expiresAt:Math.floor(Date.now()/1000)+86400, uses:2, maxUses:5 });
  inviteClient.request = async () => ({ downloadAvailable:true }) as never;
  const inviteLanding = createInviteLanding(inviteClient, "DEMO-2026", "bruno");
  document.body.append(inviteLanding);
  await flush();
  const landingLinks = Array.from(inviteLanding.querySelectorAll<HTMLAnchorElement>(".invite-copy a")).map(link => `${link.textContent}|${link.getAttribute("href")}`);
  const landingSummary = inviteLanding.querySelector<HTMLElement>(".invite-summary")!;
  const landingMark = landingSummary.querySelector<HTMLElement>(".invite-server-mark");
  check(inviteLanding.querySelector("a")?.textContent==="Assistir pelo navegador" && inviteLanding.querySelector("h1")?.textContent==="Assistir à live" && inviteLanding.textContent?.includes("Restam 3 usos")
    && inviteLanding.querySelector('a[href="/download/windows"]')
    && landingMark?.textContent === "OS" && Boolean(landingMark.style.getPropertyValue("--tint"))
    && landingSummary.textContent?.includes("8 membros, 2 ao vivo agora")
    && Boolean(landingSummary.querySelector(".invite-locked")) && !landingSummary.querySelector("img, video")
    && landingLinks[0] === "Assistir pelo navegador|/watch?invite=DEMO-2026&u=bruno"
    && landingLinks[1] === "Abrir no app|madscreen://invite/DEMO-2026"
    && landingLinks.slice(2).includes("Baixar para Windows|/download/windows")
    && landingLinks.slice(2).includes("Baixar para Linux|https://github.com/vitoradriao/madscreen/releases/latest"),
    "Convite de live destaca assistir e informa usos reais");
  (window as any).inviteLandingUiHtml = inviteLanding.outerHTML;
  inviteLanding.remove();
  const commonLiveLanding = createInviteLanding(inviteClient, "DEMO-2026");
  document.body.append(commonLiveLanding);
  await flush();
  const commonLiveLinks = Array.from(commonLiveLanding.querySelectorAll<HTMLAnchorElement>(".invite-copy a")).map(link => `${link.textContent}|${link.getAttribute("href")}`);
  check(Boolean(commonLiveLanding.querySelector(".invite-summary .invite-locked"))
    && commonLiveLanding.querySelector(".invite-summary")?.textContent?.includes("8 membros, 2 ao vivo agora")
    && commonLiveLinks[0] === "Assistir pelo navegador|/watch?invite=DEMO-2026"
    && commonLiveLinks[1] === "Abrir no app|madscreen://invite/DEMO-2026",
    "Convite comum com live ativo exibe placa protegida e preserva ordem dos links");
  commonLiveLanding.remove();
  landingLiveCount = 0;
  const noLiveCommon = createInviteLanding(inviteClient, "DEMO-2026");
  const noLiveDirect = createInviteLanding(inviteClient, "DEMO-2026", "bruno");
  document.body.append(noLiveCommon, noLiveDirect);
  await flush();
  const noLiveCommonLinks = Array.from(noLiveCommon.querySelectorAll<HTMLAnchorElement>(".invite-copy a")).map(link => `${link.textContent}|${link.getAttribute("href")}`);
  check(!noLiveCommon.querySelector(".invite-summary .invite-locked")
    && !noLiveDirect.querySelector(".invite-summary .invite-locked")
    && noLiveCommon.querySelector(".invite-summary")?.textContent?.includes("8 membros")
    && !noLiveCommon.querySelector(".invite-summary")?.textContent?.includes("ao vivo agora")
    && noLiveCommonLinks[0] === "Entrar pelo navegador|/watch?invite=DEMO-2026",
    "Convite sem live ativo não exibe placa protegida e usa Entrar pelo navegador");
  noLiveCommon.remove();
  noLiveDirect.remove();
  inviteClient.listInvites = async () => [{ code:"DEMO-2026", kind:"server", expires:Math.floor(Date.now()/1000)+86400, uses:2, max_uses:5, revoked:0 }];
  const inviteList = createInviteManager(inviteClient, "os") as HTMLDetailsElement;
  document.body.append(inviteList); inviteList.open = true;
  await flush();
  (window as any).inviteManagerUiHtml = inviteList.outerHTML;
  inviteList.remove();
  let opens=0;
  const oauthClient = new MadClient(location.origin);
  oauthClient.providers = async () => ({discord:true,google:false,firstUser:false});
  oauthClient.beginOAuth = async () => ({url:"https://hub.example.test/auth/discord/start?challenge=abc",verifier:"v"});
  oauthClient.awaitOAuth = (_verifier: string, signal: AbortSignal) => new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(new DOMException("abort","AbortError")), {once:true}));
  const oauthLogin = createLogin(oauthClient, {openUrl(){opens++;return Promise.resolve(false);},onLoggedIn(){}});
  document.body.append(oauthLogin); await flush();
  Array.from(oauthLogin.querySelectorAll<HTMLButtonElement>("button")).find(b=>b.textContent==="Continuar com Discord")!.click();
  await flush(); await flush();
  const waitBox = oauthLogin.querySelector<HTMLElement>(".oauth-wait")!;
  const waitButtons = () => Array.from(waitBox.querySelectorAll<HTMLButtonElement>("button")).map(b=>b.textContent?.trim());
  check(opens===1 && waitBox.textContent?.includes("Não foi possível abrir o navegador") && waitButtons().join("|")==="Abrir no navegador|Copiar link|Cancelar", "Login pelo navegador avisa falha ao abrir e oferece reabrir e copiar o link");
  Array.from(waitBox.querySelectorAll<HTMLButtonElement>("button")).find(b=>b.textContent?.includes("Abrir no navegador"))!.click(); await flush();
  check(opens===2, "Abrir no navegador tenta de novo com o mesmo link");
  Array.from(waitBox.querySelectorAll<HTMLButtonElement>("button")).find(b=>b.textContent?.includes("Copiar link"))!.click();
  await new Promise(resolve=>setTimeout(resolve,50)); await flush();
  check(waitButtons().some(text=>text==="Copiado"||text==="Não foi possível copiar"), "Copiar link informa o resultado");
  Array.from(waitBox.querySelectorAll<HTMLButtonElement>("button")).find(b=>b.textContent==="Cancelar")!.click(); await flush();
  check(!oauthLogin.querySelector(".oauth-wait"), "Cancelar encerra a espera do login");
  oauthLogin.remove();
  let hides=0;
  showTrayNotice(async()=>{hides++;});
  const trayDialog=document.querySelector<HTMLDialogElement>("#tray-notice")!;
  check(trayDialog.open&&trayDialog.textContent?.includes("Encerrar live")&&document.activeElement?.textContent==="Continuar no app", "Primeiro fechamento explica bandeja, preserva janela e inicia foco em continuar");
  (window as any).trayUiHtml=trayDialog.outerHTML;
  trayDialog.querySelectorAll<HTMLButtonElement>("button")[1]!.click();await flush();
  check(hides===1&&!document.querySelector("#tray-notice"), "Confirmação da bandeja oculta somente pela ação explícita");
  const liveControlsActions: string[] = [];
  const liveControls = createLiveControls(async action => { liveControlsActions.push(action); }, async () => { liveControlsActions.push("open"); });
  const liveControlsState = { phase:"live", session_id:20, publishing:true, publishing_connected:true, source:"Janela do teste",
    width:1920, height:1080, fps:60, audio_active:1, privacy_supported:true } as any;
  liveControls.render(liveControlsState);
  document.body.append(liveControls.root);
  (window as any).trayEndingCapture = [];
  for (const state of ["ending", "ended", "failed"] as const) {
    liveControls.render({ ...liveControlsState, ending: { state, deadlineMs: state === "ending" ? Date.now() + 5000 : null } });
    const notice = liveControls.root.querySelector<HTMLElement>(".tray-ending")!;
    (window as any).trayEndingCapture.push(notice.outerHTML);
    if (state === "ending") {
      const panelStop = [...liveControls.root.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "Encerrar live")!;
      panelStop.click();
      check(panelStop.disabled && panelStop.getAttribute("aria-disabled") === "true" && panelStop.title === "Encerrando…" && !liveControlsActions.includes("cancel_end"), "Botão da bandeja fica desabilitado durante ending sem cancelar");
    }
    if (state === "failed") {
      const panelStop = [...liveControls.root.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "Encerrar live")!;
      panelStop.click();
      check(panelStop.disabled && panelStop.getAttribute("aria-disabled") === "true" && panelStop.title === "Use Tentar novamente" && liveControlsActions.at(-1) !== "request_end", "Botão da bandeja fica desabilitado durante failed");
      check(document.activeElement === notice.querySelector("button"), "Falha na bandeja foca Tentar novamente");
    }
    check(!notice.hidden && notice.textContent?.includes(state === "ending" ? "Encerrando live…" : state === "ended" ? "Live encerrada" : "Não foi possível encerrar."), `Bandeja mostra ${state}`);
  }
  liveControls.render({ ...liveControlsState, ending: null });
  [...liveControls.root.querySelectorAll("button")].find(button => button.textContent === "Encerrar live")!.click();
  check(liveControlsActions.pop() === "request_end", "Botão da bandeja chama request_end");
  [...liveControls.root.querySelectorAll("button")].find(button => button.textContent==="Pausar imagem")!.click();
  check(liveControlsActions.join()==="pause" && liveControls.root.textContent?.includes("Conexão estável"), "O painel da bandeja usa os controles e a conexão da live existente");
  const localViewers = liveControls.root.querySelector<HTMLElement>('[aria-label="Quem assiste"]')!;
  const localTime = liveControls.root.querySelector<HTMLElement>(".live-controls-time")!;
  liveControls.renderViewers({sessionId: 19, connections: 1, names: ["Sessão anterior"]});
  check(localViewers.hidden && !localViewers.textContent, "A bandeja descarta nomes de outra sessão");
  liveControls.renderViewers({sessionId: 20, connections: 2, names: ["Pessoa de teste (2 conexões)"]});
  check(!localViewers.hidden && localViewers.textContent?.includes("Pessoa de teste (2 conexões)")
    && localViewers.textContent.includes("1 pessoa assistindo"), "A bandeja mostra os nomes e conexões da live atual");
  liveControls.render({ ...liveControlsState, preview_jpeg_base64:"R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==" });
  liveControls.renderViewers({ sessionId: 19, connections: 1, names: ["Sessão anterior"], since: Date.now() - 400_000 });
  check(localTime.hidden, "A bandeja descarta o tempo de outra sessão");
  liveControls.renderViewers({ sessionId: 20, connections: 3, names: ["Edu", "Hugo", "Fabi"], since: Date.now() - 761_000,
    viewers: [
      { name: "Edu", avatarUrl: "/fixtures/edu.jpg" },
      { name: "Hugo", avatarUrl: null },
      { name: "Fabi", avatarUrl: "/fixtures/fabi.jpg" },
    ] });
  const localAvatars = [...localViewers.querySelectorAll(".live-controls-avatar")];
  check(!localTime.hidden && localTime.textContent === "12:41", "O chip do tempo usa o since do payload");
  check(localAvatars.length === 3 && localAvatars[0].querySelector("img")?.getAttribute("src") === "/fixtures/edu.jpg"
    && !localAvatars[1].querySelector("img") && Boolean(localAvatars[1].textContent?.trim())
    && Boolean(localAvatars[2].querySelector("img")), "A bandeja usa a foto quando o payload traz avatarUrl e iniciais quando não traz");
  const firstTime = localTime.textContent;
  await new Promise(resolve => setTimeout(resolve, 2100));
  check(localTime.textContent !== firstTime, "O chip do tempo atualiza a cada segundo");
  liveControls.renderViewers({ sessionId: 20, connections: 1, names: ["Pessoa de teste"] });
  check(localTime.hidden, "Sem since, o chip do tempo fica oculto");
  liveControls.renderViewers({ sessionId: 20, connections: 1, names: ["Pessoa antiga"] });
  check(localViewers.textContent?.includes("Pessoa antiga") && Boolean(localViewers.querySelector(".live-controls-avatar"))
    && !localViewers.querySelector(".live-controls-avatar img"), "Payload antigo, só com names, continua mostrando iniciais");
  (window as any).liveControlsUiHtml = liveControls.root.outerHTML;
  liveControls.render({phase: "idle"} as any);
  check(localViewers.hidden && !localViewers.textContent, "Encerrar a live limpa os nomes na bandeja");
  liveControls.root.remove();
  await checkFriends(check, flush);
  await checkShareResolution(check, flush);
  await checkShareChanges(check, flush);
  await checkShareFlow(check, flush, event => {
    const socket = Socket.instances.findLast(item => {
      const url = new URL(item.url);
      return url.pathname === "/api/stream/ws" && url.searchParams.get("owner") === "host";
    })!;
    socket.onmessage({ data: JSON.stringify(event) });
  });
  await checkShareHistory(check, flush);
  await checkMiniPlayer(check, flush);
  check(!setWatchKey("mute", "f") && watchKey("mute")==="m", "Tecla de outra ação preserva o atalho anterior");
  check(setWatchKey("mute", "v") && watchKey("mute")==="v", "O atalho editado é usado pelo player");
  setWatchKey("mute", "m");
  const appSession=appClient.session,appRequest=appClient.request,appIce=appClient.iceServers;
  appClient.session=client.session;appClient.request=client.request.bind(client);appClient.iceServers=client.iceServers.bind(client);
  const watchView=createWatchView(()=>watchView.show?.(),()=>{},()=>{},()=>{});
  document.body.append(watchView.root,watchView.compact);
  try {
    watchView.show?.();watchView.watch({username:'compact-test',displayName:'Nome do compacto'});await flush();
    const video=watchView.panel.root.querySelector('video')!,stream=video.srcObject,roomCount=Room.instances.length;
    watchView.hide?.();
    check(!watchView.compact.hidden && video.srcObject===stream && Room.instances.length===roomCount,
      "Navegar preserva o mesmo vídeo e a conexão no cartão compacto");
    watchView.compact.querySelector<HTMLButtonElement>('[aria-label="Expandir"]')!.click();
    check(watchView.compact.hidden && watchView.root.contains(video), "Expandir devolve o mesmo palco ao teatro");
    watchView.hide?.();
    watchView.compact.querySelector<HTMLButtonElement>(".watch-compact-footer button")!.click();
    check(watchView.compact.hidden && watchView.root.contains(video), "Voltar devolve o mesmo palco ao teatro");
    watchView.hide?.();
    watchView.compact.querySelector<HTMLButtonElement>('[aria-label="Fechar player"]')!.click();
    check(watchView.compact.hidden && watchView.panel.count===0, "Fechar o cartão encerra a reprodução");
  } finally { watchView.dispose?.();watchView.root.remove();watchView.compact.remove();appClient.session=appSession;appClient.request=appRequest;appClient.iceServers=appIce; }
  const failedMini=createWatchLayout(client,{popout:async()=>{throw Error('Janela de teste indisponível');}});
  document.body.append(failedMini.root);
  try {
    failedMini.watch({username:'mini-test',displayName:'Pessoa do teste'});await flush();
    await failedMini.openMiniPlayer();await flush();
    check(!failedMini.root.querySelector<HTMLElement>('.watch-action-error')!.hidden
      && failedMini.root.querySelector('.watch-action-error')!.textContent?.includes('Tente novamente'),
      'Falha de mini-player é visível sobre o vídeo sem exigir abrir ajuda');
  } finally { failedMini.dispose();failedMini.root.remove(); }
  const previousInternals=(window as any).__TAURI_INTERNALS__;
  const shortcutStorage = "ms.live-shortcuts";
  let portalResponse = ["registered", "registered", "registered"];
  let portalCalls = 0;
  (window as any).__TAURI_INTERNALS__ = { invoke: async (command: string) => {
    if (command === "shortcut_platform") return "portal";
    if (command === "configure_live_shortcuts") { portalCalls++; return portalResponse; }
    throw Error(`Comando inesperado: ${command}`);
  }};
  const previousTauriFlag = (window as any).isTauri;
  (window as any).isTauri = true;
  const shortcuts = createShortcutSettings();
  (window as any).isTauri = previousTauriFlag;
  document.body.append(shortcuts);
  try {
    await flush();
    check(shortcuts.querySelector(".shortcut-cases")?.textContent?.includes("Outros casos")
      && shortcuts.textContent?.includes("Linux X11: igual ao Windows."),
      "A nota dos outros sistemas fica visível ao lado do banner");
    const register = [...shortcuts.querySelectorAll("button")].find(button => button.textContent === "Registrar no sistema")!;
    const edit = shortcuts.querySelector<HTMLButtonElement>('.shortcut-row button')!;
    const statuses = () => [...shortcuts.querySelectorAll('.shortcut-row [role="status"]')].slice(0,3).map(item => item.textContent).join();
    const keys = (button: HTMLButtonElement) => [...button.querySelectorAll("kbd")].map(node => node.textContent).join("+");
    const editFirst = () => {
      edit.click();
      edit.dispatchEvent(new KeyboardEvent("keydown", { key: "F9", code: "F9", ctrlKey: true, shiftKey: true, bubbles: true }));
    };
    register.click(); await flush();
    const saved = localStorage.getItem(shortcutStorage);
    check(portalCalls === 1 && saved?.includes("Ctrl+Shift+P") && statuses() === "Registrado,Registrado,Registrado",
      "Sessão completa do portal confirma e salva os três atalhos");
    portalResponse = ["registered", "refused", "registered"];
    editFirst(); await flush();
    check(portalCalls === 2 && saved === localStorage.getItem(shortcutStorage) && keys(edit) === "Ctrl+Shift+P"
      && statuses() === "Registrado,Registrado,Registrado" && shortcuts.textContent?.includes("Os atalhos anteriores foram mantidos"),
      "Resposta parcial com sessão anterior mantém as teclas e os estados ativos");
    register.click(); await flush();
    check(portalCalls === 3 && saved === localStorage.getItem(shortcutStorage)
      && statuses() === "Registrado,Registrado,Registrado", "Registrar sem editar também preserva a sessão anterior após recusa");
    portalResponse = ["registered", "registered", "registered"];
    editFirst(); await flush();
    check(portalCalls === 4 && localStorage.getItem(shortcutStorage)?.includes("Ctrl+Shift+F9")
      && keys(edit) === "Ctrl+Shift+F9" && !shortcuts.textContent?.includes("Os atalhos anteriores foram mantidos"),
      "Troca completa posterior salva o novo atalho e limpa o aviso de recusa");
  } finally {
    shortcuts.remove();
    localStorage.removeItem(shortcutStorage);
    (window as any).__TAURI_INTERNALS__ = previousInternals;
  }
  const decodeCalls:any[]=[];let decodeFail=false;
  (window as any).__TAURI_INTERNALS__={invoke:async(command:string,args:any)=>{
    decodeCalls.push({command,args});
    if(command==='get_settings')return {quality_height:720,quality_fps:30,software_video_decode:false};
    if(command==='set_software_video_decode'){if(decodeFail)throw Error('fixture');return;}
    throw Error('Comando não esperado');
  }};
  const decodeUpdates=createUpdateController({check:async()=>null,prepareInstall:async()=>{throw Error('Não deve instalar');}});
  const decodeSettings=createSettingsView(async()=>{},decodeUpdates);
  document.body.append(decodeSettings.root);await flush();
  [...decodeSettings.root.querySelectorAll<HTMLButtonElement>('.settings-nav button')].find(button=>button.textContent==='Reprodução de vídeo')!.click();
  const decodeInput=Array.from(decodeSettings.root.querySelectorAll("label")).find(label=>label.textContent?.includes("Modo de compatibilidade"))!.querySelector<HTMLInputElement>("input")!;
  check(!decodeInput.disabled&&!decodeInput.checked,"Modo de compatibilidade respeita preferência anterior e mantém hardware por padrão");
  decodeInput.checked=true;decodeInput.dispatchEvent(new Event('change'));await flush();
  check(decodeCalls.at(-1).command==='set_software_video_decode'&&decodeCalls.at(-1).args.enabled===true&&decodeSettings.root.textContent?.includes('Preferência salva'),"Modo de compatibilidade salva sem parar live ou reiniciar automaticamente");
  decodeFail=true;decodeInput.checked=false;decodeInput.dispatchEvent(new Event('change'));await flush();
  check(decodeInput.checked&&!decodeInput.disabled&&decodeSettings.root.textContent?.includes('Não foi possível salvar'),"Falha ao salvar compatibilidade restaura checkbox e permite tentar novamente");
  decodeSettings.dispose?.();decodeUpdates.dispose();decodeSettings.root.remove();(window as any).__TAURI_INTERNALS__=previousInternals;
  for (const [av1Available, av1Saved, label] of [
    [true, false, 'H.264 selecionado'],
    [true, true, 'AV1 selecionado'],
    [false, true, 'AV1 indisponível'],
  ] as const) {
    const formatCalls: Array<{command:string;args:any}> = [];
    (window as any).__TAURI_INTERNALS__ = { ...(previousInternals ?? {}), invoke: async (command: string, args?: any) => {
      formatCalls.push({ command, args });
      if (command === 'get_settings') return { quality_height: 1080, quality_fps: 60, software_video_decode: false, av1_enabled: av1Saved };
      if (command === 'list_monitors') return { windows: [], monitors: [], nvenc_available: true, nvenc_av1_available: av1Available };
      return null;
    }};
    const fmtUpdates = createUpdateController({ check: async () => null, prepareInstall: async () => {} });
    const fmtSettings = createSettingsView(async () => {}, fmtUpdates);
    document.body.append(fmtSettings.root);
    await flush();
    [...fmtSettings.root.querySelectorAll<HTMLButtonElement>('.settings-nav button')].find(b => b.textContent === 'Minha transmissão')!.click();
    const h264Radio = fmtSettings.root.querySelector<HTMLInputElement>('input[name="video-format"][value="h264"]')!;
    const av1Radio = fmtSettings.root.querySelector<HTMLInputElement>('input[name="video-format"][value="av1"]')!;
    const av1NoteEl = fmtSettings.root.querySelector<HTMLElement>('.video-format-note')!;
    const av1ReasonEl = fmtSettings.root.querySelector<HTMLElement>('#video-format-av1-reason')!;
    if (av1Available && !av1Saved) {
      check(h264Radio.checked && !av1Radio.checked && !av1Radio.disabled && av1NoteEl.hidden && av1ReasonEl.hidden, `${label}: H.264 marcado e AV1 disponível`);
      av1Radio.checked = true; av1Radio.dispatchEvent(new Event('change')); await flush();
      const savedCall = formatCalls.findLast(c => c.command === 'set_av1_enabled');
      check(savedCall?.args?.enabled === true && !av1NoteEl.hidden, `${label}: trocar para AV1 salva e exibe nota`);
    } else if (av1Available && av1Saved) {
      check(av1Radio.checked && !h264Radio.checked && !av1NoteEl.hidden, `${label}: AV1 marcado com nota`);
      h264Radio.checked = true; h264Radio.dispatchEvent(new Event('change')); await flush();
      const savedCall = formatCalls.findLast(c => c.command === 'set_av1_enabled');
      check(savedCall?.args?.enabled === false && av1NoteEl.hidden, `${label}: voltar para H.264 salva e oculta nota`);
    } else {
      check(h264Radio.checked && !av1Radio.checked && av1Radio.disabled && av1Radio.getAttribute('aria-disabled') === 'true' && av1Radio.getAttribute('aria-describedby') === 'video-format-av1-reason' && !av1ReasonEl.hidden && !formatCalls.some(c => c.command === 'set_av1_enabled'), `${label}: exibe H.264 sem regravar preferência e mostra motivo`);
    }
    fmtSettings.dispose?.(); fmtUpdates.dispose(); fmtSettings.root.remove();
  }
  (window as any).__TAURI_INTERNALS__=previousInternals;
  (window as any).settingsUiHtml=decodeSettings.root.outerHTML;
  for (const [label, name] of [["Aparência", "appearance"], ["Atalhos", "shortcuts"], ["Atualizações", "updates"]]) {
    [...decodeSettings.root.querySelectorAll<HTMLButtonElement>(".settings-nav button")].find(button => button.textContent===label)!.click();
    (window as any)[name+"UiHtml"]=decodeSettings.root.outerHTML;
  }
  const updateCalls:string[]=[];
  let failDownload=true,failPrepare=true,failInstall=true;
  const updateResource={version:"fixture",close:async()=>{updateCalls.push("close");},
    download:async()=>{updateCalls.push("download");if(failDownload)throw Error("rede de teste");},
    install:async()=>{updateCalls.push("install");if(failInstall)throw Error("instalador de teste");}};
  const settingsUpdates=createUpdateController({
    check:async()=>{updateCalls.push("check");return updateResource;},
    prepareInstall:async()=>{updateCalls.push("prepare");if(failPrepare)throw Error("preparacao de teste");},
  });
  const settings=createSettingsView(async()=>{},settingsUpdates);
  document.body.append(settings.root);await settingsUpdates.check();await flush();
  const settingsSection=(title:string)=>[...settings.root.querySelectorAll<HTMLButtonElement>('.settings-nav button')].find(button=>button.textContent===title)!;
  check(settings.root.querySelectorAll('.settings-panel:not([hidden])').length===1,"Conta apresenta uma única seção por vez");
  settingsSection('Aparência').click();
  check(settings.root.querySelector('.settings-panel:not([hidden])')?.getAttribute('aria-label')==='Aparência'
    && document.activeElement?.textContent==='Aparência',"Navegação revela a seção escolhida e leva foco ao título");
  settings.hide?.();settings.show?.();
  check(settingsSection('Aparência').getAttribute('aria-current')==='true',"Voltar à Conta preserva a seção escolhida");
  const previousTheme = localStorage.getItem('ms.theme');
  const themeButton = (label: string) => [...settings.root.querySelectorAll<HTMLButtonElement>('[aria-label="Tema da interface"] button')].find(button => button.querySelector('.theme-card-head')?.textContent === label)!;
  const videoSurface = document.createElement('div'); videoSurface.className = 'stage'; document.body.append(videoSurface);
  themeButton('Papel').click();
  check(currentTheme() === 'light' && localStorage.getItem('ms.theme') === 'light' && videoSurface.dataset.theme === 'dark', 'Papel é persistido e mantém controles sobre vídeo escuros');
  document.documentElement.dataset.theme = 'dark'; initializeTheme();
  check(currentTheme() === 'light', 'Reabrir a interface restaura o tema salvo');
  themeButton('Alto contraste').click();
  check(currentTheme() === 'contrast' && videoSurface.dataset.theme === 'contrast', 'Alto contraste também é aplicado aos controles de vídeo');
  const savePreference = Storage.prototype.setItem;
  Storage.prototype.setItem = () => { throw Error('Armazenamento indisponível'); };
  try {
    themeButton('Cinema').click();
    check(currentTheme() === 'contrast' && themeButton('Alto contraste').getAttribute('aria-checked') === 'true' && settings.root.textContent?.includes('Não foi possível salvar o tema'), 'Falha de armazenamento conserva o tema aplicado e a seleção da conta');
  } finally { Storage.prototype.setItem = savePreference; }
  videoSurface.remove(); setTheme('dark');
  if (previousTheme === null) localStorage.removeItem('ms.theme'); else localStorage.setItem('ms.theme', previousTheme);
  {
    setTheme('light');
    const paperPanel = createWatchPanel(client);
    paperPanel.root.style.width = '640px';
    document.body.append(paperPanel.root);
    try {
      const diagnostics = paperPanel.root.querySelector<HTMLElement>('.watch-diagnostics')!;
      const summary = diagnostics.querySelector<HTMLElement>('summary')!;
      check(diagnostics.dataset.theme === 'dark' && getComputedStyle(summary).color === 'rgb(244, 245, 247)',
        'Detalhes da live mantêm texto claro sobre o vidro escuro no tema Papel');
      const watchPill = paperPanel.root.querySelector<HTMLElement>('.who .ultra-pill')!;
      paperPanel.setCompact(true, 'geral', { since: Math.floor(Date.now() / 1000) - 60, ultra: true } as any);
      paperPanel.root.dataset.state = 'playing';
      paperPanel.setCompact(false, 'geral', { since: Math.floor(Date.now() / 1000) - 60, ultra: true } as any);
      paperPanel.setImmersive(true, 'geral', { since: Math.floor(Date.now() / 1000) - 60, ultra: true } as any);
      check(!watchPill.hidden, 'Tela 07 exibe pílula Ultra quando stream tem ultra:true');
      paperPanel.setImmersive(true, 'geral', { since: Math.floor(Date.now() / 1000) - 60 } as any);
      check(watchPill.hidden, 'Tela 07 oculta pílula Ultra quando stream não é Ultra');
    } finally {
      paperPanel.dispose(); paperPanel.root.remove();
    }
    setTheme('dark');
  }
  {
    const compact = document.createElement('aside');
    compact.className = 'watch-compact';
    const panel = document.createElement('div');
    panel.className = 'watch-panel';
    const notice = document.createElement('div');
    notice.className = 'banner info';
    notice.textContent = 'Sua própria transmissão fica sempre sem som para evitar eco.';
    panel.append(notice); compact.append(panel); document.body.append(compact);
    try {
      const expanded = notice.cloneNode(true) as HTMLElement;
      document.body.append(expanded);
      check(notice.getClientRects().length === 0 && expanded.getClientRects().length > 0,
        'Aviso de eco fica fora do cartão compacto e continua visível no player expandido');
      expanded.remove();
    } finally { compact.remove(); }
  }
  {
    const channelMain = document.createElement('div');
    channelMain.className = 'channel-main';
    channelMain.style.width = '900px';
    const featured = document.createElement('article');
    featured.className = 'channel-featured tile';
    const info = document.createElement('div');
    info.className = 'info';
    const primary = document.createElement('button');
    primary.type = 'button'; primary.className = 'btn primary'; primary.textContent = 'Assistir';
    info.append(primary); featured.append(info); channelMain.append(featured); document.body.append(channelMain);
    try {
      const watchWidth = primary.getBoundingClientRect().width;
      primary.textContent = 'Voltar à transmissão';
      const longWidth = primary.getBoundingClientRect().width;
      check(Math.abs(watchWidth - 108) < 0.5 && longWidth > 108 && primary.scrollWidth <= primary.clientWidth,
        'Botão do destaque mantém 108 px em Assistir e expande sem vazar em Voltar à transmissão');
    } finally { channelMain.remove(); }
  }
  check(updateCalls.join(",")==="check","Consulta automatica de atualizacao nao baixa nem instala");

  check(updateCalls.join(',')==='check'&&!settings.root.querySelector('.settings-links')&&!!settings.root.querySelector('.settings-sections'),"Navegação da Conta preserva estado do updater");
  settingsSection('Atualizações').click();
  const installUpdate=Array.from(settings.root.querySelectorAll<HTMLButtonElement>("button")).find(b=>b.textContent==="Atualizar e reiniciar")!;
  installUpdate.click();await flush();
  check(updateCalls.join(",")==="check,download"&&settings.root.textContent!.includes("Não foi possível instalar"),"Falha no download nao interrompe o engine nem instala pacote");
  failDownload=false;installUpdate.click();await flush();
  check(updateCalls.join(",")==="check,download,download,prepare"&&!installUpdate.disabled,"Falha ao preparar instalacao permite tentar novamente sem executar instalador");
  failPrepare=false;installUpdate.click();installUpdate.click();await flush();
  check(updateCalls.join(",")==="check,download,download,prepare,prepare,install","Pacote validado e reutilizado e prepara engine antes de uma unica instalacao");
  check(!installUpdate.disabled&&settings.root.textContent!.includes("Não foi possível instalar"),"Falha do instalador devolve os controles para nova tentativa");
  failInstall=false;installUpdate.click();await flush();
  check(updateCalls.filter(call=>call==="download").length===2&&updateCalls.filter(call=>call==="install").length===2,"Retry do instalador reutiliza o pacote sem repetir download");
  settings.dispose?.();settingsUpdates.dispose();settings.root.remove();
  check(updateCalls.at(-1)==="close","Encerrar Conta libera o recurso do updater");
  let finishUpdate:any;
  let lateClosed=false;
  const lateUpdates=createUpdateController({
    check:()=>new Promise(resolve=>{finishUpdate=resolve;}),prepareInstall:async()=>{throw Error("nao deve preparar");},
  });
  const lateSettings=createSettingsView(async()=>{},lateUpdates);
  document.body.append(lateSettings.root);void lateUpdates.check();await flush();lateSettings.dispose?.();lateUpdates.dispose();
  finishUpdate({...updateResource,close:async()=>{lateClosed=true;}});await flush();
  check(lateClosed,"Resposta tardia de atualizacao apos logout e fechada sem reabrir instalacao");
  lateSettings.root.remove();
  let finishDownload:any;
  let preparedAfterDispose=false;
  const disposedUpdates=createUpdateController({
    check:async()=>({...updateResource,download:()=>new Promise<void>(resolve=>{finishDownload=resolve;})}),
    prepareInstall:async()=>{preparedAfterDispose=true;},
  });
  const disposedSettings=createSettingsView(async()=>{},disposedUpdates);
  document.body.append(disposedSettings.root);await disposedUpdates.check();await flush();
  Array.from(disposedSettings.root.querySelectorAll<HTMLButtonElement>("button")).find(b=>b.textContent==="Atualizar e reiniciar")!.click();
  await flush();disposedSettings.dispose?.();disposedUpdates.dispose();finishDownload();await flush();
  check(!preparedAfterDispose,"Sair da conta durante download impede preparacao e instalacao tardias");
  disposedSettings.root.remove();
  let noticeScheduled=0;
  const noticeStatus={kind:"available" as const,version:"0.2.0",currentVersion:"0.1.25",date:null};
  const notice=createUpdateNotice({
    status:noticeStatus,live:true,prefs:{autoCheck:true,autoDownload:false},
    setPrefs(){},setLive(){},scheduleInstall(){noticeScheduled++;},cancelInstall(){},
    check:async()=>{},install:async()=>{},start(){},dispose(){},
    subscribe:fn=>{fn(noticeStatus);return()=>{};},
  });
  document.body.append(notice.root);notice.setLive(true);
  const noticeButtons=[...notice.root.querySelectorAll<HTMLButtonElement>(".update-actions button")].map(b=>b.textContent);
  check(noticeButtons.length===2&&noticeButtons[0]==="Depois"&&noticeButtons[1]==="Instalar ao encerrar a live","Aviso de atualização ao vivo mostra só Depois e Instalar ao encerrar a live");
  notice.root.querySelector<HTMLButtonElement>(".update-actions button.primary")!.click();
  check(noticeScheduled===1,"Botão principal do aviso ao vivo agenda a instalação");
  notice.dispose();
  const adminCalls:any[]=[];
  const adminStatus={mode:"auto",provider:"livekit",health:{cloudflare:{status:"down",latencyMs:10,errorRate:1},livekit:{status:"healthy",latencyMs:5,errorRate:0}},usage:{bytes:{cloudflare:900e9,livekit:100e9},quotaBytes:1e12,threshold:0.9,resetsAt:Date.UTC(2026,10,1),quotaEnforced:false as boolean|undefined,updatedAt:undefined as number|undefined},transitions:[{at:Date.UTC(2026,9,31),from:"cloudflare",to:"livekit",reason:"usage-threshold"}]};
  const admin=createSfuAdminPanel({request:async(_method:any,path:any,body:any)=>{
    adminCalls.push({path,body});
    if(body?.mode)adminStatus.mode=body.mode;
    return structuredClone(adminStatus) as never;
  }});
  document.body.append(admin.root);admin.show();await flush();
  check(!admin.root.hidden&&admin.root.textContent!.includes("90 % da cota gratuita")&&admin.root.textContent!.includes("limite de uso estimado"),"Admin mostra uso do mês e aviso de troca");
  const probes=[...admin.root.querySelectorAll(".probe")];
  check(probes.length===3
    &&probes[0]!.textContent!.includes("Cloudflare")&&probes[0]!.querySelector(".probe-state")?.textContent==="Indisponível"
    &&probes[1]!.textContent!.includes("LiveKit, região padrão")&&probes[1]!.querySelector(".probe-state")?.textContent==="Saudável"
    &&probes[2]!.textContent!.includes("TURN reserva")&&probes[2]!.textContent!.includes("—")&&probes[2]!.querySelector(".probe-state")?.textContent==="Sem dado",
    "Admin mostra as três sondas com estado em palavra");
  const adminMode=admin.root.querySelector("select")!;
  adminMode.value="cloudflare";adminMode.dispatchEvent(new Event("change"));await flush();
  check(adminCalls.at(-1).body.mode==="cloudflare","Admin permite forçar provedor sem redeploy");
  adminStatus.usage.updatedAt=Date.now()-5*60_000;
  adminMode.value="auto";adminMode.dispatchEvent(new Event("change"));await flush();
  check(admin.root.classList.contains("sfu-panel")&&admin.root.textContent!.includes("estimado, atualizado há 5 min")&&!admin.root.querySelector("button"),"Admin mostra quando o uso foi contado e não tem botão manual");
  admin.dispose();admin.root.remove();
  const forbidden=createSfuAdminPanel({request:async()=>{throw new ApiFailure(403,"sem_permissao","Sem acesso");}});
  document.body.append(forbidden.root);forbidden.show();await flush();
  check(forbidden.root.hidden,"Painel administrativo permanece oculto para outras contas");
  forbidden.dispose();forbidden.root.remove();
  let finish:any;
  const lateAdmin=createSfuAdminPanel({request:()=>new Promise(resolve=>{finish=resolve;})});
  document.body.append(lateAdmin.root);lateAdmin.show();lateAdmin.dispose();finish(adminStatus);await flush();
  check(lateAdmin.root.hidden,"Consulta tardia não reabre painel administrativo encerrado");
  lateAdmin.root.remove();
  let adds=0;
  const layout=createWatchLayout(client,{onAdd:()=>{adds++;}});
  document.body.append(layout.root);
  const directory=createServers(client,{watchCount:()=>layout.count,watchLabel:username=>layout.actionLabel(username),onWatch:stream=>layout.watch(stream)});
  const liveUser=(username:string)=>({id:username,username,displayName:username,avatar:null,online:true,live:{since:Date.now()-180000,title:"Teste",viewers:0}});
  directory.select({serverId:"test",serverName:"Teste",channelId:"test",channelName:"Geral"});
  const showDirectoryLives = (names: string[]) => directory.update({servers:[{id:"test",name:"Teste",role:"member",members:[],channels:[{id:"test",name:"Geral",live:names.map(liveUser)}]}]} as any);
  showDirectoryLives(["bob","carol","dave"]);
  const directoryButtons=()=>Array.from(directory.root.querySelectorAll<HTMLButtonElement>('[data-focuskey^="watch-"]'));
  check(!directory.root.querySelector('[data-focuskey="channel-rename"]') && !directory.root.querySelector('[data-focuskey="server-remove"]'),"Membro não recebe ações administrativas nos menus contextuais");
  const ownerClient=new MadClient(location.origin,client.session);
  const ownerSnapshot={me:client.session!.user,friends:[],incoming:[],outgoing:[],servers:[{id:"owner-server",name:"Servidor de teste",role:"owner",members:[{...client.session!.user,role:"owner",online:true},{id:"bruno",username:"bruno",displayName:"Bruno",avatar:null,role:"member",online:false}],channels:[{id:"general",name:"Geral",live:[]},{id:"second",name:"Segundo",live:[]}]}]};
  let renames=0;
  ownerClient.renameChannel=async(_server,_channel,name)=>{renames++;ownerSnapshot.servers[0]!.channels[0]!.name=name;return structuredClone(ownerSnapshot) as any;};
  const shareTargets:any[]=[];const rosterWatches:unknown[]=[];let accountOpened=0;
  const dockActions: string[] = [];
  const ownerDirectory=createServers(ownerClient,{onShareControl:action=>dockActions.push(action),onWatch:stream=>{rosterWatches.push(stream);},onShare:target=>{shareTargets.push(target);},onSettings:()=>{accountOpened++;}});
  const ownerAlerts = document.body.lastElementChild as HTMLElement;
  ownerDirectory.select({serverId:"squad",serverName:"Squad",channelId:"general",channelName:"Geral"});
  document.body.append(ownerDirectory.root);ownerDirectory.update(ownerSnapshot as any);
  ownerDirectory.setConnected(true);
  ownerDirectory.update({ ...ownerSnapshot, servers: [...ownerSnapshot.servers, {
    id: "other-server", name: "Ranqueada", role: "member", members: [],
    channels: [{ id: "other-channel", name: "geral", live: [liveUser("nao-amigo")] }],
  }] } as any);
  const scrollStyle = document.createElement("style");
  scrollStyle.textContent = ".server-content .channel-main { max-height: 80px !important; overflow-y: auto; }";
  document.head.append(scrollStyle);
  const beforeAll = ownerDirectory.root.querySelector<HTMLElement>(".channel-main")!;
  beforeAll.scrollTop = 40;
  const savedScroll = beforeAll.scrollTop;
  const seeAll = ownerDirectory.root.querySelector<HTMLButtonElement>('[data-focuskey="other-servers-all"]')!;
  seeAll.focus({ preventScroll: true }); seeAll.click();
  check(ownerDirectory.root.querySelector('.other-lives-page')?.textContent?.includes('nao-amigo em Ranqueada, # geral'),
    "Ver tudo mostra live de pessoa que nao e amiga");
  ownerDirectory.root.querySelector<HTMLButtonElement>('[data-focuskey="other-lives-back"]')!.click();
  check(ownerDirectory.root.querySelector('[data-focuskey="channel-general"]')?.getAttribute('aria-current') === 'true'
    && document.activeElement === ownerDirectory.root.querySelector('[data-focuskey="other-servers-all"]')
    && savedScroll > 0 && ownerDirectory.root.querySelector<HTMLElement>(".channel-main")!.scrollTop === savedScroll,
    "Voltar restaura canal, rolagem e foco em Ver tudo");
  ownerDirectory.root.querySelector<HTMLButtonElement>('[data-focuskey="other-servers-all"]')!.click();
  ownerDirectory.update(ownerSnapshot as any);
  check(!ownerDirectory.root.querySelector('.other-lives-page')
    && !ownerDirectory.root.querySelector<HTMLElement>('.channel-topbar')?.hidden
    && document.activeElement === ownerDirectory.root.querySelector('.topbar-title h1')
    && ownerDirectory.root.querySelector<HTMLElement>(".channel-main")!.scrollTop === savedScroll,
    "Fim da última live externa fecha Ver tudo e foca o cabeçalho do canal");
  scrollStyle.remove();
  (window as any).emptyDirectoryUiHtml=ownerDirectory.root.outerHTML;
  ownerDirectory.root.querySelector<HTMLButtonElement>('[data-focuskey="share-here"]')!.click();
  ownerDirectory.root.querySelector<HTMLButtonElement>('[data-focuskey="empty-share"]')!.click();
  check(shareTargets.length===2&&shareTargets.every(target=>target.channelId==='general'),"Compartilhar no cabeçalho e no estado vazio usam o canal correto");
  ownerDirectory.root.querySelector<HTMLButtonElement>('[data-focuskey="account-settings"]')!.click();
  check(accountOpened===1,"Engrenagem do perfil abre a conta pelo callback real de navegação");
  const watchNode=ownerDirectory.root.querySelector('.channel-main');
  const memberToggle=ownerDirectory.root.querySelector<HTMLButtonElement>('[data-focuskey="toggle-members"]')!;
  memberToggle.click();
  check(ownerDirectory.root.querySelector<HTMLElement>('.server-members')!.hidden&&ownerDirectory.root.querySelector('.channel-main')===watchNode,"Botão do cabeçalho recolhe membros sem reconstruir o conteúdo");
  memberToggle.click();
  check(!ownerDirectory.root.querySelector<HTMLElement>('.server-members')!.hidden,"Botão de membros restaura o painel lateral");
  check(!ownerDirectory.root.querySelector('.server-navigation .server-join')&&!!ownerDirectory.root.querySelector('.server-add-menu .server-join'),"Entrar por convite fica no menu global de adicionar servidor");
  const ownUser = ownerClient.session!.user;
  const ownerInvites = [
    { code: "ACTIVE-1", kind: "server", expires: Math.floor(Date.now() / 1000) + 86400, max_uses: 5, uses: 1, revoked: 0, creator: { id: ownUser.id, displayName: ownUser.displayName, avatar: null } },
    { code: "OTHER-10", kind: "server", expires: Math.floor(Date.now() / 1000) + 2 * 86400, max_uses: 10, uses: 3, revoked: 0, creator: { id: "bruno", displayName: "Bruno", avatar: "data:image/gif;base64,R0lGODlhAQABAAAAACw=" } },
    { code: "LEGACY-1", kind: "server", expires: Math.floor(Date.now() / 1000) + 3 * 86400, max_uses: 5, uses: 0, revoked: 0, creator: null },
    { code: "EXPIRED-1", kind: "server", expires: Math.floor(Date.now() / 1000) - 60, max_uses: 5, uses: 0, revoked: 0 },
    { code: "FULL-1", kind: "server", expires: Math.floor(Date.now() / 1000) + 86400, max_uses: 3, uses: 3, revoked: 0 },
    { code: "REVOKED-1", kind: "server", expires: Math.floor(Date.now() / 1000) + 86400, max_uses: 5, uses: 0, revoked: 1 },
  ];
  let ownerListCalls = 0;
  let failRevoke = false;
  let holdRevoke = false;
  let resolveRevoke: (() => void) | null = null;
  let failRestore = false;
  let holdRestore = false;
  let resolveRestore: (() => void) | null = null;
  const noUndoToken = new Set<string>();
  const restoreCalls: { code: string; token: string }[] = [];
  const ownerRevokeCalls: string[] = [];
  ownerClient.listInvites = async () => { ownerListCalls++; return structuredClone(ownerInvites); };
  ownerClient.revokeInvite = async code => {
    ownerRevokeCalls.push(code);
    if (holdRevoke) await new Promise<void>(resolve => { resolveRevoke = resolve; });
    if (failRevoke) throw Error("Falha ao revogar convite");
    const item = ownerInvites.find(entry => entry.code === code);
    if (item) item.revoked = 1;
    return noUndoToken.has(code) ? { ok: true as const } : { ok: true as const, undoToken: `undo-${code}` };
  };
  ownerClient.restoreInvite = async (code, token) => {
    restoreCalls.push({ code, token });
    if (holdRestore) await new Promise<void>(resolve => { resolveRestore = resolve; });
    if (failRestore) throw Error("Falha ao desfazer a revogação");
    const item = ownerInvites.find(entry => entry.code === code);
    if (item) item.revoked = 0;
    return { ok: true as const };
  };
  const inviteCalls: { channel?: string; options?: { expiresInDays?: number; maxUses?: number } }[] = [];
  let failSecondInvite = false;
  let holdInvite = false;
  let resolveInvite: ((value: any) => void) | null = null;
  let forceServerDefaults = false;
  const shortDate = (ts: number) => { const d = new Date(ts * 1000); return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`; };
  const makeInviteResponse = (channel: string | undefined, options?: { expiresInDays?: number; maxUses?: number }) => {
    const days = forceServerDefaults ? 7 : (options?.expiresInDays ?? (channel === 'second' ? 3 : 7));
    const uses = forceServerDefaults ? 5 : (options?.maxUses ?? (channel === 'second' ? 4 : 5));
    const code = channel === 'second' ? 'SECOND-CODE' : `TEST-${days}D-${uses}U`;
    return {
      code,
      link: `https://example.invalid/i/${code}`,
      expiresAt: Math.floor(Date.now() / 1000) + days * 86400,
      maxUses: uses,
      destination: channel === 'second'
        ? { serverId: 'owner-server', serverName: 'Servidor de teste', channelId: 'second', channelName: 'Segundo' }
        : { serverId: 'owner-server', serverName: 'Servidor de teste', channelId: 'general', channelName: 'Geral' },
    };
  };
  ownerClient.createInvite = async (_server, channel, options) => {
    inviteCalls.push({ channel, options });
    if (holdInvite) return await new Promise(resolve => { resolveInvite = resolve; });
    if (channel === "second" && failSecondInvite) throw Error("Falha ao gerar convite de Segundo");
    return makeInviteResponse(channel, options);
  };
  const inviteAction=ownerDirectory.root.querySelector<HTMLButtonElement>('[data-focuskey="invite"]')!;
  inviteAction.focus();inviteAction.click();await flush();
  const inviteDialog=document.querySelector<HTMLDialogElement>('.server-dialog')!;
  const inviteLink=inviteDialog.querySelector<HTMLInputElement>('input[readonly]')!;
  const inviteChannelSelect=inviteDialog.querySelector<HTMLSelectElement>('[data-focuskey="invite-channel"]')!;
  const inviteDaysSelect=inviteDialog.querySelector<HTMLSelectElement>('[data-focuskey="invite-days"]')!;
  const inviteUsesSelect=inviteDialog.querySelector<HTMLSelectElement>('[data-focuskey="invite-uses"]')!;
  check(inviteDialog.open && !!inviteLink && inviteDialog.querySelector(`label[for="${inviteLink.id}"]`)?.textContent==="Link do convite" && !ownerDirectory.root.querySelector('input[readonly]'),"Convite abre em diálogo com rótulo visível, sem inserir painel no topo do diretório");
  check(inviteDialog.textContent?.includes(`Vale por 7 dias, até ${shortDate(Math.floor(Date.now() / 1000) + 7 * 86400)}, para 5 pessoas`),"Convite mostra validade, data e limite de usos iniciais");
  check(!!inviteChannelSelect && inviteDialog.querySelector(`label[for="${inviteChannelSelect.id}"]`)?.textContent==="Entra no canal" && inviteChannelSelect.value==="general"
    && !!inviteDaysSelect && inviteDialog.querySelector(`label[for="${inviteDaysSelect.id}"]`)?.textContent==="Vale por" && inviteDaysSelect.value==="7" && inviteDaysSelect.options.length===7
    && !!inviteUsesSelect && inviteDialog.querySelector(`label[for="${inviteUsesSelect.id}"]`)?.textContent==="Quantas pessoas" && inviteUsesSelect.value==="5" && inviteUsesSelect.options.length===10 && inviteUsesSelect.options[9].value==="10"
    && inviteCalls.length===1 && inviteCalls[0].channel==="general" && inviteCalls[0].options===undefined,
    "Seletores Entra no canal, Vale por e Quantas pessoas iniciam nos padrões do primeiro convite sem chamadas extras");
  const inviteRows=[...inviteDialog.querySelectorAll<HTMLElement>(".invite-option")].map(row=>row.querySelector("label")?.textContent);
  check(inviteDialog.classList.contains("invite-dialog") && inviteDialog.querySelector("h2")?.textContent==="Convidar pessoas para Servidor de teste"
    && inviteRows.join("|")==="Vale por|Quantas pessoas|Entra no canal" && inviteDialog.querySelector('[data-focuskey="close-invite"]')?.textContent==="Pronto"
    && document.activeElement===inviteDialog.querySelector('[data-focuskey="copy-invite"]')
    && !!(inviteLink.compareDocumentPosition(inviteDaysSelect) & Node.DOCUMENT_POSITION_FOLLOWING),
    "Diálogo comum segue a referência: título, link antes dos seletores, três linhas na ordem, Pronto e foco em Copiar");
  check(inviteDialog.querySelector(".invite-head [data-focuskey=\"close-invite-x\"]")?.getAttribute("aria-label")==="Fechar convite"
    && inviteDialog.querySelector(".invite-head + p")?.textContent==="Quem abrir o link entra no servidor e cai no # Geral. Funciona no app e no navegador."
    && inviteDialog.querySelector('[role="status"]')?.textContent===`Vale por 7 dias, até ${shortDate(Math.floor(Date.now() / 1000) + 7 * 86400)}, para 5 pessoas.`
    && inviteDialog.querySelector('[data-focuskey="copy-invite"]')?.textContent==="Copiar" && inviteLink.value==="example.invalid/i/TEST-7D-5U",
    "Cabeçalho tem ×, subtítulo com canal confirmado, validade abaixo do link e Copiar com ícone; URL sem https:// em repouso");
  const activeSection = inviteDialog.querySelector<HTMLElement>(".invite-active-section")!;
  check(!!activeSection && ownerListCalls === 1 && activeSection.textContent?.includes("ACTIVE-1")
    && !activeSection.textContent?.includes("EXPIRED-1")
    && !activeSection.textContent?.includes("FULL-1")
    && !activeSection.textContent?.includes("REVOKED-1"),
    "Convites ativos exibe apenas convites válidos para dono/admin");
  const activeRows = [...activeSection.querySelectorAll<HTMLElement>(".invite-active-row")];
  const rowText = (code: string) => activeRows.find(row => row.textContent?.includes(code))?.textContent ?? "";
  const sh = (days: number) => shortDate(Math.floor(Date.now() / 1000) + days * 86400);
  check(activeSection.textContent?.includes("só dono e admin veem")
    && rowText("ACTIVE-1").includes("Seu, ACTIVE-1") && rowText("ACTIVE-1").includes(`usado por 1 de 5, até ${sh(1)}`)
    && rowText("OTHER-10").includes("Bruno, OTHER-10") && rowText("OTHER-10").includes(`usado por 3 de 10, até ${sh(2)}`)
    && rowText("LEGACY-1").includes("Autor indisponível, LEGACY-1") && rowText("LEGACY-1").includes(`usado por 0 de 5, até ${sh(3)}`)
    && activeRows.every(row => [...row.querySelectorAll("button")].map(b => b.textContent).join("|") === "Revogar"),
    "Convites ativos mostram autor próprio, outro autor, 10 usos e legado sem autor, só com Revogar");
  inviteChannelSelect.dispatchEvent(new Event("change"));
  inviteDaysSelect.dispatchEvent(new Event("change"));
  inviteUsesSelect.dispatchEvent(new Event("change")); await flush();
  check(inviteCalls.length===1, "Repetir a mesma opção nos três seletores não gera novo convite");
  holdInvite = true;
  inviteDaysSelect.value = "1";
  inviteDaysSelect.dispatchEvent(new Event("change"));
  await flush();
  const copyDuringLoad = inviteDialog.querySelector<HTMLButtonElement>('[data-focuskey="copy-invite"]')!;
  check(copyDuringLoad.disabled && inviteChannelSelect.disabled && inviteDaysSelect.disabled && inviteUsesSelect.disabled && inviteLink.value===""
    && inviteCalls.length===2 && inviteCalls[1].channel==="general" && inviteCalls[1].options?.expiresInDays===1 && inviteCalls[1].options?.maxUses===5,
    "Trocar Vale por bloqueia cópia e os três seletores durante o carregamento e preserva canal e pessoas");
  holdInvite = false;
  const exp1Day = Math.floor(Date.now() / 1000) + 86400;
  resolveInvite!({
    code: "TEST-1D-5U",
    link: "https://example.invalid/i/TEST-1D-5U",
    expiresAt: exp1Day,
    maxUses: 5,
    destination: { serverId: "owner-server", serverName: "Servidor de teste", channelId: "general", channelName: "Geral" },
  });
  await flush();
  check(inviteLink.value==="example.invalid/i/TEST-1D-5U" && inviteDialog.textContent?.includes(`Vale por 1 dia, até ${shortDate(exp1Day)}, para 5 pessoas`)
    && !copyDuringLoad.disabled && !inviteChannelSelect.disabled && !inviteDaysSelect.disabled && !inviteUsesSelect.disabled && ownerListCalls === 2 && inviteDialog.querySelector(".invite-active-section") === activeSection,
    "Resposta de 1 dia atualiza link, texto no singular e reabilita seletores e lista de ativos");
  inviteUsesSelect.value = "1";
  inviteUsesSelect.dispatchEvent(new Event("change"));
  await flush();
  check(inviteCalls.length===3 && inviteCalls[2].options?.expiresInDays===1 && inviteCalls[2].options?.maxUses===1
    && inviteDialog.textContent?.includes("Vale por 1 dia") && inviteDialog.textContent?.includes("para 1 pessoa"),
    "Trocar Quantas pessoas para 1 preserva Vale por 1 dia e formata singular de pessoa");
  inviteChannelSelect.value = "second";
  inviteChannelSelect.dispatchEvent(new Event("change"));
  await flush();
  check(inviteCalls.length===4 && inviteCalls[3].channel==="second" && inviteCalls[3].options?.expiresInDays===1 && inviteCalls[3].options?.maxUses===1
    && inviteLink.value==="example.invalid/i/SECOND-CODE" && inviteDialog.textContent?.includes("# Segundo"),
    "Trocar canal mantém Vale por e Quantas pessoas escolhidos");
  forceServerDefaults = true;
  inviteUsesSelect.value = "2";
  inviteUsesSelect.dispatchEvent(new Event("change"));
  await flush();
  check(inviteCalls.length===5 && inviteCalls[4].options?.maxUses===2 && inviteDaysSelect.value==="7" && inviteUsesSelect.value==="5"
    && inviteDialog.textContent?.includes("Vale por 7 dias") && inviteDialog.textContent?.includes("para 5 pessoas"),
    "Resposta de servidor antigo ajusta seletores e termos para os valores efetivamente salvos");
  forceServerDefaults = false;
  inviteDaysSelect.value = "3";
  inviteDaysSelect.dispatchEvent(new Event("change"));
  await flush();
  check(inviteCalls.length===6 && inviteDialog.textContent?.includes("Vale por 3 dias") && inviteDialog.textContent?.includes("para 5 pessoas"),
    "Voltar a mudar prazo após resposta incompatível envia nova escolha");
  inviteUsesSelect.value = "10";
  inviteUsesSelect.dispatchEvent(new Event("change"));
  await flush();
  const exp3Days = Math.floor(Date.now() / 1000) + 3 * 86400;
  check(inviteCalls.length===7 && inviteCalls[6].options?.expiresInDays===3 && inviteCalls[6].options?.maxUses===10 && inviteUsesSelect.value==="10"
    && inviteDialog.textContent?.includes("para 10 pessoas"),
    "Quantas pessoas aceita 10, envia 10 e preserva o 10 devolvido pelo servidor");
  const tenClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  try {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async () => {} } });
    inviteDialog.querySelector<HTMLButtonElement>('[data-focuskey="copy-invite"]')!.click(); await flush();
    check(inviteDialog.querySelector('[role="status"]')?.textContent===`Copiado. Vale por 3 dias, até ${shortDate(exp3Days)}, para 10 pessoas.` && inviteUsesSelect.value==="10",
      "Cópia com 10 pessoas anuncia o limite real e mantém o seletor em 10");
  } finally {
    if (tenClipboard) Object.defineProperty(navigator, "clipboard", tenClipboard);
    else Reflect.deleteProperty(navigator, "clipboard");
  }
  holdInvite = true;
  inviteUsesSelect.value = "2";
  inviteUsesSelect.dispatchEvent(new Event("change"));
  await flush();
  const resolveStale = resolveInvite!;
  holdInvite = false;
  inviteUsesSelect.value = "4";
  inviteUsesSelect.dispatchEvent(new Event("change"));
  await flush();
  resolveStale({
    code: "STALE-2U",
    link: "https://example.invalid/i/STALE-2U",
    expiresAt: Math.floor(Date.now() / 1000) + 3 * 86400,
    maxUses: 2,
    destination: { serverId: "owner-server", serverName: "Servidor de teste", channelId: "second", channelName: "Segundo" },
  });
  await flush();
  check(inviteLink.value==="example.invalid/i/SECOND-CODE" && inviteUsesSelect.value==="4" && inviteDialog.textContent?.includes("para 4 pessoas"),
    "Resposta tardia de seleção anterior é ignorada após pedido mais novo");
  failSecondInvite = true;
  inviteChannelSelect.value = "general";
  inviteChannelSelect.dispatchEvent(new Event("change"));
  await flush();
  inviteChannelSelect.value = "second";
  inviteChannelSelect.dispatchEvent(new Event("change"));
  await flush();
  const retryInviteBtn = inviteDialog.querySelector<HTMLButtonElement>('[data-focuskey="retry-invite"]')!;
  check(inviteLink.value==="" && copyDuringLoad.disabled && !inviteChannelSelect.disabled && !inviteDaysSelect.disabled && !inviteUsesSelect.disabled && !retryInviteBtn.hidden && inviteDialog.querySelector('[role="status"]')?.textContent?.includes("Falha ao gerar convite de Segundo"),
    "Falha ao trocar mantém os três seletores ativos, bloqueia cópia do link anterior e oferece Tentar de novo");
  failSecondInvite = false;
  const countBeforeRetry = inviteCalls.length;
  retryInviteBtn.click();
  await flush();
  check(inviteCalls.length===countBeforeRetry+1 && inviteCalls.at(-1)?.channel==="second" && inviteCalls.at(-1)?.options?.expiresInDays===3 && inviteCalls.at(-1)?.options?.maxUses===4
    && inviteLink.value==="example.invalid/i/SECOND-CODE" && retryInviteBtn.hidden && !copyDuringLoad.disabled,
    "Tentar de novo no diálogo de convite repete a mesma seleção e recupera o link");
  const copiedTermsMatch = `Copiado. Vale por 3 dias, até ${shortDate(Math.floor(Date.now() / 1000) + 3 * 86400)}, para 4 pessoas.`;
  const rowButton = (code: string) => [...activeSection.querySelectorAll<HTMLElement>(".invite-active-row")]
    .find(row => row.textContent?.includes(code))!.querySelector<HTMLButtonElement>("button")!;
  failRevoke = true;
  const revokeBtn = rowButton("ACTIVE-1");
  revokeBtn.click();
  await flush();
  check(ownerRevokeCalls.length === 1 && ownerRevokeCalls[0] === "ACTIVE-1" && activeSection.textContent?.includes("ACTIVE-1") && !revokeBtn.disabled && activeSection.textContent?.includes("Falha ao revogar convite"),
    "Erro ao revogar preserva linha, reabilita botão e exibe mensagem");
  failRevoke = false;
  holdRevoke = true;
  revokeBtn.focus();
  revokeBtn.click();
  await flush();
  check(ownerRevokeCalls.length === 2 && activeSection.textContent?.includes("ACTIVE-1") && !activeSection.querySelector(".invite-undo-notice"),
    "Revogar só remove a linha depois que o DELETE confirma");
  holdRevoke = false;
  resolveRevoke!();
  await flush();
  const firstNotice = activeSection.querySelector<HTMLElement>(".invite-undo-notice");
  const firstUndo = firstNotice?.querySelector<HTMLButtonElement>("button");
  check(ownerRevokeCalls.length === 2 && !activeSection.textContent?.includes("ACTIVE-1")
    && firstNotice?.textContent?.includes("Convite revogado") && firstUndo?.textContent === "Desfazer" && !firstUndo.disabled
    && inviteDialog.contains(firstUndo) && document.activeElement === firstUndo,
    "DELETE confirmado remove a linha na hora, anuncia Convite revogado e leva o foco ao Desfazer");
  holdRestore = true;
  firstUndo!.click();
  firstUndo!.click();
  await flush();
  check(restoreCalls.length === 1 && restoreCalls[0].code === "ACTIVE-1" && restoreCalls[0].token === "undo-ACTIVE-1"
    && firstUndo!.disabled && !activeSection.textContent?.includes("ACTIVE-1"),
    "Desfazer envia o POST uma vez, bloqueia repetição e não devolve a linha antes da confirmação");
  rowButton("OTHER-10").click();
  await flush();
  const secondNotice = activeSection.querySelector<HTMLElement>(".invite-undo-notice");
  check(!!secondNotice && secondNotice !== firstNotice && !activeSection.textContent?.includes("OTHER-10") && secondNotice.textContent?.includes("Convite revogado"),
    "Segundo aviso substitui o primeiro ao revogar outro convite");
  resolveRestore!();
  await flush();
  check(activeSection.querySelector(".invite-undo-notice") === secondNotice
    && activeSection.textContent?.includes("ACTIVE-1") && !activeSection.textContent?.includes("OTHER-10"),
    "Resposta tardia do primeiro Desfazer não fecha o segundo aviso e a linha restaurada volta pelo GET");
  holdRestore = false;
  secondNotice!.querySelector<HTMLButtonElement>("button")!.click();
  await flush();
  check(restoreCalls.length === 2 && restoreCalls[1].code === "OTHER-10" && restoreCalls[1].token === "undo-OTHER-10"
    && !activeSection.querySelector(".invite-undo-notice") && activeSection.textContent?.includes("ACTIVE-1") && activeSection.textContent?.includes("OTHER-10"),
    "Desfazer confirmado recarrega pelo GET e a linha volta depois da resposta");
  rowButton("OTHER-10").click();
  await flush();
  const errorNotice = activeSection.querySelector<HTMLElement>(".invite-undo-notice")!;
  failRestore = true;
  errorNotice.querySelector<HTMLButtonElement>("button")!.click();
  await flush();
  check(!activeSection.textContent?.includes("OTHER-10") && activeSection.textContent?.includes("Falha ao desfazer a revogação") && !activeSection.querySelector(".invite-undo-notice"),
    "Erro ao desfazer mantém a linha fora e mostra a mensagem");
  failRestore = false;
  noUndoToken.add("LEGACY-1");
  rowButton("LEGACY-1").click();
  await flush();
  const oldHubNotice = activeSection.querySelector<HTMLElement>(".invite-undo-notice")!;
  check(!!oldHubNotice && !oldHubNotice.querySelector("button") && oldHubNotice.textContent?.includes("Convite revogado") && !activeSection.textContent?.includes("LEGACY-1"),
    "Hub antigo sem undoToken anuncia a revogação sem oferecer Desfazer");
  rowButton("ACTIVE-1").click();
  await flush();
  check(ownerRevokeCalls.length === 6 && activeSection.textContent?.includes("Nenhum convite ativo."), "Revogar convite de outro autor e legado sem autor funciona e esvazia a lista");
  await new Promise(resolve=>setTimeout(resolve,5200));
  check(!activeSection.querySelector(".invite-undo-notice"), "Aviso de revogação some após 5 segundos");
  await new Promise(resolve=>setTimeout(resolve,50));
  check(inviteDialog.open,"Convite não fecha sozinho");
  const clipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  const originalExecCommand = document.execCommand;
  try {
    const copiedTexts: string[] = [];
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text: string) => { copiedTexts.push(text); } } });
    const copyInvite = inviteDialog.querySelector<HTMLButtonElement>('[data-focuskey="copy-invite"]')!;
    copyInvite.click(); await flush();
    check(inviteDialog.querySelector('[role="status"]')?.textContent === copiedTermsMatch && copyInvite.textContent==="Copiar" && !!copyInvite.querySelector("svg") && inviteDialog.open, "Cópia de convite anuncia validade, data e pessoas reais e mantém o diálogo aberto");
    check(copiedTexts.at(-1)==="https://example.invalid/i/SECOND-CODE" && inviteDialog.querySelectorAll('[role="status"]').length===1, "Copiar envia o URL inteiro ao clipboard e confirma em uma única linha de status");
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async () => { throw Error("blocked"); } } });
    document.execCommand = () => false;
    copyInvite.click(); await flush();
    const selectedLink = inviteDialog.querySelector('input')!;
    check(inviteDialog.querySelector('[role="status"]')?.textContent?.includes("Ctrl+C") && document.activeElement === selectedLink && selectedLink.value==="https://example.invalid/i/SECOND-CODE" && selectedLink.selectionEnd === selectedLink.value.length, "Falha de cópia explica alternativa e seleciona o URL inteiro");
    selectedLink.blur();
    check(selectedLink.value==="example.invalid/i/SECOND-CODE", "Fora de foco o URL volta a aparecer sem https://");
  } finally {
    if (clipboardDescriptor) Object.defineProperty(navigator, "clipboard", clipboardDescriptor);
    else Reflect.deleteProperty(navigator, "clipboard");
    document.execCommand = originalExecCommand;
  }
  inviteDialog.querySelector<HTMLButtonElement>('[data-focuskey="close-invite"]')!.click();await flush();
  check(!document.querySelector('.server-dialog') && document.activeElement===ownerDirectory.root.querySelector('[data-focuskey="invite"]'),"Fechar convite remove o diálogo e devolve foco ao botão");
  ownerDirectory.root.querySelector<HTMLButtonElement>('[data-focuskey="invite"]')!.click();await flush();
  document.querySelector<HTMLButtonElement>('.invite-dialog [data-focuskey="close-invite-x"]')!.click();await flush();
  check(!document.querySelector('.server-dialog') && document.activeElement===ownerDirectory.root.querySelector('[data-focuskey="invite"]'),"× fecha o convite e devolve foco ao botão");
  ownerDirectory.root.querySelector<HTMLButtonElement>('[data-focuskey="invite"]')!.click();await flush();
  const timedInvite=document.querySelector<HTMLDialogElement>('.server-dialog')!;
  holdInvite = true;
  const timedSelect = timedInvite.querySelector<HTMLSelectElement>('[data-focuskey="invite-channel"]')!;
  timedSelect.value = "second";
  timedSelect.dispatchEvent(new Event("change"));
  await flush();
  timedInvite.close();await flush();
  holdInvite = false;
  resolveInvite!({
    code: "SECOND-LATE",
    link: "https://example.invalid/i/SECOND-LATE",
    expiresAt: Math.floor(Date.now() / 1000) + 3 * 86400,
    maxUses: 4,
    destination: { serverId: "owner-server", serverName: "Servidor de teste", channelId: "second", channelName: "Segundo" },
  });
  await flush();
  check(!timedInvite.isConnected&&!document.querySelector('.server-dialog'),"Convite só fecha por ação de quem convida (Fechar ou Esc)");
  const listCallsBeforeMember = ownerListCalls;
  ownerDirectory.update({ ...ownerSnapshot, servers: [{ ...ownerSnapshot.servers[0], role: "member" }] } as any);
  ownerDirectory.root.querySelector<HTMLButtonElement>('[data-focuskey="invite"]')!.click();
  await flush();
  const memberInviteDialog = document.querySelector<HTMLDialogElement>(".server-dialog")!;
  check(memberInviteDialog.open && !memberInviteDialog.querySelector(".invite-active-section") && ownerListCalls === listCallsBeforeMember,
    "Membro não monta nem consulta Convites ativos no diálogo");
  memberInviteDialog.querySelector<HTMLButtonElement>('[data-focuskey="close-invite"]')!.click();
  await flush();
  ownerDirectory.update(structuredClone(ownerSnapshot) as any);
  const embedded=document.createElement("section");embedded.textContent="Conteúdo em reprodução";
  ownerDirectory.pageHost.append(embedded);
  ownerDirectory.setPage("watch");
  check(ownerDirectory.root.querySelector<HTMLElement>('.server-members')!.hidden, 'Assistir recolhe membros ao entrar');
  ownerDirectory.root.querySelector<HTMLButtonElement>('[data-focuskey="toggle-members"]')!.click();
  check(!ownerDirectory.root.querySelector<HTMLElement>('.server-members')!.hidden && !ownerDirectory.pageHost.hidden, 'Membros podem ser abertos enquanto assiste sem desmontar o player');
  ownerDirectory.root.querySelector<HTMLButtonElement>('[data-focuskey="toggle-members"]')!.click();
  const persistentRail=ownerDirectory.root.querySelector('.directory-rail');
  const persistentHost=ownerDirectory.pageHost;
  ownerDirectory.update(structuredClone(ownerSnapshot) as any);
  check(embedded.isConnected&&ownerDirectory.pageHost===persistentHost&&ownerDirectory.root.querySelector('.directory-rail')===persistentRail&&!persistentHost.hidden&&ownerDirectory.root.querySelector<HTMLElement>('.server-content')!.hidden,"Atualização do diretório preserva página montada e navegação durante reprodução");
  ownerDirectory.setPage("servers");embedded.remove();
  check(persistentHost.hidden&&!ownerDirectory.root.querySelector<HTMLElement>('.server-content')!.hidden,"Voltar aos canais alterna só o conteúdo sem substituir a navegação");
  const channelMenu=ownerDirectory.root.querySelector<HTMLDetailsElement>('[data-action-menu="channel-general"]')!;
  check(!channelMenu.open && !!channelMenu.querySelector('[data-focuskey="channel-rename"]'),"Administração de canal fica em menu fechado sob demanda");
  channelMenu.querySelector('summary')!.click();await flush();
  const rename=ownerDirectory.root.querySelector<HTMLButtonElement>('[data-focuskey="channel-rename"]')!;
  rename.focus();rename.click();await flush();
  document.querySelector<HTMLDialogElement>('.server-dialog')!.querySelector<HTMLButtonElement>('button[type="button"]')!.click();await flush();
  check(renames===0 && document.activeElement===rename && channelMenu.open,"Cancelar renomeação preserva dados e devolve foco à ação contextual");
  rename.click();await flush();
  const renameDialog=document.querySelector<HTMLDialogElement>('.server-dialog')!;
  const nameInput = renameDialog.querySelector('input')!;
  nameInput.value = '   ';
  renameDialog.querySelector('form')!.requestSubmit(); await flush();
  check(renameDialog.open && renames === 0 && nameInput.getAttribute('aria-invalid') === 'true' && !nameInput.validity.valid && !!document.getElementById(nameInput.getAttribute('aria-describedby')!)?.textContent, "Nome só com espaços mantém diálogo aberto com erro associado ao campo");
  nameInput.value = 'Novo nome'; nameInput.dispatchEvent(new Event('input'));
  check(nameInput.validity.valid && !nameInput.hasAttribute('aria-invalid'), "Corrigir nome remove erro e permite novo envio");
  let finishRename: (() => void) | undefined;
  ownerClient.renameChannel = async (_server, _channel, name) => {
    await new Promise<void>(resolve => { finishRename = resolve; });
    renames++; ownerSnapshot.servers[0]!.channels[0]!.name = name;
    return structuredClone(ownerSnapshot) as any;
  };
  renameDialog.querySelector('input')!.value='Novo nome';
  renameDialog.querySelector('form')!.requestSubmit();
  await waitUntil(() => finishRename !== undefined, "início da renomeação após fechar diálogo");
  check(ownerDirectory.root.querySelector('.server-content')?.getAttribute('aria-busy') === 'true' && ownerDirectory.root.textContent?.includes('Concluindo operação') && ownerDirectory.root.querySelector<HTMLButtonElement>('[data-focuskey="invite"]')!.disabled, "Operação pendente informa progresso e desabilita ações do diretório");
  finishRename!(); await flush();
  check(ownerDirectory.root.querySelector('.server-content')?.getAttribute('aria-busy') === 'false' && !ownerDirectory.root.textContent?.includes('Concluindo operação') && document.activeElement === ownerDirectory.root.querySelector('[data-focuskey="channel-rename"]'), "Conclusão limpa progresso e restaura foco na ação renomear");
  check(renames===1 && ownerDirectory.root.textContent?.includes('Novo nome') && ownerDirectory.root.querySelector<HTMLDetailsElement>('[data-action-menu="channel-general"]')!.open,"Renomear usa permissão existente e conserva menu/foco após snapshot");
  ownerDirectory.root.querySelector<HTMLElement>('[data-focuskey="channel-rename"]')!.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
  check(!ownerDirectory.root.querySelector<HTMLDetailsElement>('[data-action-menu="channel-general"]')!.open && document.activeElement?.tagName==='SUMMARY',"Escape fecha menu contextual e retorna foco ao acionador");
  const box = (node: Element) => node.getBoundingClientRect();
  const tokenColor = (name: string) => { const probe = document.createElement("i"); probe.style.color = `var(${name})`; document.body.append(probe); const value = getComputedStyle(probe).color; probe.remove(); return value; };
  let serverRemovals = 0;
  ownerClient.removeServer = async () => { serverRemovals++; return structuredClone(ownerSnapshot) as any; };
  ownerDirectory.root.querySelector<HTMLButtonElement>('[data-focuskey="server-remove"]')!.click();await flush();
  const removeDialog=document.querySelector<HTMLDialogElement>('.server-dialog')!;
  const removeDetail="Os 2 membros saem, os canais e convites somem e as lives no ar caem. Não dá para desfazer.";
  check(removeDialog.querySelector("h2")?.textContent==="Apagar Servidor de teste?" && removeDialog.querySelector("p")?.textContent===removeDetail
    && removeDialog.querySelector("label")?.textContent==="Escreva Servidor de teste para confirmar" && removeDialog.querySelector('button[type="submit"]')?.textContent==="Apagar servidor",
    "Apagar servidor segue a prancha: título com o nome, consequências com o número de membros, rótulo pedindo o nome e botão com o mesmo verbo");
  check(document.getElementById(removeDialog.getAttribute('aria-describedby')!)?.textContent===removeDetail, "Confirmação destrutiva associa consequências à descrição acessível");
  const confirmName = removeDialog.querySelector("input")!;
  const confirmRemove = removeDialog.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  check(confirmRemove.disabled, "Apagar servidor desabilita confirmação enquanto o campo está vazio");
  const removeField = removeDialog.querySelector<HTMLElement>(".field")!;
  const removeRow = removeDialog.querySelector<HTMLElement>(".row")!;
  const removeLabel = getComputedStyle(removeDialog.querySelector("label")!);
  check(Math.abs(box(removeDialog).width - 440) <= 2 && getComputedStyle(removeRow).borderTopWidth === "0px" && Math.abs(box(removeRow).top - box(removeField).bottom - 12) < 0.5
    && removeLabel.fontSize === "12px" && removeLabel.fontWeight === "600" && removeLabel.color === tokenColor("--text-2"),
    "Diálogo de apagar segue a prancha: 440 px de largura, sem divisor, rótulo 12/600 em text-2 e botões a 12 px do campo");
  check(box(confirmName).height === 38 && getComputedStyle(confirmName).backgroundColor === tokenColor("--surface-2") && getComputedStyle(removeDialog).borderTopLeftRadius === "20px"
    && getComputedStyle(removeDialog.querySelector("p")!).lineHeight === "18px" && Math.abs(box(removeDialog).height - 240) <= 2,
    "Diálogo de apagar: campo de 38 px em surface-2, raio de 20 px, descrição com linha de 18 px e 240 px de altura");
  const pill = getComputedStyle(confirmRemove);
  check(pill.backgroundColor !== "rgba(0, 0, 0, 0)" && pill.backgroundColor !== getComputedStyle(removeDialog).backgroundColor && pill.borderTopColor === "rgba(0, 0, 0, 0)" && pill.color === tokenColor("--accent-fg"),
    "Apagar servidor desabilitado é uma pílula cinza preenchida, sem contorno e com texto escuro");
  confirmName.value = "Servidor";
  confirmName.dispatchEvent(new Event("input", { bubbles: true }));
  check(confirmRemove.disabled, "Apagar servidor mantém confirmação desabilitada com nome parcial");
  confirmName.value = "outro nome";
  confirmName.dispatchEvent(new Event("input", { bubbles: true }));
  check(confirmRemove.disabled, "Apagar servidor mantém confirmação desabilitada com nome incorreto");
  removeDialog.querySelector("form")!.requestSubmit();
  check(removeDialog.open && confirmName.getAttribute("aria-invalid")==="true" && serverRemovals === 0, "Apagar servidor exige o nome correto");
  confirmName.value = "Servidor de teste";
  confirmName.dispatchEvent(new Event("input", { bubbles: true }));
  check(!confirmRemove.disabled && confirmName.getAttribute("aria-invalid") === null && getComputedStyle(confirmRemove).backgroundColor === tokenColor("--accent"), "Apagar servidor habilita confirmação com o nome exato e volta ao botão primário cheio");
  ownerDirectory.update({ servers: [] } as any);
  removeDialog.querySelector<HTMLButtonElement>('button[type="button"]')!.click();await flush();
  check(serverRemovals === 0, "Cancelar apagar servidor não chama remoção na fixture");
  check(document.activeElement === ownerDirectory.root.querySelector('.server-add-menu > summary'), "Cancelar após remoção do acionador recupera foco na navegação disponível");
  ownerDirectory.update(structuredClone(ownerSnapshot) as any);
  const serverMenu = ownerDirectory.root.querySelector<HTMLDetailsElement>(".server-title-menu")!;
  const menuRows = (menu: ParentNode) => [...menu.querySelector(".context-actions")!.children].map(node => node.matches("hr") ? "—" : (node.querySelector(":scope > summary") ?? node).textContent!.trim()).join("|");
  const iconInner = (name: IconName) => { const holder = document.createElement("span"); holder.innerHTML = icon(name); return holder.querySelector("svg")!.innerHTML; };
  const hasIcon = (node: Element | null, name: IconName) => node?.querySelector("svg")?.innerHTML === iconInner(name);
  check(menuRows(serverMenu) === "Convidar pessoas|Gerenciar convites|Renomear servidor|—|Sair do servidor|Apagar servidor",
    "Menu do servidor do dono segue a prancha: Convidar pessoas, Gerenciar convites, Renomear servidor, separador, Sair do servidor e Apagar servidor");
  check(([["server-invite", "userPlus"], ["server-rename", "pencil"], ["server-leave", "logout"], ["server-remove", "trash"]] as const).every(([key, name]) => hasIcon(serverMenu.querySelector(`[data-focuskey="${key}"]`), name))
    && hasIcon(serverMenu.querySelector(".context-actions > details > summary"), "ticket"),
    "Itens do menu do servidor trazem os ícones da prancha: pessoa+, ingresso, lápis, sair e lixeira");
  const serverPanel = serverMenu.querySelector<HTMLElement>(".context-actions")!;
  serverMenu.querySelector("summary")!.click(); await flush();
  await waitUntil(() => serverPanel.style.top !== "", "posição do menu do servidor");
  check(serverMenu.open && box(serverPanel).top >= box(ownerDirectory.root.querySelector(".side-server-status")!).bottom, "Menu do servidor abre abaixo do cabeçalho e não cobre a linha de membros e lives");
  const serverRows = [...serverPanel.querySelectorAll<HTMLElement>(":scope > .menu-item, :scope > details > summary")].map(box);
  const serverIcons = [...serverPanel.querySelectorAll("svg")].map(box);
  check(serverRows.length === 5 && serverRows.every(row => row.height === 32) && serverRows[1]!.top - serverRows[0]!.top === 34 && serverRows[2]!.top - serverRows[1]!.top === 34 && serverRows[3]!.top - serverRows[2]!.bottom === 5
    && serverIcons.length === 5 && serverIcons.every(item => item.width === 16 && item.height === 16) && serverIcons[0]!.left - box(serverPanel).left === 15 && box(serverPanel).width === 248 && box(serverPanel).height === 187,
    "Medidas do menu seguem a prancha: painel de 248 x 187 px, itens de 32 px a cada 34 px, separador de 3 px, ícone de 16 px a 15 px da borda externa");
  const panelStyle = getComputedStyle(serverPanel);
  check(panelStyle.backgroundColor === tokenColor("--surface-2") && panelStyle.borderTopColor === tokenColor("--border") && panelStyle.borderTopWidth === "1px" && panelStyle.borderTopLeftRadius === "14px",
    "Painel do menu usa o fundo surface-2, o contorno border de 1 px e o raio de 14 px da prancha");
  const focusedRow = serverPanel.querySelector<HTMLButtonElement>('[data-focuskey="server-invite"]')!;
  const restingRow = serverPanel.querySelector<HTMLElement>(":scope > details > summary")!;
  focusedRow.focus();
  check(focusedRow.matches(":focus-visible") && getComputedStyle(focusedRow).backgroundColor !== "rgba(0, 0, 0, 0)" && getComputedStyle(restingRow).backgroundColor === "rgba(0, 0, 0, 0)"
    && getComputedStyle(focusedRow).borderTopLeftRadius === "10px" && box(focusedRow).width === box(serverPanel).width - 14,
    "Item em foco ganha fundo claro de 6 %, raio de 10 px e ocupa a largura útil do painel; os demais ficam sem fundo");
  const itemStyle = (key: string) => getComputedStyle(serverPanel.querySelector(`[data-focuskey="${key}"]`)!);
  const iconColor = (key: string) => getComputedStyle(serverPanel.querySelector(`[data-focuskey="${key}"] svg`)!).color;
  check(itemStyle("server-remove").textDecorationLine === "none" && itemStyle("server-remove").color === itemStyle("server-leave").color && iconColor("server-remove") === iconColor("server-leave"),
    "Apagar servidor no menu usa o texto normal, sem sublinhado, e o ícone na cor dos outros itens");
  const callsBeforeMenuInvite = inviteCalls.length;
  const menuInvite = serverPanel.querySelector<HTMLButtonElement>('[data-focuskey="server-invite"]')!;
  menuInvite.focus(); menuInvite.click(); await flush();
  const menuInviteDialog = document.querySelector<HTMLDialogElement>(".server-dialog")!;
  check(menuInviteDialog?.open && menuInviteDialog.classList.contains("invite-dialog") && menuInviteDialog.querySelector("h2")?.textContent === "Convidar pessoas para Servidor de teste"
    && inviteCalls.length === callsBeforeMenuInvite + 1 && !ownerDirectory.root.querySelector<HTMLDetailsElement>(".server-title-menu")!.open,
    "Convidar pessoas no menu do servidor abre o mesmo diálogo do botão da lateral, uma vez, com o menu fechado");
  menuInviteDialog.querySelector<HTMLButtonElement>('[data-focuskey="close-invite"]')!.click(); await flush();
  check(!document.querySelector(".server-dialog") && document.activeElement === ownerDirectory.root.querySelector(".server-title-menu > summary"), "Fechar o convite aberto pelo menu devolve o foco ao acionador do menu");
  const serverCalls: string[] = [];
  ownerClient.renameServer = async (id, name) => { serverCalls.push(`rename ${id} ${name}`); return structuredClone(ownerSnapshot) as any; };
  ownerClient.leaveServer = async id => { serverCalls.push(`leave ${id}`); return structuredClone(ownerSnapshot) as any; };
  const openServerAction = async (key: string) => {
    const menu = ownerDirectory.root.querySelector<HTMLDetailsElement>(".server-title-menu")!;
    if (!menu.open) { menu.querySelector("summary")!.click(); await flush(); }
    const action = menu.querySelector<HTMLButtonElement>(`[data-focuskey="${key}"]`)!;
    action.focus(); action.click(); await flush();
    return document.querySelector<HTMLDialogElement>(".server-dialog")!;
  };
  const dialogButtons = (dialog: HTMLElement) => [...dialog.querySelectorAll("button")].map(node => node.textContent).join("|");
  const serverRenameDialog = await openServerAction("server-rename");
  const serverRenameInput = serverRenameDialog.querySelector("input")!;
  check(serverRenameDialog.querySelector("h2")?.textContent === "Renomear servidor" && document.getElementById(serverRenameDialog.getAttribute("aria-describedby")!)?.textContent === "Todo mundo vê o nome novo na hora."
    && serverRenameDialog.querySelector("label")?.textContent === "Nome do servidor" && serverRenameInput.value === "Servidor de teste" && dialogButtons(serverRenameDialog) === "Cancelar|Renomear",
    "Renomear servidor avisa que todos veem o nome novo e confirma com o mesmo verbo: Renomear");
  const renameRow = serverRenameDialog.querySelector<HTMLElement>(".row")!;
  check(Math.abs(box(serverRenameDialog).width - 440) <= 2 && getComputedStyle(renameRow).borderTopWidth === "0px" && Math.abs(box(renameRow).top - box(serverRenameDialog.querySelector(".field")!).bottom - 12) < 0.5,
    "Diálogo de renomear tem 440 px de largura, sem divisor e com os botões a 12 px do campo");
  check(Math.abs(box(serverRenameDialog).height - 222) <= 2 && box(serverRenameInput).height === 38, "Diálogo de renomear tem 222 px de altura com o campo de 38 px");
  serverRenameInput.value = "Squad novo";
  serverRenameDialog.querySelector("form")!.requestSubmit(); await flush();
  check(!document.querySelector(".server-dialog") && serverCalls.join() === "rename owner-server Squad novo", "Renomear servidor envia o novo nome ao confirmar");
  const ownerLeaveDialog = await openServerAction("server-leave");
  check(ownerLeaveDialog.querySelector("h2")?.textContent === "Sair de Servidor de teste?"
    && document.getElementById(ownerLeaveDialog.getAttribute("aria-describedby")!)?.textContent === "Você é o dono. Passe a propriedade a outro membro, no menu ⋯ dele, ou apague o servidor antes de sair."
    && dialogButtons(ownerLeaveDialog) === "Entendi" && !ownerLeaveDialog.querySelector("input") && document.activeElement === ownerLeaveDialog.querySelector("button"),
    "Dono que tenta sair recebe só o aviso de passar a propriedade ou apagar o servidor, com o botão Entendi em foco");
  check(Math.abs(box(ownerLeaveDialog).width - 440) <= 2 && getComputedStyle(ownerLeaveDialog.querySelector(".row")!).borderTopWidth === "0px", "Aviso do dono tem 440 px de largura e nenhum divisor acima do botão");
  ownerLeaveDialog.querySelector<HTMLButtonElement>("button")!.click(); await flush();
  check(!document.querySelector(".server-dialog") && !serverCalls.some(call => call.startsWith("leave")), "Entendi fecha o aviso do dono sem chamar a saída do servidor");
  const asRole = (role: string) => ownerDirectory.update({ ...ownerSnapshot, servers: [{ ...ownerSnapshot.servers[0], role }] } as any);
  asRole("admin");
  check(menuRows(ownerDirectory.root.querySelector(".server-title-menu")!) === "Gerenciar convites|Sair do servidor", "Admin vê Gerenciar convites e Sair do servidor, sem as ações do dono");
  const adminLeaveDialog = await openServerAction("server-leave");
  check(adminLeaveDialog.querySelector("h2")?.textContent === "Sair do servidor?" && dialogButtons(adminLeaveDialog) === "Cancelar|Sair do servidor"
    && document.getElementById(adminLeaveDialog.getAttribute("aria-describedby")!)?.textContent === "Suas transmissões neste servidor serão encerradas. Você precisará de um novo convite para voltar.",
    "Quem não é dono continua com a confirmação de saída de sempre");
  adminLeaveDialog.querySelector<HTMLButtonElement>('button[type="submit"]')!.click(); await flush();
  check(!document.querySelector(".server-dialog") && serverCalls.at(-1) === "leave owner-server", "Confirmar a saída de quem não é dono chama a API de sair do servidor");
  asRole("member");
  check(menuRows(ownerDirectory.root.querySelector(".server-title-menu")!) === "Sair do servidor", "Membro vê só Sair do servidor no menu do servidor");
  const removeDetailWith = async (count: number) => {
    const people = Array.from({ length: count }, (_, index) => index === 0 ? ownerSnapshot.servers[0]!.members[0]! : { ...ownerSnapshot.servers[0]!.members[1]!, id: `pessoa-${index}`, username: `pessoa-${index}` });
    ownerDirectory.update({ ...ownerSnapshot, servers: [{ ...ownerSnapshot.servers[0], members: people }] } as any);
    const dialog = await openServerAction("server-remove");
    const detail = dialog.querySelector("p")?.textContent;
    dialog.querySelector<HTMLButtonElement>('button[type="button"]')!.click(); await flush();
    return detail;
  };
  const removeTail = ", os canais e convites somem e as lives no ar caem. Não dá para desfazer.";
  check(await removeDetailWith(1) === `O único membro sai${removeTail}` && await removeDetailWith(2) === `Os 2 membros saem${removeTail}` && await removeDetailWith(9) === `Os 9 membros saem${removeTail}`,
    "Apagar servidor fala no singular com 1 membro (O único membro sai) e no plural com 2 ou mais");
  ownerDirectory.update(structuredClone(ownerSnapshot) as any);
  const workingCreateInvite = ownerClient.createInvite;
  ownerClient.createInvite = async () => { throw Error("Convite indisponível no teste"); };
  const failingInvite = ownerDirectory.root.querySelector<HTMLButtonElement>('[data-focuskey="invite"]')!;
  failingInvite.focus(); failingInvite.click(); await flush();
  check(ownerDirectory.root.textContent?.includes('Convite indisponível no teste') && ownerDirectory.root.querySelector('.server-content')?.getAttribute('aria-busy') === 'false' && !ownerDirectory.root.querySelector<HTMLButtonElement>('[data-focuskey="invite"]')!.disabled && document.activeElement === ownerDirectory.root.querySelector('[data-focuskey="invite"]'), "Falha de operação apresenta erro, libera ações e restaura foco para tentar novamente");
  ownerClient.createInvite = workingCreateInvite;
  ownerDirectory.root.querySelector<HTMLButtonElement>('[data-focuskey="invite"]')!.click(); await flush();
  check(!!document.querySelector<HTMLDialogElement>('.server-dialog')?.open && !ownerDirectory.root.textContent?.includes('Convite indisponível no teste'), "Tentar novamente após falha abre convite e limpa o erro anterior");
  document.querySelector<HTMLButtonElement>('[data-focuskey="close-invite"]')!.click(); await flush();
  const countedBob=liveUser('bob'),countedCarol=liveUser('carol');countedBob.live.viewers=3;countedCarol.live.viewers=4;
  const rosterSnapshot={servers:[{...ownerSnapshot.servers[0],members:[
    {...liveUser("ana"),displayName:"Ana",role:"owner"},
    {...liveUser("bruno"),displayName:"Bruno com um nome bastante longo",role:"member"},
    {...liveUser("carol"),displayName:"Carol",role:"member",online:false},
  ],channels:[{id:"general",name:"Geral",live:[countedBob,countedCarol]},{id:"second",name:"Jogos",live:[]}]}]};
  ownerDirectory.update(rosterSnapshot as any);
  check(ownerDirectory.root.querySelector('.channel-live-count')?.textContent==='2 ao vivo',"Lista lateral mostra quantidade de lives; espectadores permanecem nas miniaturas");
  ownerDirectory.setConnected(true);
  (window as any).directoryUiHtml=ownerDirectory.root.outerHTML;
  const dockEnd = () => ownerDirectory.root.querySelector<HTMLButtonElement>(".share-dock .dock-end");
  const dockStatus = {paused:false,muted:false,audio:true,privacy:true};
  check(!dockEnd(), "Só o transmissor local vê o botão de encerrar");
  for (const endAction of ["stop", "undo", "pending", "retry"] as const) {
    ownerDirectory.setSharing(true, {...dockStatus,endAction});
    check(!!dockEnd()?.getAttribute("aria-label") && !dockEnd()?.closest(".dock-live-card"), "Controle da live independente do botão que abre a transmissão");
    dockEnd()?.click();
  }
  check(dockActions.join(",")==="stop,undo,retry", "Doca encerra, desfaz e tenta de novo sem repetir a parada pendente");
  ownerDirectory.setSharing(true, {...dockStatus,endAction:"stop"});
  check(ownerDirectory.root.querySelector('.share-dock')?.textContent?.includes('Você está ao vivo') && !ownerDirectory.root.querySelector('.share-dock')?.textContent?.includes('Você não está ao vivo'), "Doca mostra o estado ativo durante a live");
  ownerDirectory.setPage("share");
  (window as any).liveDirectoryUiHtml=ownerDirectory.root.outerHTML;
  ownerDirectory.setPage("servers");
  ownerDirectory.setSharing(false);
  check(!dockEnd(), "Encerramento some ao terminar a live");
  (window as any).mountMenuDirectory = () => {
    const menuDirectory = createServers(ownerClient, { onWatch() {}, onShare() {} });
    const server = structuredClone(ownerSnapshot.servers[0]!);
    const bruno = { ...liveUser("bruno"), displayName: "Bruno", role: "member" as const };
    menuDirectory.select({serverId:"owner-server",serverName:"Teste",channelId:"general",channelName:"Geral"});
    menuDirectory.update({ me: ownerClient.session!.user, servers: [{ ...server, role: "admin", members: [bruno, { ...liveUser("carol"), displayName: "Carol", role: "member" as const }], channels: [{ id: "general", name: "Geral", live: [bruno] }] }] } as any);
    menuDirectory.setConnected(true);
    const shell = document.createElement("div");
    shell.className = "shell directory-mode unified-shell";
    const main = document.createElement("main");
    main.className = "content directory-mode";
    main.append(menuDirectory.root);
    shell.append(main);
    document.body.replaceChildren(shell);
    return () => menuDirectory.dispose();
  };
  check(ownerDirectory.root.querySelectorAll('.member-row').length===3 && !ownerDirectory.root.querySelector<HTMLDetailsElement>('[data-action-menu="member-bruno"]')!.open,"Permissões de membro ficam recolhidas e presença tem rótulo textual");
  const memberActions = ownerDirectory.root.querySelector<HTMLDetailsElement>('[data-action-menu="member-bruno"]')!;
  const memberAction = (key: string) => memberActions.querySelector<HTMLElement>(`[data-focuskey="${key}"]`)!;
  const labelLeft = (item: HTMLElement) => { const range = document.createRange(); range.selectNodeContents(item.lastChild!); return range.getBoundingClientRect().left; };
  memberActions.querySelector("summary")!.click(); await flush();
  check(hasIcon(memberAction("role-bruno"), "shield") && hasIcon(memberAction("transfer-bruno"), "crown") && hasIcon(memberAction("kick-bruno"), "userMinus")
    && getComputedStyle(memberAction("kick-bruno")).textDecorationLine === "none" && new Set(["role-bruno", "transfer-bruno", "kick-bruno"].map(key => labelLeft(memberAction(key)))).size === 1,
    "Menu do membro tem escudo, coroa e pessoa menos, com os textos na mesma coluna e Remover do servidor sem sublinhado");
  memberActions.querySelector("summary")!.click(); await flush();
  const rosterMenu = (id: string) => ownerDirectory.root.querySelector<HTMLDetailsElement>(`[data-action-menu="member-${id}"]`);
  const rosterRows = (id: string) => { const menu = rosterMenu(id); return menu ? menuRows(menu) : "sem menu"; };
  const rosterItem = (id: string, key: string) => rosterMenu(id)!.querySelector<HTMLElement>(`[data-focuskey="${key}"]`)!;
  const ownerGroups = "Silenciar para mim|—|Tornar admin|Transferir propriedade|—|Remover do servidor";
  check(rosterRows("carol") === `Assistir live de Carol|${ownerGroups}` && rosterRows("bruno") === ownerGroups
    && hasIcon(rosterItem("carol", "live-carol"), "play") && hasIcon(rosterItem("carol", "mute-carol"), "volumeOff"),
    "Menu do membro segue a prancha: Assistir live só com live, Silenciar para mim, separador, permissões, separador e Remover do servidor");
  const watchesBefore = rosterWatches.length;
  rosterMenu("carol")!.querySelector("summary")!.click(); await flush();
  rosterItem("carol", "live-carol").click(); await flush();
  check(rosterWatches.length === watchesBefore + 1 && rosterWatches.at(-1) === countedCarol && !rosterMenu("carol")!.open,
    "Assistir live de Carol chama onWatch com a live dela e fecha o menu");
  const storedMuted = () => JSON.parse(localStorage.getItem("ms.mutedUsers") ?? "[]") as string[];
  rosterMenu("carol")!.querySelector("summary")!.click(); await flush();
  rosterItem("carol", "mute-carol").focus(); rosterItem("carol", "mute-carol").click(); await flush();
  check(isMutedForMe("carol") && !isMutedForMe("bruno") && storedMuted().join() === "carol" && rosterItem("carol", "mute-carol").textContent === "Ouvir de novo"
    && hasIcon(rosterItem("carol", "mute-carol"), "volume") && document.activeElement === rosterItem("carol", "mute-carol"),
    "Silenciar para mim vira Ouvir de novo, com o ícone de volume, guarda a escolha neste aparelho e mantém o foco no item");
  ownerDirectory.update(rosterSnapshot as any);
  const reopened = createServers(ownerClient, { onWatch() {} });
  reopened.select({ serverId: "owner-server", serverName: "Servidor de teste", channelId: "general", channelName: "Geral" });
  reopened.update(rosterSnapshot as any);
  check(rosterItem("carol", "mute-carol").textContent === "Ouvir de novo" && reopened.root.querySelector('[data-focuskey="mute-carol"]')?.textContent === "Ouvir de novo",
    "Silenciar persiste num novo render e numa lista nova");
  reopened.dispose();
  rosterItem("carol", "mute-carol").click(); await flush();
  check(!isMutedForMe("carol") && storedMuted().length === 0 && rosterItem("carol", "mute-carol").textContent === "Silenciar para mim" && hasIcon(rosterItem("carol", "mute-carol"), "volumeOff"),
    "Ouvir de novo desfaz o silêncio e limpa a escolha guardada");
  const mutedEvents: string[] = [];
  const stopMutedEvents = onMutedChange((userId, muted) => { mutedEvents.push(`${userId}:${muted}`); });
  setMutedForMe("bruno", true); setMutedForMe("bruno", true); setMutedForMe("bruno", false);
  stopMutedEvents(); setMutedForMe("bruno", true); setMutedForMe("bruno", false);
  check(mutedEvents.join() === "bruno:true,bruno:false", "onMutedChange avisa cada mudança real com a pessoa e o novo estado, e para depois de cancelado");
  const realSetItem = Storage.prototype.setItem;
  Storage.prototype.setItem = () => { throw new DOMException("Sem espaço", "QuotaExceededError"); };
  try {
    rosterItem("bruno", "mute-bruno").click(); await flush();
    check(isMutedForMe("bruno") && rosterItem("bruno", "mute-bruno").textContent === "Ouvir de novo", "Sem localStorage o silêncio vale só em memória e nada quebra");
  } finally { Storage.prototype.setItem = realSetItem; }
  setMutedForMe("bruno", false);
  ownerDirectory.update({ servers: [{ ...rosterSnapshot.servers[0], role: "member" }] } as any);
  check(rosterRows("carol") === "Assistir live de Carol|Silenciar para mim" && rosterRows("bruno") === "Silenciar para mim" && rosterRows("ana") === "Silenciar para mim",
    "Membro comum vê só Assistir live (quando há) e Silenciar para mim");
  ownerDirectory.update({ servers: [{ ...rosterSnapshot.servers[0], role: "admin" }] } as any);
  check(rosterRows("bruno") === "Silenciar para mim|—|Tornar admin|Remover do servidor" && rosterRows("carol") === "Assistir live de Carol|Silenciar para mim|—|Tornar admin|Remover do servidor" && rosterRows("ana") === "Silenciar para mim",
    "Admin ganha Tornar admin só para membro comum, com Remover do servidor no mesmo grupo");
  ownerDirectory.update({ servers: [{ ...rosterSnapshot.servers[0], role: "admin", members: rosterSnapshot.servers[0]!.members.map(person => person.id === "bruno" ? { ...person, role: "admin" } : person) }] } as any);
  check(rosterRows("bruno") === "Silenciar para mim" && rosterRows("carol") === "Assistir live de Carol|Silenciar para mim|—|Tornar admin|Remover do servidor",
    "Admin não vê Tornar admin nem Remover admin em outro admin");
  ownerDirectory.update({ me: ownUser, servers: [{ ...rosterSnapshot.servers[0], role: "member", members: [...rosterSnapshot.servers[0]!.members, { ...liveUser(ownUser.id), displayName: ownUser.displayName, role: "member" }],
    channels: [{ id: "general", name: "Geral", live: [countedCarol, liveUser(ownUser.id)] }] }] } as any);
  check([...ownerDirectory.root.querySelectorAll(".member-name")].some(name => name.textContent === ownUser.displayName) && !rosterMenu(ownUser.id) && rosterRows("carol") === "Assistir live de Carol|Silenciar para mim",
    "O menu não aparece na própria linha, nem com a própria live no ar");
  ownerDirectory.update(rosterSnapshot as any);
  // 22b parte 3: ⋯ do canal, "+" direto e aviso de live nova.
  const alertBaseline = [liveUser("bob"), liveUser("carol")];
  const channelRoles = (role: string, general: any[], second: any[] = []) => ({
    me: ownUser,
    servers: [{ ...rosterSnapshot.servers[0], role, channels: [{ id: "general", name: "Geral", live: general }, { id: "second", name: "Jogos", live: second }] }],
  });
  const channelTrigger = (id: string) => ownerDirectory.root.querySelector<HTMLElement>(`[data-action-menu="channel-${id}"] > summary`)!;
  const channelMenuFor = (id: string) => ownerDirectory.root.querySelector<HTMLDetailsElement>(`[data-action-menu="channel-${id}"]`)!;
  const channelItem = (key: string) => ownerDirectory.root.querySelector<HTMLElement>(`[data-focuskey="${key}"]`)!;
  ownerDirectory.update(channelRoles("owner", alertBaseline) as any);
  check(!!ownerDirectory.root.querySelector('[data-focuskey="channel-create"]') && !ownerDirectory.root.querySelector('.side-label .action-menu'), "O + ao lado de Canais é um botão direto, sem menu intermediário");
  ownerDirectory.root.querySelector<HTMLButtonElement>('[data-focuskey="channel-create"]')!.click(); await flush();
  const createChannelDialog = document.querySelector<HTMLDialogElement>(".server-dialog")!;
  check(createChannelDialog?.open && createChannelDialog.querySelector("h2")?.textContent === "Criar canal" && !ownerDirectory.root.querySelector('[data-action-menu][open]'), "O + abre o diálogo Criar canal direto, sem menu");
  createChannelDialog.querySelector<HTMLButtonElement>('button[type="button"]')!.click(); await flush();
  const channelToggle = channelTrigger("general");
  check(getComputedStyle(channelToggle).opacity === "0", "O ⋯ do canal fica escondido em repouso");
  channelToggle.focus();
  check(getComputedStyle(channelToggle).opacity === "1" && channelToggle.closest(".channel-row")!.matches(":focus-within"), "O foco na linha revela o ⋯ do canal");
  channelToggle.blur();
  check(getComputedStyle(channelToggle).opacity === "0", "Ao sair da linha o ⋯ do canal volta a se esconder");
  channelToggle.click(); await flush();
  check(channelMenuFor("general").open, "O ⋯ do canal abre o menu daquela linha");
  check(menuRows(channelMenuFor("general")) === "Renomear canal|Avisar quando alguém entrar ao vivo|—|Apagar canal", "O menu do canal segue a prancha: renomear, avisar quando alguém entrar ao vivo, separador e apagar");
  check(hasIcon(channelItem("channel-rename"), "pencil") && hasIcon(channelItem("channel-remove"), "trash") && hasIcon(channelItem("channel-alert"), "bell"), "O menu do canal usa lápis, sino e lixeira");
  channelToggle.click(); await flush();
  ownerDirectory.update(channelRoles("member", alertBaseline) as any);
  check(!ownerDirectory.root.querySelector('[data-focuskey="channel-create"]'), "Membro não vê o + de criar canal");
  channelTrigger("general").click(); await flush();
  check(menuRows(channelMenuFor("general")) === "Avisar quando alguém entrar ao vivo" && !ownerDirectory.root.querySelector('[data-focuskey="channel-rename"]') && !ownerDirectory.root.querySelector('[data-focuskey="channel-remove"]'), "Membro vê só o aviso de live no menu do canal");
  channelTrigger("general").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); await flush();
  ownerDirectory.update({ me: ownUser, servers: [{ ...rosterSnapshot.servers[0], role: "owner", channels: [{ id: "general", name: "Geral", live: alertBaseline }] }] } as any);
  channelTrigger("general").click(); await flush();
  check(menuRows(channelMenuFor("general")) === "Renomear canal|Avisar quando alguém entrar ao vivo", "Com um único canal o menu não oferece Apagar canal");
  channelTrigger("general").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); await flush();
  ownerDirectory.update(channelRoles("owner", alertBaseline) as any);
  const realNotification = Object.getOwnPropertyDescriptor(window, "Notification");
  const notes: string[] = [];
  const notificationInstances: TestNotification[] = [];
  let permissionRequests = 0;
  class TestNotification {
    static permission: NotificationPermission = "default";
    static requestPermission = async (): Promise<NotificationPermission> => { permissionRequests++; TestNotification.permission = "granted"; return "granted"; };
    onclick: (() => void) | null = null;
    closed = false;
    constructor(readonly title: string) { notes.push(title); notificationInstances.push(this); }
    close(): void { this.closed = true; }
  }
  Object.defineProperty(window, "Notification", { configurable: true, value: TestNotification });
  try {
    channelTrigger("general").click(); await flush();
    const alertAction = channelItem("channel-alert");
    alertAction.focus(); alertAction.click(); await flush();
    check(permissionRequests === 1 && isAlerting("general") && JSON.parse(localStorage.getItem("ms.liveAlerts") ?? "[]").join() === "general", "Ligar Avisar pede a permissão uma vez e guarda o canal em ms.liveAlerts");
    const alertAfter = channelItem("channel-alert");
    check(alertAfter.textContent === "Parar de avisar" && hasIcon(alertAfter, "bellOff") && alertAfter.closest<HTMLDetailsElement>("details")!.open && document.activeElement === alertAfter, "Avisar vira Parar de avisar, com sino cortado, e o menu continua aberto com o foco");
    alertAfter.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); await flush();
    check(!channelMenuFor("general").open && document.activeElement === channelTrigger("general"), "Esc fecha o menu do canal e devolve o foco ao ⋯");
    const alertsRegion = ownerAlerts;
    const toasts = () => [...alertsRegion.querySelectorAll<HTMLElement>(".live-alert")];
    check(alertsRegion.getAttribute("role") === "status" && toasts().length === 0, "O primeiro snapshot com o aviso ligado não avisa de lives que já estavam no ar");
    const dave = { ...liveUser("dave"), displayName: "Dave" };
    const directoryParent = ownerDirectory.root.parentNode!;
    const directoryNext = ownerDirectory.root.nextSibling;
    ownerDirectory.root.remove();
    ownerDirectory.update(channelRoles("owner", [...alertBaseline, dave]) as any);
    check(!ownerDirectory.root.isConnected && alertsRegion.isConnected && !!toasts()[0]?.isConnected, "Aviso continua no documento ao assistir com o diretório desmontado");
    directoryParent.insertBefore(ownerDirectory.root, directoryNext);
    check(toasts().length === 1 && toasts()[0]!.textContent?.includes("Dave entrou ao vivo em #Geral") && !!toasts()[0]!.querySelector(".avatar") && !!toasts()[0]!.querySelector(".live-alert-close"), "Uma live nova de outra pessoa gera um aviso com avatar, texto e ×");
    ownerDirectory.update(channelRoles("owner", [...alertBaseline, dave]) as any);
    check(toasts().length === 1, "A mesma live avisa uma vez só");
    const ownLive = { ...liveUser(ownUser.id), displayName: ownUser.displayName };
    ownerDirectory.update(channelRoles("owner", [...alertBaseline, dave, ownLive]) as any);
    check(toasts().length === 1, "A própria live não gera aviso");
    const eve = { ...liveUser("eve"), displayName: "Eve" };
    ownerDirectory.update(channelRoles("owner", [...alertBaseline, dave, ownLive], [eve]) as any);
    check(toasts().length === 1, "Canal sem aviso ligado não avisa");
    const watchesBeforeAlert = rosterWatches.length;
    toasts()[0]!.querySelector<HTMLButtonElement>("button")!.click(); await flush();
    check(rosterWatches.length === watchesBeforeAlert + 1 && (rosterWatches.at(-1) as any)?.id === "dave" && toasts().length === 0, "Assistir no aviso chama onWatch com a live certa e fecha o aviso");
    const frank = { ...liveUser("frank"), displayName: "Frank" };
    ownerDirectory.update(channelRoles("owner", [...alertBaseline, dave, ownLive, frank], [eve]) as any);
    check(toasts().length === 1 && toasts()[0]!.textContent?.includes("Frank"), "Nova live após o aviso fechado gera outro aviso");
    await new Promise(resolve => setTimeout(resolve, 8300));
    check(toasts().length === 0, "O aviso some sozinho após 8 segundos");
    const gina = { ...liveUser("gina"), displayName: "Gina" };
    ownerDirectory.update(channelRoles("owner", [...alertBaseline, dave, ownLive, frank, gina], [eve]) as any);
    check(notes.join("|").includes("Gina entrou ao vivo em #Geral") && toasts().length === 1, "Com permissão, o aviso também vira notificação do sistema");
    toasts()[0]!.querySelector<HTMLButtonElement>(".live-alert-close")!.click(); await flush();
    check(toasts().length === 0, "O × fecha o aviso");
    TestNotification.permission = "denied";
    const notesDenied = notes.length;
    const henry = { ...liveUser("henry"), displayName: "Henry" };
    ownerDirectory.update(channelRoles("owner", [...alertBaseline, dave, ownLive, frank, gina, henry], [eve]) as any);
    check(notes.length === notesDenied && toasts().length === 1, "Notificação negada mantém o aviso no app e não quebra");
    toasts()[0]!.querySelector<HTMLButtonElement>(".live-alert-close")!.click(); await flush();
    Object.defineProperty(window, "Notification", { configurable: true, value: undefined });
    const iris = { ...liveUser("iris"), displayName: "Iris" };
    ownerDirectory.update(channelRoles("owner", [...alertBaseline, dave, ownLive, frank, gina, henry, iris], [eve]) as any);
    check(toasts().length === 1 && toasts()[0]!.textContent?.includes("Iris"), "Sem Notification o aviso no app continua e nada quebra");
    Object.defineProperty(window, "Notification", { configurable: true, value: TestNotification });
    TestNotification.permission = "granted";
    const originalSetTimeout = window.setTimeout, originalClearTimeout = window.clearTimeout;
    let pendingAlertTimer = 0, cancelledAlertTimer = false;
    window.setTimeout = ((handler: TimerHandler, timeout?: number, ...args: any[]) => {
      const id = originalSetTimeout(handler, timeout, ...args);
      if (timeout === 8000) pendingAlertTimer = id;
      return id;
    }) as typeof window.setTimeout;
    window.clearTimeout = ((id?: number) => {
      if (id === pendingAlertTimer && id !== 0) cancelledAlertTimer = true;
      originalClearTimeout(id);
    }) as typeof window.clearTimeout;
    try {
      const cleanupDirectory = createServers(ownerClient, { onWatch() {} });
      cleanupDirectory.select({ serverId: "squad", serverName: "Squad", channelId: "general", channelName: "Geral" });
      cleanupDirectory.update(channelRoles("owner", alertBaseline) as any);
      cleanupDirectory.update(channelRoles("owner", [...alertBaseline, dave]) as any);
      const pendingNote = notificationInstances.at(-1)!;
      check(pendingAlertTimer !== 0 && !pendingNote.closed, "Aviso pendente cria timer e notificação aberta");
      cleanupDirectory.dispose();
      check(cancelledAlertTimer && pendingNote.closed, "Sair cancela o timer e fecha a notificação do sistema");
    } finally {
      window.setTimeout = originalSetTimeout;
      window.clearTimeout = originalClearTimeout;
    }
  } finally {
    if (realNotification) Object.defineProperty(window, "Notification", realNotification);
    else Reflect.deleteProperty(window, "Notification");
    for (const toast of ownerAlerts.querySelectorAll(".live-alert")) toast.remove();
  }
  ownerDirectory.update(channelRoles("owner", alertBaseline) as any);
  channelTrigger("general").click(); await flush();
  channelItem("channel-alert").click(); await flush();
  check(!isAlerting("general") && JSON.parse(localStorage.getItem("ms.liveAlerts") ?? "[]").length === 0 && channelItem("channel-alert").textContent === "Avisar quando alguém entrar ao vivo", "Parar de avisar desliga a preferência e limpa a chave local");
  channelItem("channel-alert").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); await flush();
  let redeemedInvite='';
  ownerClient.redeemInvite=async code=>{redeemedInvite=code;return structuredClone(ownerSnapshot) as any;};
  ownerDirectory.root.querySelector<HTMLElement>('.server-add-menu > summary')!.click();await flush();
  const movedJoin=ownerDirectory.root.querySelector<HTMLFormElement>('.server-add-menu .server-join form')!;
  ownerClient.previewInvite=async()=>({kind:'server',inviter:client.session!.user,server:{id:'owner-server',name:'Teste'},expiresAt:9999999999,maxUses:5,uses:0});
  movedJoin.querySelector('input')!.value='ABCD-EFGH';movedJoin.requestSubmit();await flush();
  check(!redeemedInvite,'Abrir convite exige aceite explícito antes do resgate');
  document.querySelector<HTMLButtonElement>('.server-dialog .primary')!.click();await flush();
  check(redeemedInvite==='ABCD-EFGH',"Convite no menu + mantém resgate pelo contrato existente");
  ownerDirectory.dispose();ownerDirectory.root.remove();
  check(!ownerAlerts.isConnected, "Descartar o diretório remove a região de avisos");
  check(directoryButtons().every(button=>button.title.startsWith("Assistir:")),"Diretório oferece Assistir antes de abrir uma tela");
  layout.watch({id:"bob",username:"bob",displayName:"Bob · LiveKit"});await flush();const bob=sendTracks("bob");
  const soundTip = (root: HTMLElement) => root.querySelector(".watch-diagnostics .watch-tips p:last-child")?.textContent ?? "";
  check(soundTip(layout.root).includes("o som desta live está ligado") && !soundTip(layout.root).includes("troca"), "Uma live orienta a conferir se o som está ligado");
  directory.show();
  check(directoryButtons()[0]!.title==="Voltar à transmissão: bob"&&directoryButtons()[1]!.title==="Assistir ao lado: carol","Diretório distingue live aberta de segunda transmissão");
  showDirectoryLives(["carol","bob","dave"]);
  setMutedForMe("carol",true);
  directory.root.querySelector<HTMLButtonElement>('[data-focuskey="alongside-carol"]')!.click();
  await flush();const carol=sendTracks("carol");await flush();
  check(layout.count===2,"Abrir ao lado usa a segunda tela sem desligar a primeira");
  showDirectoryLives(["bob","carol","dave"]);
  directory.show();
  check(directoryButtons()[2]!.title==="Trocar por uma das duas: dave","Diretório avisa que uma terceira live troca uma das duas");
  check(layout.count===2 && layout.root.querySelector(".watch-grid.split"),"Splitscreen abre duas sessões LiveKit");
  const slots=Array.from(layout.root.querySelectorAll<HTMLElement>(".watch-slot"));
  try {
    check(slots[1]!.querySelector("video")!.muted && slots[1]!.textContent!.includes("Silenciado para você"),
      "Abrir uma live já silenciada mantém o vídeo mudo e informa o motivo");
  } finally { setMutedForMe("carol",false); }
  check(!slots[1]!.querySelector("video")!.muted,"Desfazer o silêncio devolve o áudio da live aberta");
  const volumes=slots.map(slot=>slot.querySelector<HTMLInputElement>(".volume")!);
  const mixPresets=Array.from(layout.root.querySelectorAll<HTMLButtonElement>(".watch-mix-presets .btn"));
  check(slots[0]!.querySelector("video")!.muted && slots[1]!.querySelector("video")!.volume===0.8,"A dupla começa com som só na live selecionada");
  mixPresets[1]!.click();
  volumes[0]!.value="27";volumes[0]!.dispatchEvent(new Event("input"));
  check(slots[0]!.querySelector("video")!.volume===0.27*0.5 && slots[1]!.querySelector("video")!.volume===0.8*0.5,"Volume de cada tela é independente e a mistura o multiplica");
  check(slots[0]!.querySelector(".volume-value")!.textContent === "27%" && volumes[0]!.getAttribute("aria-valuetext") === "27%", "O volume exibido e o anunciado acompanham o ajuste");
  volumes[0]!.value="0";volumes[0]!.dispatchEvent(new Event("input"));
  check(slots[0]!.textContent?.includes('Volume zero'),"Player distingue volume zero de ausência de faixa de áudio");
  slots[0]!.querySelector<HTMLButtonElement>(".audio-ctl button")!.click();
  check(slots[0]!.querySelector("video")!.volume===0.27*0.5&&!slots[0]!.querySelector("video")!.muted,"Botão restaura último volume audível após deslizar até zero");
  volumes[0]!.value="27";volumes[0]!.dispatchEvent(new Event("input"));
  const before=Room.instances.length;
  layout.watch({username:"bob",displayName:"Bob"});await flush();
  check(Room.instances.length===before,"Selecionar uma live já aberta não duplica a conexão");
  const mute0=slots[0]!.querySelector<HTMLButtonElement>(".audio-ctl button")!;
  const pressedIcon=mute0.querySelector("svg")!;
  pressedIcon.dispatchEvent(new PointerEvent("pointerdown",{bubbles:true}));
  check(pressedIcon.isConnected,"Liberar áudio no pointerdown preserva o alvo do clique sobre o ícone de som");
  mute0.click();
  check(slots[0]!.querySelector("video")!.muted && !slots[1]!.querySelector("video")!.muted,"Mudo não afeta a outra tela");
  const buttons=Array.from(layout.root.querySelectorAll<HTMLButtonElement>("button"));
  buttons.find(button=>button.getAttribute("aria-label")?.startsWith("Selecionar Tela 2:"))!.click();
  document.dispatchEvent(new KeyboardEvent("keydown",{key:"m"}));
  check(slots[0]!.querySelector("video")!.muted && slots[1]!.querySelector("video")!.muted,"Atalho M controla apenas a tela selecionada");
  document.dispatchEvent(new KeyboardEvent("keydown",{key:"m",repeat:true}));
  check(slots[0]!.querySelector("video")!.muted && slots[1]!.querySelector("video")!.muted,"Segurar M nao alterna o audio repetidamente");
  const videos=slots.map(slot=>slot.querySelector("video")!);
  let copiedDiagnostic="";
  Object.defineProperty(navigator,"clipboard",{configurable:true,value:{writeText:async(text:string)=>{copiedDiagnostic=text;}}});
  const diagnosticButton=slots[0]!.querySelector<HTMLButtonElement>('.watch-diagnostics button[title^="Copie logo"]')!;
  const help=slots[0]!.querySelector<HTMLDetailsElement>('.watch-diagnostics')!;
  const infoButton=slots[0]!.querySelector<HTMLButtonElement>('.controls button[aria-label^="Detalhes da live"]')!;
  check(!help.open && help.querySelectorAll('dd').length===9 && infoButton.getAttribute('aria-expanded')==='false',"Estatísticas e diagnóstico ficam sob demanda, fora do vídeo");
  infoButton.click();
  check(help.open && infoButton.getAttribute('aria-expanded')==='true' && help.querySelector('.watch-health')?.textContent!=='',"Detalhes da live abrem por ação, com o i marcado e o estado em palavra, sem interromper a live");
  check(soundTip(layout.root).includes("(S troca)"), "Duas lives mostram o atalho de mistura na dica de som");
  check(help.parentElement===layout.root.querySelector('.watch-help-host') && help.querySelector('.watch-help-actions')?.contains(diagnosticButton),
    "Ajuda identificada ocupa o suporte do layout e oferece diagnóstico antes dos detalhes técnicos");
  {
    const host=layout.root.querySelector<HTMLElement>('.watch-help-host')!;
    const selectorsPressed=Array.from(layout.root.querySelectorAll('.watch-selector')).filter(button=>button.getAttribute('aria-pressed')==='true');
    check(layout.root.querySelector('.watch-grid')?.contains(host)===true && host.dataset.side==='end' && selectorsPressed.length===1,
      "Ajuda da Tela 1 cobre só a área das telas, do outro lado, e o seletor marca uma tela");
    const help2=slots[1]!.querySelector<HTMLDetailsElement>('.watch-diagnostics')!;
    slots[1]!.querySelector<HTMLButtonElement>('.controls button[aria-label^="Detalhes da live"]')!.click();
    check(help2.open && !help.open && help2.parentElement===host && host.dataset.side==='start' && host.querySelectorAll('.watch-diagnostics[open]').length===1,
      "Trocar a ajuda para a Tela 2 fecha a anterior e abre sobre a Tela 1, sem esconder a pessoa escolhida");
    slots[0]!.querySelector<HTMLButtonElement>('.controls button[aria-label^="Detalhes da live"]')!.click();
  }
  diagnosticButton.click();await flush();
  {
    const copied=JSON.parse(copiedDiagnostic);
    check(diagnosticButton.textContent==="Copiado"&&copied.schema===1&&typeof copied.environment?.system==="string"&&copied.environment.webview==="navegador",
      "Diagnóstico com sistema e WebView é copiado por ação do espectador sem envio ao servidor");
  }
  Object.defineProperty(navigator,"clipboard",{configurable:true,value:{writeText:async()=>{throw Error('clipboard recusado');}}});
  diagnosticButton.click();await flush();
  check(diagnosticButton.textContent==="Não foi possível copiar","Falha ao copiar diagnóstico informa o resultado e mantém a transmissão");
  help.open=false;
  const streams=videos.map(video=>video.srcObject);
  const reconnectStarts=requests.filter(item=>item.path==="/api/watch/start").length;
  bob.emit(RoomEvent.Reconnecting);await flush();
  check(slots[0]!.textContent!.includes("Reconectando à transmissão")&&carol.state==="connected"&&videos[1]!.srcObject===streams[1],"Reconexão de uma tela mantém mídia e conexão da outra");
  bob.emit(RoomEvent.Reconnected);await flush();
  check(requests.filter(item=>item.path==="/api/watch/start").length===reconnectStarts&&videos[1]!.srcObject===streams[1],"Retomada do SDK não cria sessões extras na outra tela");
  const starts=requests.filter(item=>item.path==="/api/watch/start").length;
  buttons.find(button=>button.getAttribute("aria-label")?.startsWith("Selecionar Tela 2:"))!.click();
  const swap=buttons.find(button=>button.textContent==="Destaque")!;
  const equal=buttons.find(button=>button.textContent==="Lado a lado")!;
  swap.click();
  check(layout.root.querySelector(".featured-second"),"Destaque começa pela tela selecionada");
  swap.click();
  check(layout.root.querySelector(".featured-first"),"Trocar destaque alterna as duas telas");
  document.dispatchEvent(new KeyboardEvent("keydown",{key:"d"}));
  check(layout.root.querySelector(".featured-second"),"Atalho D troca destaque");
  volumes[0]!.dispatchEvent(new KeyboardEvent("keydown",{key:"d",bubbles:true}));
  check(layout.root.querySelector(".featured-second"),"Atalho D não interfere no controle de volume");
  equal.click();
  check(!layout.root.querySelector(".featured-first, .featured-second") && equal.getAttribute("aria-pressed")==="true","Lado a lado restaura layout sem reconectar");
  {
    const grid=layout.root.querySelector<HTMLElement>(".watch-grid")!;
    const divider=layout.root.querySelector<HTMLElement>(".watch-divider")!;
    check(!divider.hidden && divider.getAttribute("role")==="separator","Divisor redimensionável aparece com duas telas");
    for(let i=0;i<3;i++)divider.dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowRight",bubbles:true}));
    check(grid.style.getPropertyValue("--split-a")==="0.65fr" && layout.root.querySelector(".featured-first"),"Setas no divisor aumentam a Tela 1 e definem o destaque");
    const smallVideo=slots[1]!.querySelector("video")!;
    smallVideo.dispatchEvent(new PointerEvent("pointerdown",{bubbles:true,button:0}));smallVideo.click();
    check(grid.style.getPropertyValue("--split-a")==="0.35fr" && layout.root.querySelector(".featured-second"),"Clicar na tela menor troca os tamanhos mantendo o ajuste");
    const bigButton=slots[1]!.querySelector<HTMLButtonElement>(".audio-ctl button")!;
    slots[0]!.querySelector(".audio-ctl button")!.dispatchEvent(new PointerEvent("pointerdown",{bubbles:true,button:0}));
    check(layout.root.querySelector(".featured-second") && bigButton,"Clicar em controle da tela menor não troca os tamanhos");
    divider.dispatchEvent(new MouseEvent("dblclick",{bubbles:true}));
    check(!layout.root.querySelector(".featured-first, .featured-second") && grid.style.getPropertyValue("--split-a")==="0.5fr","Duplo clique no divisor iguala as telas");
    buttons.find(button=>button.getAttribute("aria-label")?.startsWith("Selecionar Tela 2:"))!.click();
  }
  mute0.click();slots[1]!.querySelector<HTMLButtonElement>(".audio-ctl button")!.click();
  const savedAudio=localStorage.getItem("ms.audio.viewer.bob");
  mixPresets[2]!.click();
  check(videos[0]!.muted && !videos[1]!.muted && slots[0]!.textContent!.includes("Fora da mistura"),"Só a outra live silencia esta tela e informa o estado");
  swap.click();swap.click();
  check(videos[0]!.muted && !videos[1]!.muted,"Trocar destaque não altera a mistura");
  mixPresets[1]!.click();
  check(!videos[0]!.muted && !videos[1]!.muted && videos[0]!.volume===0.27*0.5 && localStorage.getItem("ms.audio.viewer.bob")===savedAudio,"Voltar a meio a meio restaura volume e mudo sem sobrescrever preferências");
  check(videos.every((video,index)=>video.srcObject===streams[index]) && requests.filter(item=>item.path==="/api/watch/start").length===starts && bob.state==="connected" && carol.state==="connected","Destaque e áudio preservam as conexões e os MediaStreams");
  try {
    setMutedForMe("bob",true);
    check(videos[0]!.muted && !videos[1]!.muted && slots[0]!.textContent!.includes("Silenciado para você"),
      "Silenciar para mim em duas lives deixa mudo só o vídeo da pessoa silenciada");
    setMutedForMe("bob",false);
    check(!videos[0]!.muted && !videos[1]!.muted,"Desfazer o silêncio das duas lives devolve o áudio");
    setMutedForMe("bob",true);
    check(mute0.getAttribute("aria-label")?.startsWith("Ativar o som"),"Live silenciada mostra o botão de som como Ativar o som");
    mute0.click();
    check(!isMutedForMe("bob") && !videos[0]!.muted && !videos[1]!.muted,"Clicar em Ativar o som limpa o silêncio e libera o áudio");
    setMutedForMe("bob",true);
    volumes[0]!.value = "27";
    volumes[0]!.dispatchEvent(new Event("input"));
    check(!isMutedForMe("bob") && !videos[0]!.muted,"Mover o volume também limpa o silêncio da live");
  } finally { setMutedForMe("bob",false); setMutedForMe("carol",false); }
  const focusButton=slots[1]!.querySelector<HTMLButtonElement>(".audio-ctl button")!;
  focusButton.focus();
  check(document.activeElement===focusButton,"Controle de som recebe foco por teclado");
  check(slots[1]!.classList.contains("selected"),"Foco seleciona a segunda tela");
  document.dispatchEvent(new KeyboardEvent("keydown",{key:"m"}));
  check(!videos[0]!.muted && videos[1]!.muted,"Foco por teclado seleciona a tela correspondente");
  buttons.find(button=>button.getAttribute("aria-label")?.startsWith("Selecionar Tela 2:"))!.click();
  buttons.find(button=>button.textContent==="Adicionar transmissão")!.click();
  check(adds===1 && bob.state==="connected" && carol.state==="connected","Escolher outra transmissão preserva as duas conexões");
  const beforeLimit=requests.filter(item=>item.path==="/api/watch/start").length;
  layout.watch({username:"legacy",displayName:"Cloudflare"});await flush();
  let limit=document.querySelector<HTMLDialogElement>("dialog.watch-limit");
  check(limit?.open && layout.count===2 && carol.state==="connected" && requests.filter(item=>item.path==="/api/watch/start").length===beforeLimit,"Terceira live pergunta qual trocar sem abrir conexão");
  Array.from(limit!.querySelectorAll("button")).find(button=>button.textContent==="Cancelar")!.click();await flush();
  check(!limit!.isConnected && bob.state==="connected" && carol.state==="connected" && requests.filter(item=>item.path==="/api/watch/start").length===beforeLimit,"Cancelar mantém as duas lives");
  layout.watch({username:"legacy",displayName:"Cloudflare"});await flush();
  limit=document.querySelector<HTMLDialogElement>("dialog.watch-limit");
  limit!.querySelectorAll<HTMLButtonElement>(".watch-limit-row button")[1]!.click();await flush();
  check(layout.count===2 && bob.state==="connected" && carol.state==="disconnected","Trocar substitui somente a live escolhida");
  check(requests.some(item=>item.path==="/api/watch/answer"),"Splitscreen misto conserva negociação Cloudflare");
  check(slots[0]!.querySelector("video")!.muted && slots[0]!.querySelector(".watch-mix-chip")!.textContent==="Ouvir esta","Nova dupla começa com som só na live aberta");
  slots[0]!.querySelectorAll<HTMLButtonElement>("button").forEach(button=>{if(button.getAttribute("aria-label")?.startsWith("Sair da transmissão:"))button.click();});
  check(layout.count===1 && !layout.root.querySelector(".watch-grid.split") && slots[1]!.querySelector("video")!.srcObject,"Fechar uma tela preserva a outra");
  check(soundTip(slots[1]!).includes("o som desta live está ligado") && !soundTip(slots[1]!).includes("troca"), "Fechar uma live restaura a dica de som para uma tela");
  check(swap.hidden && equal.hidden && layout.root.querySelector<HTMLElement>(".watch-mix-toggle")!.hidden && !layout.root.querySelector(".featured-first, .featured-second"),"Fechar uma tela remove o destaque e oculta controles de duas telas");
  check(!slots[1]!.querySelector("video")!.muted,"Fechar o destaque libera som da única tela restante");
  directory.show();
  check(directoryButtons()[0]!.textContent==="Assistir ao lado","Diretório volta a oferecer segunda tela após fechar uma live");
  directory.dispose();
  layout.dispose();layout.root.remove();
  {
    let disposeMutedError="";
    try { setMutedForMe("bob",true); setMutedForMe("bob",false); } catch (error) { disposeMutedError=String(error); }
    check(!disposeMutedError,"Mudar o silêncio depois de dispose não falha");
  }
  {
    // Tela 20: o cartão de imagem pausada pertence ao painel e não toca na mídia.
    const pauseSince=Math.floor(Date.now()/1000)-125;
    const pauseLayout=createWatchLayout(client,{onBack:()=>{}});
    document.body.append(pauseLayout.root);
    const pauseSlot=(index:number)=>Array.from(pauseLayout.root.querySelectorAll<HTMLElement>(".watch-slot"))[index]!;
    const pauseCard=(index:number)=>pauseSlot(index).querySelector<HTMLElement>(".watch-pause")!;
    const pauseSocket=(owner:string)=>Socket.instances.findLast(socket=>new URL(socket.url).searchParams.get("owner")===owner)!;
    const pauseMessage=(owner:string,data:unknown)=>pauseSocket(owner).onmessage({data:JSON.stringify(data)});
    pauseLayout.watch({username:"bob",displayName:"Bob",live:{since:pauseSince,viewers:1,title:"Pausa",preview:null}});
    await flush();const pauseBob=sendTracks("bob");await flush();
    const bobVideo=pauseSlot(0).querySelector("video")!;
    const bobMute=pauseSlot(0).querySelector<HTMLButtonElement>(".audio-ctl .btn")!;
    const bobStream=bobVideo.srcObject;
    const startsBeforePause=requests.filter(item=>item.path==="/api/watch/start").length;
    bobMute.focus();
    check(pauseCard(0).hidden&&!pauseLayout.root.querySelector(".watch-pause:not([hidden])"),"Antes da pausa o vídeo aparece sem o cartão");
    pauseMessage("bob",{type:"video-privacy",generation:1,videoPaused:true});await flush();
    const pauseTime=pauseCard(0).querySelector<HTMLElement>(".watch-pause-time")!;
    check(!pauseCard(0).hidden&&pauseCard(0).querySelector("strong")!.getAttribute("role")==="status"&&pauseCard(0).querySelector("strong")!.textContent==="Bob pausou a imagem"
      &&pauseCard(0).querySelector(".watch-pause-meta span")!.textContent==="A live continua"&&!pauseTime.hidden&&/^2:0[5-6]$/.test(pauseTime.textContent!),
      "Pausa confirmada cobre o vídeo com nome, frase e tempo da live");
    const pauseStyle=getComputedStyle(pauseCard(0)),controlsStyle=getComputedStyle(pauseSlot(0).querySelector(".controls")!);
    check(document.activeElement===bobMute&&pauseStyle.pointerEvents==="none"&&Number(pauseStyle.zIndex)<Number(controlsStyle.zIndex),
      "Cartão anuncia a pausa sem tirar o foco e fica abaixo dos controles");
    pauseBob.emit(RoomEvent.Reconnecting);await flush();
    check(!pauseCard(0).hidden&&pauseSlot(0).textContent!.includes("Reconectando"),"Cartão cobre o vídeo durante a reconexão até um hello válido");
    pauseBob.emit(RoomEvent.Reconnected);await flush();
    bobMute.click();
    check(!pauseCard(0).hidden&&bobVideo.muted&&bobVideo.srcObject===bobStream&&requests.filter(item=>item.path==="/api/watch/start").length===startsBeforePause,
      "Controles seguem válidos na pausa sem trocar mídia nem inscrição");
    bobMute.click();
    pauseMessage("bob",{type:"video-privacy",generation:1,videoPaused:false});await flush();
    check(pauseCard(0).hidden&&pauseTime.hidden,"Retomada na mesma sessão devolve o vídeo");
    Socket.autoHello=false;
    try {
      pauseLayout.watch({username:"carol",displayName:"Carol",live:{since:pauseSince+10,viewers:1,title:"Pausa 2",preview:null}});
      await flush();
      pauseMessage("carol",{type:"hello",live:true,generation:1,videoPaused:true});await flush();
      sendTracks("carol");await flush();
    } finally { Socket.autoHello=true; }
    check(pauseCard(0).hidden&&!pauseCard(1).hidden&&pauseCard(1).querySelector("strong")!.textContent==="Carol pausou a imagem",
      "Entrada em uma live pausada mostra o cartão só naquele painel");
    pauseLayout.setExpanded(true);await flush();
    const ambient=Array.from(pauseLayout.root.querySelectorAll<HTMLCanvasElement>(".watch-split-ambient"));
    check(pauseLayout.root.classList.contains("watch-split-immersive")&&ambient.length===2&&!ambient[0]!.hidden&&ambient[1]!.hidden,
      "A prévia ambiente do lado pausado fica oculta e a do outro lado continua");
    const carolVideo=pauseSlot(1).querySelector("video")!;
    const carolWasMuted=carolVideo.muted;
    pauseSlot(1).querySelector<HTMLButtonElement>(".audio-ctl .btn")!.click();
    check(carolVideo.muted!==carolWasMuted&&!pauseCard(1).hidden,"Controles do painel pausado continuam clicáveis");
    pauseMessage("carol",{type:"video-privacy",generation:1,videoPaused:false});await flush();
    check(pauseCard(1).hidden&&!ambient[1]!.hidden,"Retomada devolve o vídeo e a prévia do lado pausado");
    pauseMessage("carol",{type:"video-privacy",generation:1,videoPaused:true});await flush();
    pauseMessage("carol",{type:"hello",live:true,generation:1});await flush();
    check(pauseCard(1).hidden&&!ambient[1]!.hidden,"Hello válido sem pausa limpa o cartão");
    pauseLayout.dispose();pauseLayout.root.remove();
    Socket.autoHello=false;
    const noSince=createWatchLayout(client);
    try {
      document.body.append(noSince.root);
      noSince.watch({username:"dave",displayName:"Dave"});await flush();
      Socket.instances.findLast(socket=>new URL(socket.url).searchParams.get("owner")==="dave")!
        .onmessage({data:JSON.stringify({type:"hello",live:true,generation:1,videoPaused:true})});await flush();
      sendTracks("dave");await flush();
    } finally { Socket.autoHello=true; }
    const noSinceCard=noSince.root.querySelector<HTMLElement>(".watch-pause")!;
    check(!noSinceCard.hidden&&noSinceCard.querySelector(".watch-pause-meta span")!.textContent==="A live continua"
      &&noSinceCard.querySelector<HTMLElement>(".watch-pause-time")!.hidden,
      "Sem horário de início o cartão mantém a frase e esconde só o tempo");
    noSince.dispose();noSince.root.remove();
  }
  const own=createWatchLayout(client,{preview:true});document.body.append(own.root);
  own.watch({username:"viewer",displayName:"Prévia"});await flush();sendTracks("viewer");await flush();
  const ownVideo=own.root.querySelector("video")!;
  check(ownVideo.muted && (ownVideo.srcObject as MediaStream).getAudioTracks().length===0,"Própria prévia LiveKit não recebe áudio");
  check(own.root.querySelector<HTMLInputElement>(".volume")!.disabled,"Volume da própria prévia continua bloqueado");
  own.dispose();own.root.remove();
  const remembered=createWatchLayout(client);document.body.append(remembered.root);
  remembered.watch({username:"bob",displayName:"Bob"});await flush();sendTracks("bob");await flush();
  check(remembered.root.querySelector("video")!.volume===0.27 && !remembered.root.querySelector("video")!.muted,"Volume e mudo por transmissão sobrevivem ao reabrir");
  remembered.dispose();remembered.root.remove();
  const changingHost=createWatchLayout(client);document.body.append(changingHost.root);
  changingHost.watch({username:"bob",displayName:"Bob"});await flush();sendTracks("bob");await flush();
  changingHost.watch({username:"dave",displayName:"Dave"});await flush();const unaffectedRoom=sendTracks("dave");await flush();
  const unaffectedStream=changingHost.root.querySelectorAll("video")[1]!.srcObject;
  const republishSocket=Socket.instances.findLast(socket=>new URL(socket.url).searchParams.get("owner")==="bob")!;
  const beforeRepublish=requests.filter(item=>item.path==="/api/watch/start"&&item.body.owner==="bob").length;
  republishSocket.onmessage({data:JSON.stringify({type:"ended",generation:2})});await flush();
  check(unaffectedRoom.state==="connected"&&changingHost.root.querySelectorAll("video")[1]!.srcObject===unaffectedStream,"Troca no publicador não encerra a outra transmissão do espectador");
  republishSocket.onmessage({data:JSON.stringify({type:"live",generation:3})});await flush();sendTracks("bob");await flush();
  check(changingHost.count===2&&requests.filter(item=>item.path==="/api/watch/start"&&item.body.owner==="bob").length===beforeRepublish+1&&changingHost.root.querySelector("video")!.srcObject,"Espectador retoma automaticamente após publicação com nova qualidade ou fonte");
  check(unaffectedRoom.state==="connected"&&changingHost.root.querySelectorAll("video")[1]!.srcObject===unaffectedStream,"Retomada da nova geração preserva conexão e mídia da outra tela");
  changingHost.dispose();changingHost.root.remove();
  let endedLeft=0;
  const endingHost=createWatchLayout(client,{endedLeaveMs:60,onLeave:()=>{endedLeft++;}});document.body.append(endingHost.root);
  endingHost.watch({username:"bob",displayName:"Bob"});await flush();sendTracks("bob");await flush();
  const endingSocket=Socket.instances.findLast(socket=>new URL(socket.url).searchParams.get("owner")==="bob")!;
  endingSocket.onmessage({data:JSON.stringify({type:"ended",generation:4})});await flush();
  check(endingHost.count===1&&endedLeft===0,"Fim da live aguarda a tolerância antes de sair");
  await new Promise(resolve=>setTimeout(resolve,150));await flush();
  check(endingHost.count===0&&endedLeft===1,"Espectador sai sozinho quando a live termina e não volta");
  endingHost.dispose();endingHost.root.remove();
  {
    // Tela 20: fim da live com resumo, Voltar e outra live; reconexão com contador.
    const since20 = Math.floor(Date.now() / 1000) - (84 * 60 + 8);
    const bob20 = { ...liveUser("bob"), displayName: "Bob", live: { since: since20, viewers: 2, title: "Neon Run — capítulo 4, a perseguição no porto", destination: { kind: "channel" as const, channelId: "geral" } } };
    const carol20 = { ...liveUser("carol"), displayName: "Carol", live: { since: since20, viewers: 1, title: "Vale Antigo", destination: { kind: "channel" as const, channelId: "geral" } } };
    const statesSnapshot = { me: client.session!.user, servers: [{ id: "tela20", name: "Tela 20", ownerId: client.session!.user.id, role: "owner", members: [], channels: [{ id: "geral", name: "geral", live: [bob20, carol20] }] }] };
    let backs = 0;
    let switchedTo = "";
    const statesLayout = createWatchLayout(client, { onBack: () => { backs++; }, onWatchChange: friend => { switchedTo = friend.username; } });
    statesLayout.updateDirectory(statesSnapshot as any);
    document.body.append(statesLayout.root);
    statesLayout.setExpanded(true);
    statesLayout.watch(bob20);
    await flush();
    sendTracks("bob");
    await flush();
    const statesPanel = statesLayout.root.querySelector<HTMLElement>(".watch-panel")!;
    const endedAnnouncement = statesPanel.querySelector<HTMLElement>(".sr-only[role=status]")!;
    let endedAnnouncements = 0;
    const endedObserver = new MutationObserver(records => { endedAnnouncements += records.length; });
    endedObserver.observe(endedAnnouncement, { childList: true });
    statesPanel.querySelector<HTMLButtonElement>(".watch-alongside")!.click();
    const choices20 = [...statesPanel.querySelectorAll<HTMLButtonElement>(".watch-alongside-choice")];
    for (const theme of ["dark", "light", "contrast"] as const) {
      setTheme(theme);
      check(choices20.length > 0 && choices20.every(choice => { choice.focus({ focusVisible: true } as any); return choice.matches(":focus-visible") && getComputedStyle(choice).outlineStyle !== "none"; }), `Escolhas ao lado mostram foco em ${theme}`);
    }
    setTheme("dark");
    statesPanel.querySelector<HTMLButtonElement>(".watch-alongside")!.click();
    const statesSocket = (owner: string) => Socket.instances.findLast(socket => new URL(socket.url).searchParams.get("owner") === owner)!;
    const endedVideo = statesPanel.querySelector<HTMLVideoElement>("video")!;
    Object.defineProperties(endedVideo, { videoWidth: { configurable: true, value: 640 }, videoHeight: { configurable: true, value: 360 }, readyState: { configurable: true, value: 2 } });
    const endedCanvas = statesPanel.querySelector<HTMLCanvasElement>(".watch-ended-frame")!;
    let capturedWithStream = false, captureCount = 0;
    Object.defineProperty(endedCanvas, "getContext", { configurable: true, value: () => ({ drawImage: () => { captureCount++; capturedWithStream = !!endedVideo.srcObject; } }) });
    await new Promise(resolve => setTimeout(resolve, 600));
    check(captureCount === 0, "Reprodução não captura quadros periodicamente");
    statesSocket("bob").onmessage({ data: JSON.stringify({ type: "ended", generation: 9 }) });
    await flush();
    check(captureCount === 1 && capturedWithStream && !endedVideo.srcObject, "Último quadro é capturado antes da limpeza da mídia");
    check(endedAnnouncement.textContent === "Bob encerrou a live" && endedAnnouncements === 1, "Fim anunciado uma vez");
    endedObserver.disconnect();
    delete (endedCanvas as any).getContext;
    const endedCard20 = statesPanel.querySelector<HTMLElement>(".watch-ended")!;
    check(!endedCard20.hidden && endedCard20.querySelector(".watch-ended-title")!.textContent === "Bob encerrou a live"
      && /^1:24:0[0-9] no ar, Neon Run$/.test(endedCard20.querySelector(".watch-ended-meta")!.textContent!)
      && endedCard20.querySelector(".watch-ended-back")!.textContent === "Voltar ao # geral"
      && endedCard20.querySelector(".watch-ended-other")!.textContent === "Assistir Carol"
      && getComputedStyle(endedCard20.querySelector<HTMLElement>(".watch-ended-avatar .avatar")!).width === "44px",
      "Fim da live mostra avatar de 44 px, nome, resumo com duração e título curto, Voltar ao canal e Assistir a outra live");
    statesLayout.updateDirectory({ ...statesSnapshot, servers: [{ ...statesSnapshot.servers[0]!, channels: [{ id: "geral", name: "geral", live: [carol20] }] }] } as any);
    check(/^1:24:0[0-9] no ar, Neon Run$/.test(endedCard20.querySelector(".watch-ended-meta")!.textContent!), "Fim preserva duração quando o snapshot remove a live");
    endedCard20.querySelector<HTMLButtonElement>(".watch-ended-other")!.click();
    await flush();
    check(statesLayout.count === 1 && statesLayout.watchingName === "Carol" && statesPanel.dataset.state !== "ended" && endedCard20.hidden,
      "Assistir Carol troca a live encerrada por Carol na mesma tela");
    check(switchedTo === "carol", "Trocar a live encerrada notifica a navegação");
    sendTracks("carol");
    await flush();
    statesSocket("carol").onmessage({ data: JSON.stringify({ type: "ended", generation: 9 }) });
    await flush();
    check(!endedCard20.hidden && endedCard20.querySelector(".watch-ended-title")!.textContent === "Carol encerrou a live",
      "Carol também termina no cartão da mesma tela");
    endedCard20.querySelector<HTMLButtonElement>(".watch-ended-back")!.click();
    await flush();
    check(statesLayout.count === 0 && backs === 1, "Voltar ao # geral fecha a live encerrada e volta ao canal");
    statesLayout.dispose();
    statesLayout.root.remove();

    const focusLayout = createWatchLayout(client, { onBack() {} });
    focusLayout.updateDirectory(statesSnapshot as any);
    document.body.append(focusLayout.root);
    focusLayout.setExpanded(true);
    focusLayout.watch(bob20);
    focusLayout.watch(carol20);
    focusLayout.root.querySelector<HTMLButtonElement>(".watch-split-pill .watch-mix-toggle")!.click();
    const focusedPresets = [...focusLayout.root.querySelectorAll<HTMLButtonElement>(".watch-split-bottom .watch-mix-presets .btn")];
    for (const theme of ["dark", "light", "contrast"] as const) {
      setTheme(theme);
      check(focusedPresets.length === 3 && focusedPresets.every(preset => { preset.focus({ focusVisible: true } as any); return preset.matches(":focus-visible") && getComputedStyle(preset).outlineStyle !== "none"; }), `Presets de mistura mostram foco em ${theme}`);
    }
    setTheme("dark");
    focusLayout.dispose();
    focusLayout.root.remove();

    const reconnectLayout = createWatchLayout(client);
    reconnectLayout.updateDirectory(statesSnapshot as any);
    document.body.append(reconnectLayout.root);
    reconnectLayout.watch(bob20);
    await flush();
    const reconnectRoom = sendTracks("bob");
    await flush();
    const announcement = reconnectLayout.root.querySelector<HTMLElement>(".sr-only[role=status]")!;
    let announcements = 0;
    const observer = new MutationObserver(records => { announcements += records.length; });
    observer.observe(announcement, { childList: true });
    reconnectRoom.emit(RoomEvent.Reconnecting);
    await flush();
    check(announcement.textContent === "Reconectando com Bob…" && announcements === 1, "Reconexão anunciada uma vez");
    const reconnectCard = reconnectLayout.root.querySelector<HTMLElement>(".watch-reconnecting-card")!;
    const reconnectMeta = () => reconnectCard.querySelector(".watch-reconnecting-meta")!.textContent!;
    check(!reconnectCard.hidden && reconnectCard.querySelector(".watch-reconnecting-title")!.textContent === "Reconectando com Bob…"
      && /^A conexão caiu há 0 s$/.test(reconnectMeta()) && !!reconnectCard.querySelector(".watch-reconnecting-loader svg"),
      "Reconectando mostra o nome do transmissor, o contador inicial e o ícone girando");
    await new Promise(resolve => setTimeout(resolve, 1100));
    await flush();
    check(/^A conexão caiu há [12] s$/.test(reconnectMeta()), "O contador de reconexão atualiza a cada segundo");
    check(announcements === 1, "Contador não gera anúncios");
    reconnectRoom.emit(RoomEvent.Reconnected);
    for (let attempt = 0; attempt < 20 && !reconnectCard.hidden; attempt++) {
      context.fillStyle = attempt % 2 ? "#1a1a1b" : "#1a1a1a";
      context.fillRect(0, 0, 1, 1);
      await new Promise(resolve => setTimeout(resolve, 25));
      await flush();
    }
    check(reconnectCard.hidden, "A retomada esconde o cartão de reconexão");
    check(announcement.textContent === "Ao vivo" && announcements === 2, "Retomada anunciada uma vez");
    observer.disconnect();
    reconnectLayout.dispose();
    check(!announcement.isConnected, "Região de anúncio removida no dispose");
    reconnectLayout.root.remove();

    const originalRequest = client.request;
    client.request = async (method, path, body) => {
      if (path === "/api/watch/start") throw new ApiFailure(403, "negado", "Falha");
      return originalRequest(method, path, body);
    };
    const errorLayout = createWatchLayout(client);
    document.body.append(errorLayout.root);
    const errorAnnouncement = errorLayout.root.querySelector<HTMLElement>(".sr-only[role=status]")!;
    let errorsAnnounced = 0;
    const errorObserver = new MutationObserver(records => { errorsAnnounced += records.length; });
    errorObserver.observe(errorAnnouncement, { childList: true });
    errorLayout.watch(bob20);
    await waitUntil(() => !!errorAnnouncement.textContent, "anúncio de falha");
    check(errorAnnouncement.textContent === "Não foi possível assistir. Tente novamente ou copie o diagnóstico em Detalhes da live." && errorsAnnounced === 1, "Falha anunciada uma vez");
    errorObserver.disconnect();
    errorLayout.dispose(); errorLayout.root.remove();
    const originalGetCapabilities = typeof RTCRtpReceiver !== "undefined" ? RTCRtpReceiver.getCapabilities : undefined;
    if (typeof RTCRtpReceiver !== "undefined") {
      RTCRtpReceiver.getCapabilities = (kind: string) => kind === "video"
        ? { codecs: [{ mimeType: "video/H264", clockRate: 90000 }], headerExtensions: [] }
        : originalGetCapabilities?.call(RTCRtpReceiver, kind) ?? null;
    }
    client.request = async (method, path, body) => {
      if (path === "/api/watch/start") {
        return { viewerId: "v-av1", generation: 1, audio: true, av1: true, provider: "cloudflare", offer: "v=0\r\n" };
      }
      if (path === "/api/watch/leave") return {};
      return originalRequest(method, path, body);
    };
    const av1Since = Math.floor(Date.now() / 1000) - (84 * 60 + 8);
    const av1Bob = {
      ...bob20,
      live: { since: av1Since, viewers: 3, title: "Neon Run — capítulo 4", quality: "1080p60", destination: { kind: "channel" as const, channelId: "geral" } },
    };
    const av1Members = [
      { id: "edu", username: "edu", displayName: "Edu", avatar: null, role: "member" as const, online: true, watching: "Bob" },
      { id: "hugo", username: "hugo", displayName: "Hugo", avatar: null, role: "member" as const, online: true, watching: "Bob" },
      { id: "fabi", username: "fabi", displayName: "Fabi", avatar: null, role: "member" as const, online: true, watching: "Bob" },
    ];
    const av1Snapshot = {
      me: client.session!.user,
      servers: [{ id: "tela20", name: "Tela 20", ownerId: client.session!.user.id, role: "owner", members: av1Members, channels: [{ id: "geral", name: "geral", live: [av1Bob, carol20] }] }],
    };
    for (const k of Object.keys(localStorage)) if (k.startsWith("ms.audio.viewer")) localStorage.removeItem(k);
    localStorage.setItem("ms.audio.viewer", JSON.stringify({ volume: 0.7, muted: false, lastVolume: 0.7 }));
    const av1Layout = createWatchLayout(client, { onBack() {} });
    av1Layout.setExpanded(true);
    av1Layout.updateDirectory(av1Snapshot as any);
    document.body.append(av1Layout.root);
    av1Layout.watch(av1Bob);
    await waitUntil(() => !av1Layout.root.querySelector<HTMLElement>(".watch-unsupported")?.hidden, "cartão sem AV1");
    const av1Card = av1Layout.root.querySelector<HTMLElement>(".watch-unsupported")!;
    const av1Title = av1Card.querySelector<HTMLElement>(".watch-unsupported-body > strong")!;
    const av1Mute = av1Layout.root.querySelector<HTMLButtonElement>(".audio-ctl .btn")!;
    const av1Volume = av1Layout.root.querySelector<HTMLInputElement>(".audio-ctl .volume")!;
    check(!av1Card.hidden
      && av1Title.textContent === "Seu navegador não reproduz AV1"
      && av1Card.querySelector(".watch-unsupported-meta")?.textContent === "Peça para Bob trocar para H.264. A live continua."
      && av1Card.querySelector(".watch-unsupported-back")?.textContent === "Voltar ao # geral",
      "Tela 07 sem AV1 mostra cartão e texto esperado");
    check(av1Layout.root.querySelector(".watch-compact-time:not([hidden])")?.textContent === "1:24:08",
      `Tela 07 sem AV1 mantém tempo da live (${av1Layout.root.querySelector(".watch-compact-time")?.textContent} hidden=${av1Layout.root.querySelector<HTMLElement>(".watch-compact-time")?.hidden})`);
    check(av1Layout.root.querySelector(".watch-quality:not([hidden])")?.textContent === "1080p",
      `Tela 07 sem AV1 mantém 1080p (${av1Layout.root.querySelector(".watch-quality")?.textContent} hidden=${av1Layout.root.querySelector<HTMLElement>(".watch-quality")?.hidden})`);
    check(av1Layout.root.querySelector(".watch-metadata")?.textContent === "Neon Run — capítulo 4"
      && Boolean(av1Layout.root.querySelector(".watch-spectators")?.textContent?.includes("3 assistindo")),
      `Tela 07 sem AV1 mostra subtítulo e 3 assistindo (${av1Layout.root.querySelector(".watch-metadata")?.textContent} / ${av1Layout.root.querySelector(".watch-spectators")?.textContent})`);
    check(av1Mute.dataset.soundIcon === "volume" && !av1Volume.disabled && Number(av1Volume.value) >= 70,
      `Tela 07 sem AV1 mantém som ligado (${av1Mute.dataset.soundIcon} disabled=${av1Volume.disabled} val=${av1Volume.value})`);
    check(document.activeElement === av1Title
      && av1Layout.root.querySelector(".sr-only[role=status]")?.textContent === "Seu navegador não reproduz AV1",
      "Tela 07 sem AV1 foca título e anuncia estado");
    if (typeof RTCRtpReceiver !== "undefined" && originalGetCapabilities) {
      RTCRtpReceiver.getCapabilities = originalGetCapabilities;
    }
    av1Layout.dispose(); av1Layout.root.remove();
    client.request = originalRequest;
  }
  await checkMiniPlayerLayout(client,sendTracks,check,flush);
  const final=createWatchLayout(client);document.body.append(final.root);
  final.watch({username:"bob",displayName:"Bob · LiveKit"});await flush();sendTracks("bob");
  final.watch({username:"legacy",displayName:"Cloudflare"});await flush();
  (window as any).qa={ok:true,checks,mediaServerContacted:false};
} catch(error) { (window as any).qa={ok:false,checks,error:error instanceof Error ? error.stack : String(error)}; }
