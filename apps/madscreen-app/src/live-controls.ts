import "@shared/tokens.css";
import "./styles.css";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { emitTo, listen } from "@tauri-apps/api/event";
import { errorText, getState, onShareState, type ShareState, type TrayViewers } from "./api";
import { el, svg } from "./dom";
import { icon } from "@shared/icons";
import { endingDisplay, type EndingSnapshot } from "./share-ending";
import { initials } from "@shared/dom";

export function createLiveControls(action: (name: string) => Promise<void>, openShare: () => Promise<void>) {
  let ending: EndingSnapshot | null = null;
  let endingTimer: ReturnType<typeof setInterval> | undefined;
  const endingLabel = el("span", { class: "share-ending-label", role: "status", ariaLive: "polite" });
  const endingClock = el("span", { class: "small muted mono" });
  const endingButton = el("button", { class: "btn sm share-ending-action", type: "button" });
  const endingNotice = el("div", { class: "share-toast tray-ending", hidden: true }, endingLabel, endingClock, endingButton);
  const tickEnding = () => { endingClock.textContent = endingDisplay(ending).seconds; };
  const renderEnding = (next: EndingSnapshot | null) => {
    const previous = ending; ending = next;
    const changed = previous?.state !== next?.state || previous?.deadlineMs !== next?.deadlineMs;
    const display = endingDisplay(next); clearInterval(endingTimer);
    endingNotice.hidden = next === null;
    root.classList.toggle("has-tray-ending", next !== null);
    if (endingLabel.textContent !== display.text) endingLabel.textContent = display.text;
    const hadFocus = document.activeElement === endingButton;
    endingButton.hidden = !display.actionable;
    endingButton.textContent = display.action;
    endingButton.classList.toggle("retry", next?.state === "failed"); tickEnding();
    if (next?.deadlineMs != null) endingTimer = setInterval(tickEnding, 200);
    if (changed && display.actionable) endingButton.focus();
    else if (hadFocus && !display.actionable) { if (!stop.hidden && !stop.disabled) stop.focus(); else { root.tabIndex = -1; root.focus(); } }
  };
  endingButton.addEventListener("click", () => { void action(ending?.state === "failed" ? "retry_end" : "cancel_end").catch(showError); });
  const status = el("p", { class: "small", role: "status" });
  const connection = el("p", { class: "small muted live-controls-connection" });
  const detail = el("p", { class: "mono muted" });
  const source = el("strong");
  const previewImage = el("img", { alt: "" });
  const previewBadge = el("span", { class: "badge live" }, "Ao vivo");
  const previewTime = el("span", { class: "live-controls-time", hidden: true });
  const preview = el("div", { class: "live-controls-preview", hidden: true }, previewImage, previewBadge, previewTime);
  const start = el("button", { class: "btn primary", type: "button" }, "Compartilhar tela");
  const pause = el("button", { class: "btn", type: "button" }, svg(icon("eyeOff", "sm")), "Pausar imagem");
  const audioToggle = el("input", { type: "checkbox", class: "settings-switch" });
  const audio = el("label", { class: "row between live-controls-audio" }, el("span", { class: "row tight" }, svg(icon("volume", "sm")), el("span", {}, "Som do jogo")), audioToggle);
  const stop = el("button", { class: "btn", type: "button" }, svg(icon("stop", "sm")), "Encerrar live");
  const sourceCard = el("div", { class: "live-controls-source stack tight" }, preview, source, detail, connection);
  const viewerAvatars = el("span", { class: "live-controls-avatars", ariaHidden: "true" });
  const viewerHeading = el("strong");
  const meta = el("div", { class: "row", hidden: true });
  const viewerNames = el("ul", { class: "live-controls-viewer-list" });
  const viewers = el("section", { class: "stack tight small", hidden: true, ariaLabel: "Quem assiste" },
    el("div", { class: "row tight live-controls-viewers-head" }, viewerAvatars, viewerHeading), meta, viewerNames);
  const logo = el("span", { class: "live-controls-logo", ariaHidden: "true" }, "m.");
  const openWindow = el("button", { class: "btn icon sm live-controls-open", type: "button", title: "Abrir em outra janela", ariaLabel: "Abrir em outra janela" }, svg(icon("expand", "sm")));
  const root = el("main", { class: "live-controls stack", ariaLabel: "Controle da live" },
    el("div", { class: "row between live-controls-head" }, el("div", { class: "row tight" }, logo, el("strong", {}, "madscreen")), openWindow),
    status, sourceCard, viewers, start, audio,
    el("div", { class: "live-controls-actions" }, pause, stop), endingNotice);
  const showError = (error: unknown): void => { status.hidden = false; status.textContent = errorText(error); };
  const elapsed = (since: number): string => {
    const seconds = Math.max(0, Math.floor((Date.now() - since) / 1000));
    const hours = Math.floor(seconds / 3600), minutes = Math.floor(seconds / 60) % 60, rest = seconds % 60;
    return hours > 0 ? `${hours}:${String(minutes).padStart(2, "0")}:${String(rest).padStart(2, "0")}` : `${minutes}:${String(rest).padStart(2, "0")}`;
  };
  let liveSession: number | undefined;
  let summary: TrayViewers | null = null;
  let previewVisible = false;
  let liveVisible = false;
  const syncTime = (): void => {
    const since = summary !== null && liveSession === summary.sessionId ? summary.since : undefined;
    if (previewVisible && typeof since === "number") {
      previewTime.hidden = false;
      previewTime.textContent = elapsed(since);
    } else previewTime.hidden = true;
  };
  setInterval(syncTime, 1000);
  const viewerAvatar = (name: string, avatarUrl?: string | null): HTMLElement => {
    if (!avatarUrl) return el("span", { class: "live-controls-avatar" }, initials(name));
    const image = el("img", { src: avatarUrl, alt: "", referrerPolicy: "no-referrer", loading: "lazy", draggable: false });
    image.style.cssText = "width:100%;height:100%;border-radius:50%;object-fit:cover";
    image.addEventListener("error", () => image.replaceWith(initials(name)), { once: true });
    const root = el("span", { class: "live-controls-avatar" });
    root.append(image);
    return root;
  };
  const renderViewerSection = (): void => {
    syncTime();
    const match = summary !== null && liveSession === summary.sessionId;
    viewers.hidden = !((previewVisible && liveVisible) || match);
    if (!summary || liveSession !== summary.sessionId) {
      viewerNames.replaceChildren();
      viewerNames.hidden = true;
      viewerAvatars.replaceChildren();
      viewerAvatars.hidden = true;
      viewerHeading.textContent = "";
      return;
    }
    const { connections, names } = summary;
    const people = summary.viewers?.length ? summary.viewers : names.map(name => ({ name, avatarUrl: null }));
    viewerAvatars.replaceChildren(...people.slice(0, 3).map(person => viewerAvatar(person.name, person.avatarUrl)));
    viewerAvatars.hidden = people.length === 0;
    const channel = (summary as TrayViewers & { channel?: string | null }).channel;
    viewerHeading.textContent = channel ? `${names.length} assistindo em # ${channel}`
      : connections === 0 ? "Ninguém assistindo"
        : names.length ? `${names.length} ${names.length === 1 ? "pessoa assistindo" : "pessoas assistindo"}`
          : `${connections} ${connections === 1 ? "conexão" : "conexões"}`;
    viewerNames.hidden = names.length === 0 || Boolean(channel);
    viewerNames.replaceChildren(...names.map(name => el("li", { textContent: name })));
  };
  const render = (state: ShareState): void => {
    const live = state.phase === "live";
    const active = state.phase !== "idle";
    const nextSession = live && state.publishing && state.publishing_connected ? state.session_id : undefined;
    const previewSrc = state.preview_jpeg_base64 ? `data:image/jpeg;base64,${state.preview_jpeg_base64}` : null;
    const hasPreview = Boolean(previewSrc);
    const previewChanged = previewVisible !== hasPreview;
    const liveChanged = liveVisible !== live;
    const sessionChanged = liveSession !== nextSession;
    previewVisible = hasPreview;
    liveVisible = live;
    if (sessionChanged) {
      if (liveSession !== undefined && summary?.sessionId === liveSession) summary = null;
      liveSession = nextSession;
    }
    if (sessionChanged || previewChanged || liveChanged) renderViewerSection();
    status.textContent = live && state.publishing ? "Ao vivo" : active ? "Compartilhamento ativo" : "Você não está ao vivo";
    start.hidden = active;
    sourceCard.hidden = !active;
    preview.hidden = !hasPreview;
    if (previewSrc) previewImage.src = previewSrc;
    else previewImage.removeAttribute("src");
    status.hidden = hasPreview;
    source.hidden = hasPreview;
    source.textContent = state.source ?? "";
    detail.textContent = state.width > 0
      ? (hasPreview ? `${state.height}p ${Math.round(state.fps)}` : `${state.width}×${state.height} · ${state.fps.toFixed(0)} FPS`)
      : "";
    connection.textContent = state.publishing_connected === true ? "Conexão estável"
      : state.publishing_connected === false ? "Reconectando" : "";
    if (hasPreview) {
      meta.append(connection, detail);
      meta.hidden = false;
    } else {
      meta.hidden = true;
      sourceCard.append(detail, connection);
    }
    audio.hidden = !active || !state.audio_active;
    pause.hidden = !active;
    stop.hidden = !active && state.ending?.state !== "failed";
    audioToggle.disabled = pause.disabled = !live || !state.privacy_supported || state.privacy_pending === true;
    audioToggle.checked = !state.audio_muted;
    pause.replaceChildren(svg(icon("eyeOff", "sm")), state.privacy_video === "paused" ? "Voltar imagem" : "Pausar imagem");
    const endingNow = state.ending?.state === "ending";
    const endingFailed = state.ending?.state === "failed";
    stop.disabled = (state.phase === "stopping" && !endingFailed) || endingNow || endingFailed;
    if (stop.disabled) stop.setAttribute("aria-disabled", "true");
    else stop.removeAttribute("aria-disabled");
    stop.title = endingNow ? "Encerrando…" : endingFailed ? "Use Tentar novamente" : stop.disabled ? "Aguarde o encerramento" : "";
    renderEnding(state.ending ?? null);
  };
  for (const [name, button] of [["pause", pause], ["request_end", stop]] as const) {
    button.addEventListener("click", () => { void action(name).catch(showError); });
  }
  audioToggle.addEventListener("change", () => { void action("audio").catch(showError); });
  start.addEventListener("click", () => { void openShare().catch(showError); });
  openWindow.addEventListener("click", () => { void openShare().catch(showError); });
  return { root, render, renderEnding, showError, renderViewers(next: TrayViewers | null) {
    summary = next;
    renderViewerSection();
  } };
}

if (isTauri() && location.pathname.endsWith("/tray.html")) {
  const controls = createLiveControls(action => action === "request_end" || action === "cancel_end" || action === "retry_end" ? invoke(action) : invoke("tray_live_action", { action }), () => invoke("open_share_from_tray"));
  document.body.append(controls.root);
  document.documentElement.dataset.theme = "dark";
  document.addEventListener("keydown", event => {
    if (event.key === "Escape") {
      const undo = controls.root.querySelector<HTMLButtonElement>(".share-ending-action:not([hidden]):not(.retry)");
      if (undo) { event.preventDefault(); undo.click(); }
      else void invoke("close_live_controls").catch(controls.showError);
    }
  });
  void onShareState(controls.render).then(() => getState()).then(controls.render).catch(controls.showError);
  void listen<TrayViewers | null>("tray-viewers", event => controls.renderViewers(event.payload))
    .then(() => emitTo("main", "tray-viewers-request")).catch(() => undefined);
}
