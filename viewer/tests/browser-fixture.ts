import { mountChannel } from "./channel-fixture";
import { mountSidebar } from "./sidebar-fixture";
import { mountWatch } from "./watch-fixture";
import { checkFriends } from "./friends-fixture";
import { createInviteLanding, createInviteManager } from "../shared/invite-ui";
import { createLogin, createRecoveryNotice, createWatchLayout } from "../shared/ui";
import { createLiveControls } from "../../apps/madscreen-app/src/live-controls";
import { showTrayNotice } from "../../apps/madscreen-app/src/tray-notice";
import { MadClient, ApiFailure } from "../shared/client";
import { createSfuAdminPanel } from "../shared/sfu-admin";
import { createServers } from "../shared/servers-ui";
import { createShortcutSettings } from "../../apps/madscreen-app/src/views/shortcuts";
import { createSettingsView } from "../../apps/madscreen-app/src/views/settings";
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
import { icon } from "../shared/icons";
import { currentTheme, initializeTheme, setTheme } from "../shared/theme";
import { setWatchKey, watchKey } from "../shared/watch-keys";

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
  url: string;
  static OPEN=1;readyState=1;onopen:any;onmessage:any;onclose:any;
  constructor(url:string){this.url=url;Socket.instances.push(this);queueMicrotask(()=>{this.onopen?.();this.onmessage?.({data:JSON.stringify({type:"hello",live:true,generation:1})});});}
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

