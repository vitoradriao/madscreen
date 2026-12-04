import { installTitlebar } from "../../apps/madscreen-app/src/titlebar";
import { MadClient, type FriendView, type ServerChannel, type ServerView } from "../shared/client";
import { el } from "../shared/dom";
import { createServers } from "../shared/servers-ui";

const names = ["geral", "jogos", "ranqueada-noite", "cinema", "conversa", "música", "estudos",
  "minecraft", "valorant", "tabuleiro", "memes", "off-topic", "anúncios", "um nome de canal longo que deve ficar com reticências na barra lateral"];
const owner = { id: "qa-owner", username: "ana", displayName: "Ana", avatar: null, online: true, role: "owner" } as const;
const liveUsers = ["Bruno", "Carol", "Davi", "Edu"].map((name): FriendView => ({
  id: name, username: name.toLowerCase(), displayName: name, avatar: null, online: true,
  live: { since: Math.floor(Date.now() / 1000) - 60, title: "Tela compartilhada", viewers: 1 },
}));

export function mountSidebar(count: number, initialLives: number, app: boolean, extraServers = 0) {
  const client = new MadClient(location.origin, { token: "sidebar-fixture", exp: 9999999999, user: owner });
  const watched: string[] = [];
  const directory = createServers(client, {
    onWatch: stream => watched.push(stream.id),
    ...(app ? { onShare() {}, onSettings() {} } : {}),
  });
  mountDirectoryShell(directory.root, app);

  function update(channelCount = count, liveCount = initialLives) {
    const labels = count < 9 ? names.filter(name => name !== "ranqueada-noite") : names;
    const channels: ServerChannel[] = labels.slice(0, channelCount).map((name, index) => ({
      id: String(index), name, live: index === 0 ? liveUsers.slice(0, liveCount) : [],
    }));
    const members = [owner, ...liveUsers.map(stream => ({ ...stream, role: "member" as const }))];
    const server: ServerView = {
      id: "qa-server", name: count < 9 ? "Os de Sempre" : "Clube da Madrugada",
      ownerId: owner.id, role: "owner", channels, members,
    };
    const otherServers = [
      { ...server, id: "qa-ranked", name: "Ranqueada", channels: [{ id: "0", name: "geral", live: liveUsers.slice(0, 1) }] },
      { ...server, id: "qa-college", name: "Faculdade", channels: [{ id: "0", name: "geral", live: liveUsers.slice(0, 1) }] },
    ];
    for (let index = 1; index <= extraServers; index++) {
      otherServers.push({ ...otherServers[0]!, id: "qa-extra-" + index, name: "Servidor " + index });
    }
    directory.update({ me: owner, friends: [], incoming: [], outgoing: [], servers: [server, ...otherServers] });
  }
  update();
  directory.select({ serverId: "qa-server", serverName: "", channelId: count >= 9 ? "2" : "0", channelName: "" });
  directory.setConnected(true);
  return { update, watched, dispose: directory.dispose, showError: directory.showError };
}

export function mountDirectoryShell(root: HTMLElement, app: boolean): void {
  const titlebar = el("div", { id: "titlebar", role: "presentation" });
  const content = app
    ? el("div", { id: "app" }, el("div", { class: "shell directory-mode unified-shell" },
        el("main", { class: "content directory-mode" }, root)))
    : el("div", { id: "app" }, el("header", { class: "topbar" }, "madscreen"),
        el("main", { class: "web-directory stack" }, el("div", { class: "stack tight" }), root));
  document.body.replaceChildren(titlebar, content);
  delete document.documentElement.dataset.titlebar;
  if (app) {
    const globals = window as Window & { isTauri?: boolean; __TAURI_INTERNALS__?: object };
    globals.isTauri = true;
    globals.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: "main" } },
      invoke: async () => false,
      transformCallback: () => 1,
    };
    installTitlebar();
    delete globals.isTauri;
    delete globals.__TAURI_INTERNALS__;
  } else {
    installTitlebar();
  }

}
