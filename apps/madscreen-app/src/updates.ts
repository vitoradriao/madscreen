import type { Update } from "@tauri-apps/plugin-updater";
import { invoke } from "@tauri-apps/api/core";
import { errorText } from "./api";

/** Intervalo entre consultas automáticas ao manifesto de releases. */
export const UPDATE_CHECK_INTERVAL_MS = 60 * 60 * 1000;
/** Espera após abrir o app antes da primeira consulta, para não competir com o login e o hub. */
export const UPDATE_FIRST_CHECK_DELAY_MS = 10_000;

export type UpdateResource = Pick<Update, "version" | "currentVersion" | "date" | "close" | "download" | "install">;

export interface UpdateBackend {
  check(): Promise<UpdateResource | null>;
  prepareInstall(): Promise<void>;
  packageType?(): Promise<"deb" | "rpm" | "manual" | null>;
}

export type UpdateStatus =
  | { kind: "idle" }
  | { kind: "checking"; manual: boolean }
  | { kind: "current"; manual: boolean }
  | { kind: "system-package"; packageType: "deb" | "rpm" | "manual" }
  | { kind: "scheduled"; version: string }
  | { kind: "available"; version: string; currentVersion: string; date: string | null }
  | { kind: "downloading"; version: string; percent: number | null; megabytes: number; totalMegabytes: number | null; background: boolean }
  | { kind: "installing"; version: string }
  | { kind: "error"; stage: "check" | "install"; message: string; version?: string; manual: boolean };

export interface UpdatePrefs { autoCheck: boolean; autoDownload: boolean }
export interface UpdatePrefStore { get(): UpdatePrefs; set(next: UpdatePrefs): void }
const PREFS_KEY = "ms.updates";
export const storagePrefs: UpdatePrefStore = {
  get() { try { const v = JSON.parse(localStorage.getItem(PREFS_KEY) ?? "null"); if (v && typeof v.autoCheck === "boolean" && typeof v.autoDownload === "boolean") return v; } catch { /* padrão */ } return { autoCheck: true, autoDownload: false }; },
  set(next) { localStorage.setItem(PREFS_KEY, JSON.stringify(next)); },
};

export interface UpdateController {
  readonly status: UpdateStatus;
  readonly live: boolean;
  readonly prefs: UpdatePrefs;
  setPrefs(next: UpdatePrefs): void;
  setLive(active: boolean): void;
  scheduleInstall(): void;
  cancelInstall(): void;
  /** Consulta o manifesto. Não baixa nem instala; não afeta a transmissão. */
  check(manual?: boolean): Promise<void>;
  /** Baixa (validado pelo plugin), prepara o encerramento do sidecar e instala reiniciando o app. */
  install(): Promise<void>;
  subscribe(listener: (status: UpdateStatus) => void): () => void;
  /** Agenda a primeira consulta e as seguintes a cada hora. */
  start(): void;
  dispose(): void;
}

function isStaleResource(error: unknown): boolean {
  return /resource id \d+ is invalid/i.test(errorText(error));
}

const tauriBackend: UpdateBackend = {
  packageType: () => invoke<"deb" | "rpm" | "manual" | null>("update_package"),
  check: async () => (await import("@tauri-apps/plugin-updater")).check({ timeout: 30_000 }),
  prepareInstall: () => invoke<void>("prepare_update_install"),
};

interface Timers {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}
const browserTimers: Timers = {
  setTimeout: (fn, ms) => window.setTimeout(fn, ms),
  clearTimeout: handle => window.clearTimeout(handle as number),
};