try {
  localStorage.clear();
  (window as any).shellSidebarHtml = `<div class="brand">${icon("logo")}madscreen</div><nav class="nav" aria-label="Navegação">${([['users','Servidores'],['monitor','Compartilhar'],['play','Assistir'],['settings','Conta']] as const).map(([name,label])=>`<button class="nav-item" aria-label="${label}" title="${label}">${icon(name)}<span class="grow">${label}</span></button>`).join('')}</nav>`;
  let previewResolve: (value: any) => void = () => {};
  const loginClient = new MadClient(location.origin);
  loginClient.providers = async () => ({discord:true,google:false,firstUser:false});
  loginClient.previewInvite = async (value: string) => value === "OLD" ? await new Promise(resolve => { previewResolve = resolve; }) : ({inviter:{displayName:"Amigo"},server:{name:"Servidor novo"},channel:{name:"Jogos"}}) as any;
  const login = createLogin(loginClient, {openUrl(){},onLoggedIn(){},invite:"OLD"});
  document.body.append(login); await flush();
  const inviteInput = login.querySelector<HTMLInputElement>('input[autocomplete="off"]')!;
  inviteInput.value = "NEW"; inviteInput.dispatchEvent(new Event("input")); await new Promise(resolve=>setTimeout(resolve,450)); await flush();
  previewResolve({inviter:{displayName:"Antigo"},server:{name:"Destino antigo"}}); await flush();
  check(login.textContent?.includes("Servidor novo · # Jogos") && !login.textContent?.includes("Destino antigo"), "Destino do convite aparece ao digitar e ignora respostas antigas");
  const fallbackDetails = login.querySelector<HTMLDetailsElement>("details")!;
  fallbackDetails.open = true; await flush();
  const order = Array.from(login.querySelectorAll<HTMLElement>("summary, button, input")).filter(node => !node.closest("[hidden]")).map(node => node.textContent?.trim() || node.getAttribute("placeholder"));
  check(order.indexOf("Entrar sem Discord") < order.indexOf("Continuar com Discord") && order.indexOf("Criar conta") < order.indexOf("Continuar com Discord"), "Com a alternativa aberta, a ordem do DOM segue a ordem visual");
  fallbackDetails.open = false; await flush();
  check(!login.querySelector("details")!.open && Array.from(login.querySelectorAll("button")).find(b=>b.textContent?.includes("Google"))!.hidden, "Discord principal, contingência expansível e provedor desabilitado oculto");
  (window as any).loginUiHtml=login.outerHTML;
  login.querySelector("details")!.open = true;
  await flush();
  (window as any).alternateLoginUiHtml=login.outerHTML;
  login.remove();
  let savedRecovery = "";
  const recovery = createRecoveryNotice("EXEMPLO-DE-CHAVE-TESTE", () => {}, {
    save: async key => { savedRecovery = key; return true; },
  });
  document.body.append(recovery);
  (window as any).recoveryUiHtml = recovery.outerHTML;
  [...recovery.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent==="Salvar em arquivo")!.click();
  await flush();
  check(recovery.textContent?.includes("Chave salva") && savedRecovery==="EXEMPLO-DE-CHAVE-TESTE"
    && [...recovery.querySelectorAll("button")].find(button=>button.textContent==="Continuar")?.disabled,
    "Salvar a chave usa o seletor do app e ainda exige confirmação de que foi guardada");
  recovery.remove();
  const inviteClient = new MadClient(location.origin);
  inviteClient.previewInvite = async () => ({ kind:"server", inviter:{id:"ana",username:"ana",displayName:"Ana",avatar:null},
    server:{id:"os",name:"Os de Sempre"}, channel:{id:"geral",name:"geral"}, expiresAt:Math.floor(Date.now()/1000)+86400, uses:2, maxUses:5 });
  inviteClient.request = async () => ({ downloadAvailable:true }) as never;
  const inviteLanding = createInviteLanding(inviteClient, "DEMO-2026", "bruno");
  document.body.append(inviteLanding);
  await flush();
  check(inviteLanding.querySelector("a")?.textContent==="Assistir pelo navegador" && inviteLanding.querySelector("h1")?.textContent==="Assistir à live" && inviteLanding.textContent?.includes("Restam 3 usos")
    && inviteLanding.querySelector('a[href="/download/windows"]'), "Convite de live destaca assistir e informa usos reais");
  (window as any).inviteLandingUiHtml = inviteLanding.outerHTML;
  inviteLanding.remove();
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
  liveControls.render({ phase:"live", session_id:20, publishing:true, publishing_connected:true, source:"Janela do teste",
    width:1920, height:1080, fps:60, audio_active:1, privacy_supported:true } as any);
  document.body.append(liveControls.root);
  [...liveControls.root.querySelectorAll("button")].find(button => button.textContent==="Pausar imagem")!.click();
  check(liveControlsActions.join()==="pause" && liveControls.root.textContent?.includes("Conectado"), "O painel da bandeja usa os controles e a conexão da live existente");
  const localViewers = liveControls.root.querySelector<HTMLElement>('[aria-label="Quem assiste"]')!;
  liveControls.renderViewers({sessionId: 19, connections: 1, names: ["Sessão anterior"]});
  check(localViewers.hidden && !localViewers.textContent, "A bandeja descarta nomes de outra sessão");
  liveControls.renderViewers({sessionId: 20, connections: 2, names: ["Pessoa de teste (2 conexões)"]});
  check(!localViewers.hidden && localViewers.textContent?.includes("Pessoa de teste (2 conexões)")
    && localViewers.textContent.includes("1 pessoa assistindo"), "A bandeja mostra os nomes e conexões da live atual");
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
  const watchView=createWatchView(()=>watchView.show?.(),()=>{},()=>{});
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
    [...failedMini.root.querySelectorAll<HTMLButtonElement>('button')].find(button=>button.textContent==='Mini-player')!.click();await flush();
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
    const register = [...shortcuts.querySelectorAll("button")].find(button => button.textContent === "Registrar no sistema")!;
    const edit = shortcuts.querySelector<HTMLButtonElement>('.shortcut-row button')!;
    const statuses = () => [...shortcuts.querySelectorAll('.shortcut-row [role="status"]')].slice(0,3).map(item => item.textContent).join();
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
    check(portalCalls === 2 && saved === localStorage.getItem(shortcutStorage) && edit.textContent === "Ctrl+Shift+P"
      && statuses() === "Registrado,Registrado,Registrado" && shortcuts.textContent?.includes("Os atalhos anteriores foram mantidos"),
      "Resposta parcial com sessão anterior mantém as teclas e os estados ativos");
    register.click(); await flush();
    check(portalCalls === 3 && saved === localStorage.getItem(shortcutStorage)
      && statuses() === "Registrado,Registrado,Registrado", "Registrar sem editar também preserva a sessão anterior após recusa");
    portalResponse = ["registered", "registered", "registered"];
    editFirst(); await flush();
    check(portalCalls === 4 && localStorage.getItem(shortcutStorage)?.includes("Ctrl+Shift+F9")
      && edit.textContent === "Ctrl+Shift+F9" && !shortcuts.textContent?.includes("Os atalhos anteriores foram mantidos"),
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
  const themeButton = (label: string) => [...settings.root.querySelectorAll<HTMLButtonElement>('[aria-label="Tema da interface"] button')].find(button => button.textContent === label)!;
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
  const adminCalls:any[]=[];
  const adminStatus={mode:"auto",provider:"livekit",health:{cloudflare:{status:"down",latencyMs:10,errorRate:1},livekit:{status:"healthy",latencyMs:5,errorRate:0}},usage:{bytes:{cloudflare:900e9,livekit:100e9},quotaBytes:1e12,threshold:0.9,resetsAt:Date.UTC(2026,10,1),quotaEnforced:false as boolean|undefined},transitions:[{at:Date.UTC(2026,9,31),from:"cloudflare",to:"livekit",reason:"usage-threshold"}]};
  const admin=createSfuAdminPanel({request:async(_method:any,path:any,body:any)=>{
    adminCalls.push({path,body});
    if(body?.mode)adminStatus.mode=body.mode;
    return structuredClone(adminStatus) as never;
  }});
  document.body.append(admin.root);admin.show();await flush();
  check(!admin.root.hidden&&admin.root.textContent!.includes("900,00 GB")&&admin.root.textContent!.includes("limite de uso estimado"),"Admin mostra estimativa mensal, saúde e aviso de troca");
  check([...admin.root.querySelectorAll('.probe')].some(probe => probe.textContent?.includes('Controle') && probe.querySelector('.state')?.textContent === 'Saudável') && admin.root.textContent!.includes("Não foi possível determinar a saúde do vídeo"),"Admin distingue saúde de controle de mídia desconhecida");
  check(admin.root.textContent!.includes("Troca por consumo desativada"),"Admin não anuncia troca por estimativa sem calibração confirmada");
  const adminMode=admin.root.querySelector("select")!;
  adminMode.value="cloudflare";adminMode.dispatchEvent(new Event("change"));await flush();
  check(adminCalls.at(-1).body.mode==="cloudflare","Admin permite forçar provedor sem redeploy");
  admin.root.querySelector("button")!.click();await flush();
  check(adminCalls.at(-1).body.refresh===true,"Admin permite verificar serviços");
  adminStatus.usage.quotaEnforced=undefined;
  admin.root.querySelector("button")!.click();await flush();
  check(admin.root.textContent!.includes("Não foi possível determinar se a troca por consumo está ativa")&&!admin.root.textContent!.includes("Troca por consumo desativada"),"Worker antigo sem quotaEnforced não é anunciado como orçamento desativado");
  adminStatus.usage.quotaEnforced=true;
  admin.root.querySelector("button")!.click();await flush();
  check(admin.root.textContent!.includes("Troca em 90%"),"Orçamento explicitamente habilitado conserva informação do limiar");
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
  const ownerSnapshot={me:client.session!.user,friends:[],incoming:[],outgoing:[],servers:[{id:"owner-server",name:"Servidor de teste",role:"owner",members:[],channels:[{id:"general",name:"Geral",live:[]},{id:"second",name:"Segundo",live:[]}]}]};
  let renames=0;
  ownerClient.renameChannel=async(_server,_channel,name)=>{renames++;ownerSnapshot.servers[0]!.channels[0]!.name=name;return structuredClone(ownerSnapshot) as any;};
  const shareTargets:any[]=[];let accountOpened=0;
  const ownerDirectory=createServers(ownerClient,{onWatch:()=>{},onShare:target=>{shareTargets.push(target);},onSettings:()=>{accountOpened++;}});
  ownerDirectory.select({serverId:"squad",serverName:"Squad",channelId:"general",channelName:"Geral"});
  document.body.append(ownerDirectory.root);ownerDirectory.update(ownerSnapshot as any);
  ownerDirectory.setConnected(true);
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
  ownerClient.createInvite=async()=>({code:"TEST-CODE",link:"https://example.invalid/i/TEST-CODE",expiresAt:Math.floor(Date.now()/1000)+7*86400,maxUses:5});
  const inviteAction=ownerDirectory.root.querySelector<HTMLButtonElement>('[data-focuskey="invite"]')!;
  inviteAction.focus();inviteAction.click();await flush();
  const inviteDialog=document.querySelector<HTMLDialogElement>('.server-dialog')!;
  const inviteLink=inviteDialog.querySelector<HTMLInputElement>('input[readonly]');
  check(inviteDialog.open && !!inviteLink && inviteDialog.querySelector(`label[for="${inviteLink.id}"]`)?.textContent==="Link do convite" && !ownerDirectory.root.querySelector('input[readonly]'),"Convite abre em diálogo com rótulo visível, sem inserir painel no topo do diretório");
  check(inviteDialog.textContent?.includes("Vale por 7 dias e para até 5 pessoas"),"Convite mostra validade e limite de usos");
  await new Promise(resolve=>setTimeout(resolve,50));
  check(inviteDialog.open,"Convite não fecha sozinho");
  const clipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  const originalExecCommand = document.execCommand;
  try {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async () => {} } });
    const copyInvite = inviteDialog.querySelector<HTMLButtonElement>('[data-focuskey="copy-invite"]')!;
    copyInvite.click(); await flush();
    check(inviteDialog.querySelector('[role="status"]')?.textContent?.startsWith("Cole o link") && copyInvite.textContent==="Link copiado" && inviteDialog.open, "Cópia de convite anuncia sucesso e mantém o diálogo aberto");
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async () => { throw Error("blocked"); } } });
    document.execCommand = () => false;
    copyInvite.click(); await flush();
    const selectedLink = inviteDialog.querySelector('input')!;
    check(inviteDialog.querySelector('[role="status"]')?.textContent?.includes("Ctrl+C") && document.activeElement === selectedLink && selectedLink.selectionEnd === selectedLink.value.length, "Falha de cópia explica alternativa e seleciona o link");
  } finally {
    if (clipboardDescriptor) Object.defineProperty(navigator, "clipboard", clipboardDescriptor);
    else Reflect.deleteProperty(navigator, "clipboard");
    document.execCommand = originalExecCommand;
  }
  inviteDialog.querySelector<HTMLButtonElement>('[data-focuskey="close-invite"]')!.click();await flush();
  check(!document.querySelector('.server-dialog') && document.activeElement===ownerDirectory.root.querySelector('[data-focuskey="invite"]'),"Fechar convite remove o diálogo e devolve foco ao botão");
  ownerDirectory.root.querySelector<HTMLButtonElement>('[data-focuskey="invite"]')!.click();await flush();
  const timedInvite=document.querySelector<HTMLDialogElement>('.server-dialog')!;
  timedInvite.close();await flush();
  check(!timedInvite.isConnected&&!document.querySelector('.server-dialog'),"Convite só fecha por ação de quem convida (Fechar ou Esc)");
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
  ownerDirectory.root.querySelector<HTMLButtonElement>('[data-focuskey="server-remove"]')!.click();await flush();
  const removeDialog=document.querySelector<HTMLDialogElement>('.server-dialog')!;
  check(removeDialog.textContent?.includes('Todos os canais, convites e transmissões'),"Apagar servidor mantém confirmação explícita das consequências");
  check(document.getElementById(removeDialog.getAttribute('aria-describedby')!)?.textContent?.includes('Todos os canais'), "Confirmação destrutiva associa consequências à descrição acessível");
  const confirmName = removeDialog.querySelector("input")!;
  confirmName.value = "outro nome";
  removeDialog.querySelector("form")!.requestSubmit();
  check(removeDialog.open && confirmName.getAttribute("aria-invalid")==="true", "Apagar servidor exige o nome correto");
  ownerDirectory.update({ servers: [] } as any);
  removeDialog.querySelector<HTMLButtonElement>('button[type="button"]')!.click();await flush();
  check(document.activeElement === ownerDirectory.root.querySelector('.server-add-menu > summary'), "Cancelar após remoção do acionador recupera foco na navegação disponível");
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
  ownerDirectory.update({servers:[{...ownerSnapshot.servers[0],members:[
    {...liveUser("ana"),displayName:"Ana",role:"owner"},
    {...liveUser("bruno"),displayName:"Bruno com um nome bastante longo",role:"member"},
    {...liveUser("carol"),displayName:"Carol",role:"member",online:false},
  ],channels:[{id:"general",name:"Geral",live:[countedBob,countedCarol]},{id:"second",name:"Jogos",live:[]}]}]} as any);
  check(ownerDirectory.root.querySelector('.channel-live-count')?.textContent==='2 ao vivo',"Lista lateral mostra quantidade de lives; espectadores permanecem nas miniaturas");
  ownerDirectory.setConnected(true);
  (window as any).directoryUiHtml=ownerDirectory.root.outerHTML;
  (window as any).mountMenuDirectory = () => {
    const menuDirectory = createServers(ownerClient, { onWatch() {}, onShare() {} });
    const server = structuredClone(ownerSnapshot.servers[0]!);
    menuDirectory.select({serverId:"owner-server",serverName:"Teste",channelId:"general",channelName:"Geral"});
    menuDirectory.update({ servers: [{ ...server, members: [{ ...liveUser("bruno"), role: "member" }] }] } as any);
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
  check(directoryButtons().every(button=>button.title.startsWith("Assistir:")),"Diretório oferece Assistir antes de abrir uma tela");
  layout.watch({username:"bob",displayName:"Bob · LiveKit"});await flush();const bob=sendTracks("bob");
  directory.show();
  check(directoryButtons()[0]!.title==="Voltar à transmissão: bob"&&directoryButtons()[1]!.title==="Assistir ao lado: carol","Diretório distingue live aberta de segunda transmissão");
  showDirectoryLives(["carol","bob","dave"]);
  directory.root.querySelector<HTMLButtonElement>('[data-focuskey="alongside-carol"]')!.click();
  await flush();const carol=sendTracks("carol");await flush();
  check(layout.count===2,"Abrir ao lado usa a segunda tela sem desligar a primeira");
  showDirectoryLives(["bob","carol","dave"]);
  directory.show();
  check(directoryButtons()[2]!.title==="Trocar por uma das duas: dave","Diretório avisa que uma terceira live troca uma das duas");
  check(layout.count===2 && layout.root.querySelector(".watch-grid.split"),"Splitscreen abre duas sessões LiveKit");
  const slots=Array.from(layout.root.querySelectorAll<HTMLElement>(".watch-slot"));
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
  check(!help.open && help.querySelectorAll('dd.mono').length===6 && infoButton.getAttribute('aria-expanded')==='false',"Estatísticas e diagnóstico ficam sob demanda, fora do vídeo");
  infoButton.click();
  check(help.open && infoButton.getAttribute('aria-expanded')==='true' && help.querySelector('.watch-health')?.textContent!=='',"Detalhes da live abrem por ação, com o i marcado e o estado em palavra, sem interromper a live");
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
  const swap=buttons.find(button=>button.textContent==="Trocar destaque")!;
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
  check(swap.hidden && equal.hidden && layout.root.querySelector<HTMLElement>(".watch-mix-toggle")!.hidden && !layout.root.querySelector(".featured-first, .featured-second"),"Fechar uma tela remove o destaque e oculta controles de duas telas");
  check(!slots[1]!.querySelector("video")!.muted,"Fechar o destaque libera som da única tela restante");
  directory.show();
  check(directoryButtons()[0]!.textContent==="Assistir ao lado","Diretório volta a oferecer segunda tela após fechar uma live");
  directory.dispose();
  layout.dispose();layout.root.remove();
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
  await checkMiniPlayerLayout(client,sendTracks,check,flush);
  const final=createWatchLayout(client);document.body.append(final.root);
  final.watch({username:"bob",displayName:"Bob · LiveKit"});await flush();sendTracks("bob");
  final.watch({username:"legacy",displayName:"Cloudflare"});await flush();
  (window as any).qa={ok:true,checks,mediaServerContacted:false};
} catch(error) { (window as any).qa={ok:false,checks,error:error instanceof Error ? error.stack : String(error)}; }
