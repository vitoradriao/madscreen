import type { FriendView, MadClient } from "../shared/client";
import { el } from "../shared/dom";
import { createServers } from "../shared/servers-ui";
import { createWatchLayout } from "../shared/ui";
import { client as appClient } from "../../apps/madscreen-app/src/session";
import { createWatchView } from "../../apps/madscreen-app/src/views/watch";
import { mountDirectoryShell } from "./sidebar-fixture";

export interface WatchMedia {
  client: MadClient;
  sendTracks(owner: string): unknown;
  room(owner: string): { emit(event: string): void };
  paint(): void;
  message(owner: string, data: object): void;
  starts(owner: string): number;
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
  }) : null;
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
    onWatch(friend, alongside) {
      if (view) {
        if (!alongside) select("watch");
        view.watch(friend, alongside);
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
  const update = (names: string[]): void => {
    const snapshot = {
      me: media.client.session!.user, friends: [], incoming: [], outgoing: [],
      servers: [{
        id: geral.serverId, name: geral.serverName, role: "member" as const, ownerId: "bruno", members: [],
        channels: [{ id: "geral", name: "geral", live: lives.filter(item => names.includes(item.username)) }, { id: "jogos", name: "jogos", live: [] }],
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
    page: () => active,
    tracks: (owner: string) => media.sendTracks(owner),
    room: media.room,
    paint: media.paint,
    message: media.message,
    starts: media.starts,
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