export function createUpdateController(backend: UpdateBackend = tauriBackend, timers: Timers = browserTimers, prefs: UpdatePrefStore = storagePrefs): UpdateController {
  let status: UpdateStatus = { kind: "idle" };
  let resource: UpdateResource | null = null;
  let downloaded: UpdateResource | null = null;
  let checking: Promise<void> | null = null;
  let prefetching: Promise<void> | null = null;
  let timer: unknown = null;
  let disposed = false;
  let live = false;
  const listeners = new Set<(status: UpdateStatus) => void>();

  const set = (next: UpdateStatus): void => {
    if (disposed) return;
    status = next;
    for (const listener of listeners) listener(next);
  };
  const busy = (): boolean => status.kind === "downloading" || status.kind === "installing";
  const release = (): void => {
    const old = resource;
    resource = null;
    downloaded = null;
    if (old) void old.close().catch(() => undefined);
  };
  const schedule = (ms: number): void => {
    if (disposed) return;
    if (timer !== null) timers.clearTimeout(timer);
    timer = timers.setTimeout(() => {
      timer = null;
      const run = prefs.get().autoCheck ? check(false) : Promise.resolve();
      void run.finally(() => schedule(UPDATE_CHECK_INTERVAL_MS));
    }, ms);
  };

  async function check(manual = false): Promise<void> {
    if (disposed || busy() || status.kind === "scheduled") return;
    if (checking) return checking;
    // Uma consulta automática não apaga um aviso já visível enquanto roda.
    if (manual || status.kind !== "available") set({ kind: "checking", manual });
    checking = (async () => {
      try {
        const packageType = await backend.packageType?.();
        if (disposed) return;
        if (packageType) {
          set({ kind: "system-package", packageType });
          return;
        }
        const found = await backend.check();
        if (disposed) { await found?.close(); return; }
        // Download/instalação em curso usa o recurso atual: não o troque nem o feche agora.
        if (busy()) { void found?.close().catch(() => undefined); return; }
        if (!found) {
          release();
          set({ kind: "current", manual });
          return;
        }
        if (resource && resource.version === found.version) {
          // Mesma versão já conhecida: mantém o recurso (e um download feito) e descarta o novo.
          void found.close().catch(() => undefined);
        } else {
          release();
          resource = found;
        }
        set({ kind: "available", version: found.version, currentVersion: found.currentVersion, date: found.date ?? null });
        if (prefs.get().autoDownload) void prefetch();
      } catch (error) {
        // Falha automática com aviso já visível: mantém o aviso; a próxima consulta tenta de novo.
        if (!manual && resource) set({ kind: "available", version: resource.version, currentVersion: resource.currentVersion, date: resource.date ?? null });
        else set({ kind: "error", stage: "check", message: errorText(error), manual });
      } finally {
        checking = null;
      }
    })();
    return checking;
  }

  function prefetch(): Promise<void> {
    const update = resource;
    if (prefetching) return prefetching;
    if (disposed || !update || downloaded === update || busy()) return Promise.resolve();
    prefetching = (async () => {
      let received = 0, total = 0;
      const available = (): void => { if (!disposed && resource === update && status.kind !== "scheduled") set({ kind: "available", version: update.version, currentVersion: update.currentVersion, date: update.date ?? null }); };
      set({ kind: "downloading", version: update.version, percent: null, megabytes: 0, totalMegabytes: null, background: true });
      try {
        await update.download(event => {
          if (event.event === "Started") total = event.data.contentLength ?? 0;
          if (event.event === "Progress") received += event.data.chunkLength;
          if (status.kind !== "downloading") return;
          const percent = total > 0 ? Math.min(100, Math.floor(received * 100 / total)) : null;
          set({ kind: "downloading", version: update.version, percent, megabytes: received / 1_048_576, totalMegabytes: total > 0 ? total / 1_048_576 : null, background: true });
        }, { timeout: 120_000 });
        if (!disposed && resource === update) downloaded = update;
      } catch { /* O clique em instalar baixa de novo. */ }
      finally { prefetching = null; available(); }
    })();
    return prefetching;
  }

  async function install(retryStale = true, waitForIdle = false): Promise<void> {
    if (prefetching) await prefetching;
    const update = resource;
    if (disposed || !update || busy()) return;
    let received = 0;
    let total = 0;
    set({ kind: "downloading", version: update.version, percent: null, megabytes: 0, totalMegabytes: null, background: false });
    try {
      if (downloaded !== update) {
        await update.download(event => {
          if (event.event === "Started") total = event.data.contentLength ?? 0;
          if (event.event === "Progress") received += event.data.chunkLength;
          const percent = total > 0 ? Math.min(100, Math.floor(received * 100 / total)) : null;
          if (status.kind === "downloading" && status.percent === percent && percent !== null) return;
          set({ kind: "downloading", version: update.version, percent, megabytes: received / 1_048_576, totalMegabytes: total > 0 ? total / 1_048_576 : null, background: false });
        }, { timeout: 120_000 });
        if (disposed) return;
        downloaded = update;
      }
      if (waitForIdle && live) {
        set({ kind: "scheduled", version: update.version });
        return;
      }
      // Download já validado pelo plugin (assinatura e versão). Falha de preparação impede a instalação.
      await backend.prepareInstall();
      if (disposed) return;
      set({ kind: "installing", version: update.version });
      await update.install({ restartAfterInstall: true });
    } catch (error) {
      // O recurso do plugin pode ter sido descartado no lado nativo: consulta de novo e tenta uma vez.
      if (retryStale && isStaleResource(error) && await renew()) return install(false, waitForIdle);
      set({ kind: "error", stage: "install", message: errorText(error), version: update.version, manual: true });
    }
  }

  /** Reobtém o recurso da atualização; devolve false se não houver atualização utilizável. */
  async function renew(): Promise<boolean> {
    release();
    try {
      const fresh = await backend.check();
      if (disposed || !fresh) { void fresh?.close().catch(() => undefined); return false; }
      resource = fresh;
      set({ kind: "available", version: fresh.version, currentVersion: fresh.currentVersion, date: fresh.date ?? null });
      return true;
    } catch {
      return false;
    }
  }

  return {
    get status() { return status; },
    get live() { return live; },
    get prefs() { return prefs.get(); },
    setPrefs(next) { prefs.set(next); if (next.autoDownload && status.kind === "available") void prefetch(); },
    setLive(active) {
      if (active === live) return;
      live = active;
      if (!live && status.kind === "scheduled") void install(true, true);
      else set(status);
    },
    scheduleInstall() {
      if (!resource || (busy() && !(status.kind === "downloading" && status.background)) || checking) return;
      if (live) set({ kind: "scheduled", version: resource.version });
      else void install(true, true);
    },
    cancelInstall() {
      if (resource && status.kind === "scheduled") set({ kind: "available", version: resource.version, currentVersion: resource.currentVersion, date: resource.date ?? null });
    },
    check,
    install,
    subscribe(listener) {
      listeners.add(listener);
      listener(status);
      return () => listeners.delete(listener);
    },
    start() {
      if (timer === null && !disposed) schedule(UPDATE_FIRST_CHECK_DELAY_MS);
    },
    dispose() {
      disposed = true;
      if (timer !== null) timers.clearTimeout(timer);
      timer = null;
      listeners.clear();
      release();
    },
  };
}
