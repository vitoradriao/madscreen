import { MadClient, type FriendView, type Snapshot, type UserView } from "../shared/client";
import { el } from "../shared/dom";
import { createServers } from "../shared/servers-ui";
import { createUpdateController } from "../../apps/madscreen-app/src/updates";
import { createSettingsView } from "../../apps/madscreen-app/src/views/settings";
import { mountDirectoryShell } from "./sidebar-fixture";

const ana = { id: "ana", username: "ana", displayName: "Ana", avatar: null };
const person = (displayName: string): UserView => ({ id: displayName.toLowerCase(), username: displayName.toLowerCase(), displayName, avatar: null });
const live = (name: string, title: string, viewers: number): FriendView => ({
  ...person(name), online: true, live: { title, viewers, since: Math.floor(Date.now() / 1000) - 5048 },
});
const currentLives = [
  live("Bruno", "Neon Run — capítulo 4, a perseguição no porto", 2),
  live("Carol", "Vale Antigo", 1),
  live("Davi", "Areia Vermelha", 0),
];
const otherLives = [live("Gui", "Floresta Antiga", 2), live("Iara", "Órbita Zero", 1)];
const destination = { serverId: "channel-server", serverName: "Os de Sempre", channelId: "geral", channelName: "geral" };

export function mountChannel(app = true) {
  const client = new MadClient(location.origin, { user: ana, token: "channel-fixture", exp: 9999999999 });
  const inviteCalls: string[][] = [];
  const shareCalls: string[] = [];
  const watchCalls: { name: string; alongside: boolean }[] = [];
  const copied: string[] = [];
  const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
    writeText: async (link: string) => { copied.push(link); },
  } });
  client.createInvite = async (serverId, channelId) => {
    inviteCalls.push([serverId, channelId ?? ""]);
    return { code: "ABCD-EFGH", link: "https://example.invalid/i/ABCD-EFGH",
      expiresAt: Math.floor(Date.now() / 1000) + 7 * 86400, maxUses: 5 };
  };
  let watchedCount = 0;
  const updates = app ? createUpdateController() : null;
  const settings = updates ? createSettingsView(async () => {}, updates) : null;
  const directory = createServers(client, {
    onWatch(stream, alongside = false) { watchCalls.push({ name: stream.displayName, alongside }); },
    watchCount: () => watchedCount,
    ...(app ? {
      onShare: target => shareCalls.push(target.channelId),
      onSettings: () => { directory.setPage("settings"); settings?.show?.(); },
      onOpenDirectory: () => { settings?.hide?.(); directory.setPage("servers"); directory.show(); },
    } : {}),
  });
  if (settings) directory.pageHost.append(settings.root,
    el("div", { hidden: true }, el("div", { class: "stage qa-media" }), el("div", { class: "tile qa-media" })));
  mountDirectoryShell(directory.root, app);
  directory.setConnected(true);

  function update(count: number, firstUse = false, fromInvite = false): void {
    const snapshot: Snapshot = {
      me: ana, friends: [], incoming: [], outgoing: [],
      servers: [{
        id: destination.serverId, name: destination.serverName, role: "owner", ownerId: ana.id,
        channels: ["geral", "jogos", "cinema", "conversa"].map(name => ({
          id: name, name, live: name === "geral" ? currentLives.slice(0, count) : [],
        })),
        members: [
          { ...ana, role: "owner", online: true },
          ...(firstUse ? [] : [
            ...[...currentLives, otherLives[0]!, person("Edu"), person("Hugo"), person("Fabi")].map(item =>
              ({ ...item, role: "member" as const, online: true })),
            { ...person("Offline"), role: "member" as const, online: false },
          ]),
        ],
      }, ...(!firstUse ? otherLives.map((stream, index) => ({
        id: "other-" + index, name: index === 0 ? "Ranqueada" : "Faculdade", role: "member" as const, ownerId: "other",
        channels: [{ id: "geral", name: "geral", live: [stream] }], members: [],
      })) : [])],
      ...(fromInvite ? { destination } : {}),
    };
    directory.update(snapshot);
  }

  return {
    update, watchCalls, inviteCalls, shareCalls, copied,
    setWatchCount(count: number) { watchedCount = count; directory.show(); },
    setConnected: directory.setConnected,
    showError: directory.showError,
    setRetryResponse(error?: string) {
      client.servers = async () => {
        if (error) throw Error(error);
        return { me: ana, friends: [], incoming: [], outgoing: [], servers: [] };
      };
    },
    dispose() {
      directory.dispose();
      settings?.dispose?.();
      updates?.dispose();
      if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard);
      else Reflect.deleteProperty(navigator, "clipboard");
    },
  };
}
