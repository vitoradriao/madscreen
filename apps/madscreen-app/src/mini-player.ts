import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { applyVideoAppearance } from "@shared/theme";
import { watchKey } from "@shared/watch-keys";
import { icon } from "@shared/icons";
import { svg } from "./dom";
import { checkRendererRecovery } from "./renderer-recovery";

void checkRendererRecovery();

export interface DetachedPlayer { close(): void }
/** Uma janela por transmissão do layout (até duas lives ao mesmo tempo). */
export const MAX_MINI_PLAYERS = 2;
const active = new Set<object>();
/** O mesmo palco nunca vai para duas janelas. */
const detachedStages = new WeakSet<HTMLElement>();
export interface MiniPlayerHost {
  invoke<T>(command: string, args: Record<string, unknown>): Promise<T>;
  listen(event: string, handler: (event: { payload: string }) => void): Promise<UnlistenFn>;
}

/** Move o mesmo palco/elemento; não cria sessão, MediaStream ou receptor. */
export async function openMiniPlayer(stage: HTMLElement, title: string, onReturn?: () => void): Promise<DetachedPlayer> {
  return openMiniPlayerWithHost(stage, title, { invoke, listen }, onReturn);
}

/** Host explícito permite ensaiar o mesmo controle nativo em laboratório isolado. */
export async function openMiniPlayerWithHost(stage: HTMLElement, title: string, host: MiniPlayerHost, onReturn?: () => void): Promise<DetachedPlayer> {
  if (detachedStages.has(stage)) throw Error("Esta transmissão já está no mini-player.");
  if (active.size >= MAX_MINI_PLAYERS) throw Error("Já existem dois mini-players abertos.");
  let allowed = true;
  const reservation = { close: () => { allowed = false; } };
  active.add(reservation);
  detachedStages.add(stage);
  const token = crypto.randomUUID().replaceAll("-", "");
  const home = stage.ownerDocument;
  try {
    if (home.fullscreenElement) await home.exitFullscreen();
    await host.invoke("prepare_miniplayer", { token }); }
  catch (error) { active.delete(reservation); detachedStages.delete(stage); throw error; }
  if (!allowed || !stage.isConnected) {
    active.delete(reservation); detachedStages.delete(stage);
    void host.invoke("control_miniplayer", { action: "close", value: null, token }).catch(() => {});
    throw Error("A reprodução foi encerrada.");
  }
  const popup = window.open(`about:blank#${token}`, `madscreen-mini-${token}`, "width=640,height=360");
  if (!popup) {
    active.delete(reservation); detachedStages.delete(stage);
    void host.invoke("control_miniplayer", { action: "close", value: null, token }).catch(() => {});
    throw Error("Não foi possível abrir o mini-player."); }
  const placeholder = home.createElement("div");
  placeholder.className = "placeholder popout-placeholder";
  placeholder.textContent = "Esta transmissão está no mini-player.";
  const back = home.createElement("button");
  back.className = "btn sm"; back.textContent = "Voltar à janela principal";
  placeholder.append(back);
  const mute = stage.querySelector<HTMLButtonElement>(".audio-ctl button");
  const audioControls = mute?.parentElement;
  const playingVideos = [...stage.querySelectorAll("video")].filter(video => !video.paused);
  stage.replaceWith(placeholder);
  const savedStyle = stage.getAttribute("style");
  let closed = false;
  let presentedDocument: Document | null = null;
  const subscriptions: UnlistenFn[] = [];
  const control = (action: string, value: boolean | null = null) => host.invoke<void>("control_miniplayer", { action, value, token });
  const restore = (activate = false) => {
    if (closed) return;
    closed = true;
    for (const off of subscriptions) off();
    clearInterval(recovery);
    placeholder.replaceWith(stage);
    if (mute && audioControls) audioControls.prepend(mute);
    if (savedStyle === null) stage.removeAttribute("style"); else stage.setAttribute("style", savedStyle);
    for (const video of playingVideos) void video.play().catch(() => {});
    active.delete(handle); detachedStages.delete(stage);
    if (activate) onReturn?.();
    void control(activate ? "return" : "close").catch(() => {});
  };
  const recovery = setInterval(() => {
    try {
      if (popup.closed || (presentedDocument && (popup.document !== presentedDocument
        || stage.ownerDocument !== presentedDocument || !stage.isConnected))) restore();
    } catch { restore(); }
  }, 500);
  const handle = { close: () => restore() };
  active.delete(reservation);
  active.add(handle);
  back.addEventListener("click", () => restore(true));
  try {
    for (const event of ["miniplayer-close-requested", "miniplayer-closed"]) {
      const off = await host.listen(event, message => { if (message.payload === token) restore(); });
      if (closed) off(); else subscriptions.push(off);
    }
    if (closed) throw Error("O mini-player foi fechado antes de abrir.");
    const doc = popup.document;
    const childWindow = doc.defaultView;
    const onPageHide = () => restore();
    childWindow?.addEventListener("pagehide", onPageHide);
    subscriptions.push(() => childWindow?.removeEventListener("pagehide", onPageHide));
    applyVideoAppearance(doc.documentElement);
    doc.title = title;
    doc.addEventListener("fullscreenchange", () => {
      if (!doc.fullscreenElement) void control("fullscreen", false).catch(() => {});
    });
    for (const node of home.querySelectorAll('link[rel="stylesheet"],style')) doc.head.append(node.cloneNode(true));
    const style = doc.createElement("style");
    style.textContent = `
      html, body { margin: 0; width: 100%; height: 100%; overflow: hidden; background: var(--video-bg); color: var(--on-video); }
      body { display: block; }
      .mini-toolbar { position: absolute; z-index: 5; right: var(--sp-3); bottom: var(--sp-3); display: flex;
        align-items: center; gap: var(--sp-1); opacity: 0; pointer-events: none; }
      body:hover .mini-toolbar, body:focus-within .mini-toolbar { opacity: 1; pointer-events: auto; }
      .mini-toolbar .btn { min-height: var(--control-h-sm); padding: var(--sp-1) var(--sp-2);
        font-size: var(--fs-xs); border-radius: var(--r-pill); background: var(--overlay); color: var(--on-video); }
      .mini-toolbar [aria-pressed="true"] { border-color: var(--on-video); }
      .mini-toolbar .icon { width: 16px; height: 16px; }
      .mini-toolbar .mini-top-hint { max-width: min(36vw, 240px); margin: 0; padding: var(--sp-1) var(--sp-2);
        font-size: var(--fs-xs); background: var(--overlay); border-radius: var(--r-sm); }
      .stage { position: absolute; inset: 0; min-height: 0; height: 100% !important;
        aspect-ratio: auto !important; border: 0; border-radius: 0; }
      .stage > .player-top { background: none; padding: var(--sp-2); }
      .stage .player-top > :not(.who), .stage .who > :not(.badge),
      .stage > :is(.controls, .watch-shortcuts) { display: none; }
      .stage video { width: 100%; height: 100%; object-fit: contain; }
    `;
    doc.head.append(style);
    const toolbar = doc.createElement("div"); toolbar.className = "mini-toolbar";
    const top = doc.createElement("button"); top.className = "btn sm"; top.textContent = "Fixar";
    top.setAttribute("aria-pressed", "false");
    const hint = doc.createElement("p"); hint.className = "mini-top-hint"; hint.hidden = true;
    hint.setAttribute("role", "status");
    hint.textContent = "O sistema pode não deixar o mini-player por cima.";
    const setTop = async (wanted: boolean): Promise<void> => {
      top.disabled = true;
      try {
        await control("top", wanted);
        top.setAttribute("aria-pressed", String(wanted));
      } catch {
        top.hidden = true;
        hint.hidden = false;
      } finally { top.disabled = false; }
    };
    top.addEventListener("click", () => { void setTop(top.getAttribute("aria-pressed") !== "true"); });
    const returnButton = doc.createElement("button"); returnButton.className = "btn sm";
    returnButton.append(svg(icon("arrowLeft", "sm")), "Voltar");
    returnButton.addEventListener("click", () => restore(true));
    toolbar.append(hint, top);
    if (mute) toolbar.append(mute);
    toolbar.append(returnButton);
    doc.body.replaceChildren(toolbar, stage);
    presentedDocument = doc;
    doc.addEventListener("keydown", event => {
      if (event.repeat || event.ctrlKey || event.altKey || event.metaKey) return;
      const target = event.target as HTMLElement | null;
      if (target && /^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName)) return;
      if (event.key.toLowerCase() === watchKey("mute")) { event.preventDefault(); mute?.click(); }
      if (event.key.toLowerCase() === watchKey("fullscreen")) stage.querySelector<HTMLButtonElement>(".player-fullscreen")?.click();
    });
    stage.style.cssText = "width:100%;flex:1;min-height:0";
    // Remover/adotar o <video> o pausa e o autoplay não retoma: reinicia a reprodução no novo documento.
    for (const video of playingVideos) void video.play().catch(() => {});
    await control("show");
    if (closed) throw Error("O mini-player foi fechado antes de abrir.");
    void setTop(true);
    for (const video of playingVideos) void video.play().catch(() => {});
    return handle;
  } catch (error) { restore(); throw error; }
}
