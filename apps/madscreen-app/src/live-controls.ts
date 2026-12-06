import "@shared/tokens.css";
import "./styles.css";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { emitTo, listen } from "@tauri-apps/api/event";
import { errorText, getState, onShareState, type ShareState, type TrayViewers } from "./api";
import { el } from "./dom";

export function createLiveControls(action: (name: string) => Promise<void>, openShare: () => Promise<void>) {
  const status = el("p", { class: "small", role: "status" });
  const connection = el("p", { class: "small muted" });
  const detail = el("p", { class: "mono muted" });
  const source = el("strong");
  const start = el("button", { class: "btn primary", type: "button" }, "Compartilhar tela");
  const pause = el("button", { class: "btn", type: "button" }, "Pausar imagem");
  const audio = el("button", { class: "btn", type: "button" }, "Som do jogo");
  const stop = el("button", { class: "btn", type: "button" }, "Encerrar live");
  const sourceCard = el("div", { class: "live-controls-source card stack tight" }, source, detail, connection);
  const viewerHeading = el("strong");
  const viewerNames = el("ul", { class: "live-controls-viewer-list" });
  const viewers = el("section", { class: "stack tight small", hidden: true, ariaLabel: "Quem assiste" }, viewerHeading, viewerNames);
  const root = el("main", { class: "live-controls stack", ariaLabel: "Controle da live" },
    el("div", { class: "row between" }, el("strong", {}, "madscreen"), status), sourceCard, viewers, start, audio, pause, stop);
  const showError = (error: unknown): void => { status.textContent = errorText(error); };
  let liveSession: number | undefined;
  let summary: TrayViewers | null = null;
  const renderViewerSection = (): void => {
    viewers.hidden = !summary || liveSession !== summary.sessionId;
    if (viewers.hidden || !summary) {
      viewerNames.replaceChildren();
      viewerHeading.textContent = "";
      return;
    }
    const { connections, names } = summary;
    viewerHeading.textContent = connections === 0 ? "Ninguém assistindo"
      : names.length ? `${names.length} ${names.length === 1 ? "pessoa assistindo" : "pessoas assistindo"}`
        : `${connections} ${connections === 1 ? "conexão" : "conexões"}`;
    viewerNames.hidden = names.length === 0;
    viewerNames.replaceChildren(...names.map(name => el("li", { textContent: name })));
  };
  const render = (state: ShareState): void => {
    const live = state.phase === "live";
    const active = state.phase !== "idle";
    const nextSession = live && state.publishing && state.publishing_connected ? state.session_id : undefined;
    if (liveSession !== nextSession) {
      if (liveSession !== undefined && summary?.sessionId === liveSession) summary = null;
      liveSession = nextSession;
      renderViewerSection();
    }
    status.textContent = live && state.publishing ? "Ao vivo" : active ? "Compartilhamento ativo" : "Você não está ao vivo";
    start.hidden = active;
    sourceCard.hidden = !active;
    source.textContent = state.source ?? "";
    detail.textContent = state.width > 0 ? `${state.width}×${state.height} · ${state.fps.toFixed(0)} FPS` : "";
    connection.textContent = state.publishing_connected === true ? "Conectado"
      : state.publishing_connected === false ? "Reconectando" : "";
    audio.hidden = !active || !state.audio_active;
    pause.hidden = !active;
    stop.hidden = !active;
    audio.disabled = pause.disabled = !live || !state.privacy_supported || state.privacy_pending === true;
    audio.setAttribute("aria-pressed", String(!state.audio_muted));
    pause.textContent = state.privacy_video === "paused" ? "Voltar imagem" : "Pausar imagem";
    stop.disabled = state.phase === "stopping";
  };
  for (const [name, button] of [["pause", pause], ["audio", audio], ["stop", stop]] as const) {
    button.addEventListener("click", () => { void action(name).catch(showError); });
  }
  start.addEventListener("click", () => { void openShare().catch(showError); });
  return { root, render, showError, renderViewers(next: TrayViewers | null) {
    summary = next;
    renderViewerSection();
  } };
}

if (isTauri() && location.pathname.endsWith("/tray.html")) {
  const controls = createLiveControls(action => invoke("tray_live_action", { action }), () => invoke("open_share_from_tray"));
  document.body.append(controls.root);
  document.documentElement.dataset.theme = "dark";
  document.addEventListener("keydown", event => {
    if (event.key === "Escape") void invoke("close_live_controls").catch(controls.showError);
  });
  void onShareState(controls.render).then(() => getState()).then(controls.render).catch(controls.showError);
  void listen<TrayViewers | null>("tray-viewers", event => controls.renderViewers(event.payload))
    .then(() => emitTo("main", "tray-viewers-request")).catch(() => undefined);
}
