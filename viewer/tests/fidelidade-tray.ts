// Entrada real da janela de controle, com IPC local simulado para a captura.
const callbacks = new Map<number, (event: unknown) => void>();
const preview = "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDABALDA4MChAODQ4SERATGCgaGBYWGDEjJR0oOjM9PDkzODdASFxOQERXRTc4UG1RV19iZ2hnPk1xeXBkeFxlZ2P/2wBDARESEhgVGC8aGi9jQjhCY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2P/wAARCAAJABADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDm6KKK7jQ//9k=";
let nextCallback = 0;
const events = new Map<string, number>();
(window as any).fidelityTrayEmit = (event: string, payload: unknown) => callbacks.get(events.get(event) ?? -1)?.({ event, id: 1, payload });
(globalThis as any).isTauri = true;
(window as any).__TAURI_INTERNALS__ = {
  metadata: { currentWindow: { label: "live-controls" }, currentWebview: { label: "live-controls", windowLabel: "live-controls" } },
  transformCallback(callback: (event: unknown) => void) {
    const id = ++nextCallback;
    callbacks.set(id, callback);
    return id;
  },
  unregisterCallback(id: number) { callbacks.delete(id); },
  async invoke(command: string, args?: { event?: string; handler?: number }) {
    if (command === "get_state") return {
      phase: "live", publishing: true, publishing_connected: true, session_id: 1,
      source: "Deriva GT", width: 1920, height: 1080, fps: 60,
      preview_jpeg_base64: preview,
      audio_active: 1, privacy_supported: true, privacy_video: "active", audio_muted: false,
    };
    if (command === "plugin:event|listen") {
      if (args?.event && args.handler) events.set(args.event, args.handler);
      if (args?.event === "tray-viewers") queueMicrotask(() => callbacks.get(args.handler!)?.({
        event: "tray-viewers", id: 1, payload: {
          sessionId: 1, connections: 3, names: ["Edu", "Hugo", "Fabi"], channel: "geral",
          // O chip e as fotos vêm só deste payload, como no repasse real de share.ts.
          since: Date.now() - 761_000,
          viewers: [
            { name: "Edu", avatarUrl: "/fixtures/edu.jpg" },
            { name: "Hugo", avatarUrl: null },
            { name: "Fabi", avatarUrl: "/fixtures/fabi.jpg" },
          ],
        },
      }));
      return 1;
    }
    return null;
  },
};
await import("../../apps/madscreen-app/src/live-controls");

// A captura Linux simula a moldura nativa: o WebView sozinho não mostra a barra do sistema.
const linuxFrame = (() => {
  try { return window.parent !== window && window.parent.location.search.includes("linux"); } catch { return false; }
})();
if (linuxFrame) {
  const style = document.createElement("style");
  style.textContent = `body { background: #08090b; }
    .fixture-live-titlebar { display: flex; align-items: center; gap: 8px; height: 26px; padding: 0 8px; background: var(--bg-sidebar); border-bottom: 1px solid var(--border); color: var(--text-2); font: 12px/1 var(--font-sans); }
    .fixture-live-titlebar > span:first-child { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .fixture-live-titlebar button { display: grid; place-items: center; width: 24px; height: 24px; padding: 0; border: 0; background: transparent; color: var(--text-2); font: inherit; cursor: default; }`;
  document.head.append(style);
  const bar = document.createElement("div");
  bar.className = "fixture-live-titlebar";
  const title = document.createElement("span");
  title.textContent = "Controle da live, madscreen";
  bar.append(title);
  for (const label of ["–", "×"]) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    bar.append(button);
  }
  document.body.prepend(bar);
}
