import { getCurrentWindow } from "@tauri-apps/api/window";
import { invoke } from "@tauri-apps/api/core";
import { banner, el } from "../dom";

let wasMaximized = false;
let windowTransition = Promise.resolve(true);
let elementOwnsWindow = false;
let elementEntering = false;
let recovery: HTMLElement | undefined;
interface NativeFullscreen {
  stage: HTMLElement;
  entry: Promise<boolean>;
  entered: boolean;
  exit?: Promise<void>;
}
let native: NativeFullscreen | undefined;

/**
 * Janela do Tauri junto com o elemento: o WebView2 sozinho deixa a moldura do app visível.
 * Janela sem moldura e maximizada mantém a área útil (sem a barra de tarefas) mesmo em tela cheia,
 * deixando faixas pretas; por isso desmaximiza antes e maximiza de volta ao sair.
 */
async function applyWindowFullscreen(on: boolean): Promise<boolean> {
  try {
    const win = getCurrentWindow();
    if (on) {
      wasMaximized = wasMaximized || (await win.isMaximized());
      if (wasMaximized) await win.unmaximize();
    }
    await win.setFullscreen(on);
    if (!on && wasMaximized) {
      await win.maximize().catch(() => undefined);
      wasMaximized = false;
    }
    return true;
  } catch {
    /* fora do Tauri (vite dev) ou sem permissão: o fullscreen do elemento basta */
    return false;
  }
}

function setWindowFullscreen(on: boolean): Promise<boolean> {
  // A saída pelo elemento também devolve a maximização antes de outra entrada.
  windowTransition = windowTransition.then(() => applyWindowFullscreen(on));
  return windowTransition;
}

function releaseElementWindow(): void {
  if (!elementOwnsWindow) return;
  elementOwnsWindow = false;
  void setWindowFullscreen(false);
}

let listening = false;

function markNativeFullscreen(stage: HTMLElement, active: boolean): void {
  stage.toggleAttribute("data-window-fs", active);
  stage.dispatchEvent(new Event("fullscreenchange"));
}

function showExitRecovery(stage: HTMLElement, message: string): void {
  if (recovery) return;
  const retry = el("button", { class: "btn sm", type: "button", textContent: "Tentar sair da tela cheia" });
  retry.addEventListener("click", async () => {
    retry.disabled = true;
    try { await exitNativeFullscreen(stage); }
    catch { retry.disabled = false; retry.focus(); }
  });
  recovery = el("aside", { class: "fullscreen-recovery", ariaLabel: "Tela cheia" }, banner("error", message), retry);
  document.body.append(recovery);
  if (!stage.isConnected && document.activeElement === document.body) retry.focus();
}

/** Aguarda uma entrada pendente antes de sair. A marca fica até a janela sair de fato. */
export async function exitNativeFullscreen(stage: HTMLElement): Promise<void> {
  const current = native;
  if (current?.stage !== stage) return;
  current.exit ??= current.entry.then(async () => {
    if (!(await setWindowFullscreen(false)) && current.entered) {
      const message = "Não foi possível sair da tela cheia.";
      showExitRecovery(stage, message);
      throw Error(message);
    }
    native = undefined;
    markNativeFullscreen(stage, false);
    recovery?.remove();
    recovery = undefined;
  }).finally(() => { delete current.exit; });
  await current.exit;
}

/** Alterna a tela cheia do palco de vídeo; Esc sai e devolve a janela ao normal. */
export async function toggleFullscreen(stage: HTMLElement): Promise<void> {
  if (stage.ownerDocument !== document) {
    const doc = stage.ownerDocument;
    const on = !doc.fullscreenElement;
    await invoke("control_miniplayer", { action: "fullscreen", value: on, token: stage.ownerDocument.defaultView?.location.hash.slice(1) ?? "" });
    if (on) await stage.requestFullscreen().catch(() => undefined);
    else await doc.exitFullscreen().catch(() => undefined);
    return;
  }
  if (!listening) {
    listening = true;
    document.addEventListener("fullscreenchange", () => {
      if (!document.fullscreenElement && !elementEntering) releaseElementWindow();
    });
  }
  if (native) {
    if (native.entered) await exitNativeFullscreen(native.stage).catch(() => undefined);
    return;
  }
  if (elementEntering) return;
  if (document.fullscreenElement) {
    await document.exitFullscreen();
    if (!document.fullscreenElement) releaseElementWindow();
    return;
  }
  // O evento de saída do elemento pode chegar depois do próximo atalho.
  releaseElementWindow();
  // A live imersiva já ocupa a janela. Evita o fullscreen do elemento, que engole o mouse no WebView2.
  if (stage.classList.contains("watch-immersive-stage")) {
    const current: NativeFullscreen = { stage, entry: setWindowFullscreen(true), entered: false };
    native = current;
    markNativeFullscreen(stage, true);
    current.entered = await current.entry;
    if (current.entered || current.exit) return;
    await exitNativeFullscreen(stage);
    if (!stage.isConnected || !stage.classList.contains("watch-immersive-stage")) return;
  } else {
    elementEntering = true;
    elementOwnsWindow = true;
    try {
      await setWindowFullscreen(true);
      await stage.requestFullscreen();
    } catch { /* Sem fullscreen do elemento, a janela volta ao estado anterior. */ }
    finally {
      elementEntering = false;
      if (!document.fullscreenElement) releaseElementWindow();
    }
    return;
  }
  await stage.requestFullscreen().catch(() => undefined);
}
