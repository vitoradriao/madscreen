import type { FriendView, MadClient } from "../shared/client";
import { el } from "../shared/dom";
import { createServers } from "../shared/servers-ui";
import { createWatchLayout } from "../shared/ui";
import { client as appClient } from "../../apps/madscreen-app/src/session";
import { createWatchView } from "../../apps/madscreen-app/src/views/watch";
import { mountDirectoryShell } from "./sidebar-fixture";

export interface WatchMedia {
  client: MadClient;
  sendTracks(owner: string, audio?: boolean): unknown;
  room(owner: string): { emit(event: string): void };
  paint(): void;
  message(owner: string, data: object): void;
  starts(owner: string): number;
  connected(): string[];
}

const since = Math.floor(Date.now() / 1000) - 5048;
const live = (displayName: string, title: string, viewers: number): FriendView => ({
  id: displayName.toLowerCase(), username: displayName.toLowerCase(), displayName, avatar: null, online: true,
  live: { title, viewers, since },
});
const lives = [live("Bruno", "Neon Run — capítulo 4", 3), live("Carol", "Vale Antigo", 1), live("Davi", "Areia Vermelha", 0)];
const geral = { serverId: "watch-server", serverName: "Os de Sempre", channelId: "geral", channelName: "geral" };

/** Diretório e player montados como no app (`main.ts`) ou no viewer web (`web/main.ts`). */
export function mountWatch(app: boolean, media: WatchMedia) {
  const saved = { session: appClient.session, request: appClient.request, iceServers: appClient.iceServers };
  Object.assign(appClient, { session: media.client.session, request: media.client.request.bind(media.client), iceServers: media.client.iceServers.bind(media.client) });
  const play = HTMLMediaElement.prototype.play;
  let active = "";
  const select = (id: string): void => {
    if (id === active) return;
    if (active === "watch") view?.hide?.();
    active = id;
    directory.setPage(id);
    if (view) view.root.hidden = id !== "watch";
    if (id === "watch") view?.show?.();
  };
  const returnTo = (destination: typeof geral | null, friendId: string | undefined): void => {
    if (destination) directory.select(destination);
    directory.focusWatchReturn(friendId);
  };
  const view = app ? createWatchView(() => select("watch"), () => select("servers"), (destination, friendId) => {
    select("servers");
    returnTo(destination, friendId);
  }, () => directory.show()) : null;
  const layout = view?.panel ?? createWatchLayout(media.client, {
    onAdd() {},
    onBack(destination, friendId) {
      layout.setExpanded(false);
      layout.stop();
      directory.show();
      document.querySelector("main")!.replaceChildren(directory.root);
      returnTo(destination, friendId);
    },
  });
  const watching = el("div", { class: "stack web-watching" }, layout.root);
  const directory = createServers(media.client, {
    watchLabel: username => layout.actionLabel(username),
    watchCount: () => layout.count,
    watchingName: () => layout.watchingName,
    onShare() {},
    onWatch(friend, alongside) {
      if (view) {
        if (!alongside) select("watch");
        view.watch(friend);
        if (alongside && layout.count === 2) select("watch");
      } else {
        layout.watch(friend);
        document.querySelector("main")!.replaceChildren(watching);
        layout.setExpanded(true);
        layout.root.focus({ preventScroll: true });
      }
      directory.show();
    },
  });
  mountDirectoryShell(directory.root, app);
  if (view) {
    view.root.hidden = true;
    directory.pageHost.append(view.root);
    document.querySelector(".shell")!.append(view.compact);
  }
  directory.setConnected(true);
  const update = (names: string[], presence?: "unique" | "ambiguous"): void => {
    const members = presence ? [{ id: "edu", username: "edu", displayName: "Edu", avatar: null, role: "member" as const, online: true, watching: "Bruno" }] : [];
    const duplicate = presence === "ambiguous" ? [{ ...lives[0]!, id: "bruno-2", username: "bruno-2" }] : [];
    const snapshot = {
      me: media.client.session!.user, friends: [], incoming: [], outgoing: [],
      servers: [{
        id: geral.serverId, name: geral.serverName, role: "member" as const, ownerId: "bruno", members,
        channels: [{ id: "geral", name: "geral", live: lives.filter(item => names.includes(item.username)) }, { id: "jogos", name: "jogos", live: duplicate }],
      }],
    };
    directory.update(snapshot);
    layout.updateDirectory(snapshot);
  };
  update(["bruno", "carol", "davi"]);
  directory.select(geral);
  select("servers");

  return {
    update,
    presence: (ambiguous: boolean) => update(["bruno", "carol", "davi"], ambiguous ? "ambiguous" : "unique"),
    page: () => active,
    beforeMinimize: () => layout.openMiniPlayer(),
    /** Volta ao diretório sem fechar as lives (no viewer web, como "Assistir outra"). */
    showDirectory(channelId = "geral") {
      if (view) {
        select("servers");
        if (channelId !== "geral") directory.select({ ...geral, channelId, channelName: channelId });
        return;
      }
      directory.show();
      document.querySelector("main")!.replaceChildren(directory.root);
    },
    tracks: (owner: string, audio = true) => media.sendTracks(owner, audio),
    /** Conexões LiveKit ainda abertas por transmissão (a terceira live não pode somar uma). */
    connected: () => media.connected(),
    room: media.room,
    paint: media.paint,
    message: media.message,
    starts: media.starts,
    /** O mini-player real do app abre num iframe no lugar da janela do Tauri; devolve a limpeza. */
    stubMiniPlayer() {
      const globals = window as Window & { __TAURI_INTERNALS__?: object; __TAURI_EVENT_PLUGIN_INTERNALS__?: object };
      const saved = { open: window.open, internals: globals.__TAURI_INTERNALS__, events: globals.__TAURI_EVENT_PLUGIN_INTERNALS__ };
      const frame = document.createElement("iframe");
      frame.className = "qa-mini";
      // À vista nas capturas, como a janela flutuante do mini-player.
      frame.style.cssText = "position:fixed;right:16px;top:64px;width:640px;height:360px;z-index:100;border:1px solid #888";
      document.body.append(frame);
      globals.__TAURI_INTERNALS__ = { invoke: async () => 0, transformCallback: () => 0, metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } } };
      globals.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
      window.open = (() => ({ get document() { return frame.contentDocument; }, closed: false })) as unknown as typeof window.open;
      return () => {
        window.open = saved.open;
        globals.__TAURI_INTERNALS__ = saved.internals;
        globals.__TAURI_EVENT_PLUGIN_INTERNALS__ = saved.events;
        frame.remove();
      };
    },
    /** O próximo play() falha como na política de autoplay; a nova tentativa mudo funciona. */
    blockAutoplay() {
      HTMLMediaElement.prototype.play = function (this: HTMLMediaElement) {
        // Outros players montados pelos testes anteriores continuam com o play real.
        if (!this.closest(".watch-immersive-stage")) return play.call(this);
        HTMLMediaElement.prototype.play = play;
        return Promise.reject(new DOMException("autoplay", "NotAllowedError"));
      };
    },
    dispose() {
      HTMLMediaElement.prototype.play = play;
      if (document.fullscreenElement) void document.exitFullscreen();
      view?.dispose?.();
      if (!view) layout.dispose();
      directory.dispose();
      Object.assign(appClient, saved);
    },
  };
}
