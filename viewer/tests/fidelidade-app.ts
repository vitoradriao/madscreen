// Dados locais do desenho (ids escolhidos para cair nos tons tint do desenho); a composição e os controles são os do ponto de entrada real do app.
import { client } from "../../apps/madscreen-app/src/session";
import type { FriendView, InviteView, Snapshot, UserView } from "../shared/client";
import { Room, RoomEvent, publication, track } from "./fake-sdk.mjs";

const portrait = (name: string) => `/fixtures/${name}.jpg`;
const user = (id: string, displayName: string): UserView => ({ id, username: id, displayName, avatar: portrait(id) });
const ana = { ...user("ana", "Ana"), username: "ana_luz" }, bruno = user("bruno", "Bruno"), carol = user("carol", "Carol"), davi = user("davi", "Davi");
const edu = user("edu", "Edu"), fabi = user("fabi", "Fabi"), gui = user("gui", "Gui"), lara = { ...user("lara", "Iara"), avatar: null };
const hugo = { ...user("hugo-4", "Hugo"), avatar: null }, bia = user("bia", "Bia");
const now = Math.floor(Date.now() / 1000);
const scenario = new URLSearchParams(location.search);
const ownLive = scenario.has("live");
const live = (who: UserView, title: string, viewers: number, minutes: number, preview?: string): FriendView => ({
  ...who, online: true, live: { since: now - Math.round(minutes * 60), viewers, title, destination: { kind: "channel", channelId: "geral" }, ...(preview ? { preview } : {}), audioSource: "game" },
});
const brunoLive = { ...live(bruno, "Neon Run — capítulo 4, a perseguição no porto", 2, 84 + 8 / 60, portrait("neon")) };
brunoLive.live!.quality = "1080p60";
const carolLive = live(carol, "Vale Antigo", 1, 47, portrait("vale"));
const daviLive = live(davi, "Areia Vermelha", 0, 3, portrait("areia"));
const snapshot: Snapshot = {
  me: ana, friends: [], incoming: [], outgoing: [],
  destination: { serverId: "sempre", serverName: "Os de Sempre", channelId: "geral", channelName: "geral" },
  servers: [
    { id: "sempre", name: "Os de Sempre", ownerId: ana.id, role: "owner",
      members: [ana, bruno, carol, davi, edu, hugo, fabi, gui, bia].map((person, index) => ({
        ...person, role: index === 0 ? "owner" : "member", online: person.id !== "bia",
        watching: person.id === "edu" || person.id === "hugo-4" ? "Bruno" : person.id === "fabi" ? "Carol" : null,
      })),
      channels: [{ id: "geral", name: "geral", live: [brunoLive, carolLive, daviLive] },
        ...["jogos", "cinema", "conversa"].map(name => ({ id: name, name, live: [] }))] },
    { id: "rachao-4", name: "Ranqueada", ownerId: gui.id, role: "member", members: [],
      channels: [{ id: "rq-geral", name: "geral", live: [live(gui, "Floresta Antiga", 0, 10, portrait("floresta"))] }] },
    { id: "faculdade-2", name: "Faculdade", ownerId: lara.id, role: "member", members: [],
      channels: [{ id: "fa-geral", name: "geral", live: [live(lara, "Órbita Zero", 0, 10, portrait("orbita"))] }] },
  ],
};
if (ownLive) {
  const mine = live(ana, "Deriva GT", 3, 12 + 41 / 60, portrait("deriva"));
  snapshot.servers[0]!.channels[0]!.live.unshift(mine);
}
if (scenario.has("empty")) {
  snapshot.servers.splice(1);
  snapshot.servers[0]!.members.splice(1);
  snapshot.servers[0]!.channels.forEach(channel => { channel.live = []; });
}
if (scenario.has("noservers")) {
  snapshot.servers.length = 0;
  delete snapshot.destination;
}

if (scenario.has("updates")) {
  try { localStorage.setItem("ms.updates", JSON.stringify({ autoCheck: true, autoDownload: true })); } catch { /* sem armazenamento */ }
} else {
  try { localStorage.removeItem("ms.updates"); } catch { /* sem armazenamento */ }
}

if (scenario.has("loading")) {
  (client as { channelLoading?: boolean }).channelLoading = true;
  snapshot.destination = { serverId: "clube-da-madrugada", serverName: "Clube da Madrugada", channelId: "ranqueada-noite", channelName: "ranqueada-noite" };
  const channels = ["geral", "jogos", "ranqueada-noite", "cinema", "conversa", "musica", "estudos", "minecraft", "valorant", "tabuleiro", "memes", "off-topic", "anuncios", "arquivo"];
  const members = [
    { ...ana, role: "owner" as const, online: true, watching: null },
    ...Array.from({ length: 85 }, (_, index) => {
      const n = index + 1;
      return { id: "m" + n, username: "m" + n, displayName: "Membro " + n, avatar: null, role: "member" as const, online: false };
    }),
  ];
  snapshot.servers = [
    { id: "clube-da-madrugada", name: "Clube da Madrugada", ownerId: ana.id, role: "owner", members,
      channels: channels.map(name => ({ id: name, name, live: name === "ranqueada-noite" ? [brunoLive] : name === "valorant" ? [carolLive] : [] })) },
    { ...snapshot.servers[1]!, name: "Racha da Quinta" },
    snapshot.servers[2]!,
  ];
}
const callbacks = new Map<number, (message: any) => void>();
let nextCallback = 1;
const eventHandlers = new Map<string, number>();
(window as any).fidelityEmit = (event: string, payload: unknown) => callbacks.get(eventHandlers.get(event) ?? -1)?.({ event, id: 1, payload });
(window as any).fidelityFailStop = false;
let endingTimer: ReturnType<typeof setTimeout> | undefined;
(globalThis as any).isTauri = true;
(window as any).__TAURI_INTERNALS__ = {
  metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
  transformCallback: (cb: any) => { const id = nextCallback++; callbacks.set(id, cb); return id; }, unregisterCallback: (id: number) => { callbacks.delete(id); },
  invoke: async (command: string, args?: any) => {
    if (command === "update_package") return null;
    if (command === "plugin:updater|check") return { rid: 901, currentVersion: "0.1.25", version: "0.2.0", date: new Date().toISOString(), body: "", rawJson: {} };
    if (command === "plugin:updater|download") {
      const cb = callbacks.get(args?.onEvent?.id);
      cb?.({ index: 0, message: { event: "Started", data: { contentLength: 59 * 1048576 } } });
      cb?.({ index: 1, message: { event: "Progress", data: { chunkLength: 38 * 1048576 } } });
      return new Promise(() => {});
    }
    if (command === "plugin:resources|close") return null;
    if (command === "get_state") return ownLive ? {
      phase: "live", publishing: true, publishing_connected: !scenario.has("reconnecting"), session_id: 1,
      source: "Deriva GT", source_width: 2560, source_height: 1440, width: 1920, height: 1080,
      fps: 60, fps_target: 60, bitrate_bps: 6200000, bitrate_target_bps: 6200000,
      ...(scenario.has("weak") ? { available_bitrate_bps: 1_200_000 } : {}),
      rtt_ms: 180, loss_fraction: 0.001, preview_jpeg_base64: "/fixtures/deriva.jpg",
      audio_active: 1, privacy_supported: true, privacy_video: scenario.has("paused") ? "paused" : "active", audio_muted: false,
    } : { phase: "idle", publishing: false, detected_game: "Deriva GT" };
    if (command === "shortcut_platform") return "portal";
    if (command === "desktop_name") return "KDE Plasma";
    if (command === "configure_live_shortcuts") return ["registered", "registered", ownLive ? "registered" : "in_use"];
    if (command === "get_settings") return { quality_height: 1080, quality_fps: 60, software_video_decode: false, av1_enabled: (window as any).fidelityAv1Enabled ?? false };
    if (command === "list_monitors") return { windows: [], monitors: [], nvenc_available: true, nvenc_av1_available: (window as any).fidelityAv1Available ?? true };
    if (command === "list_sources") {
      const image = async (name: string) => {
        const blob = await (await fetch(`/fixtures/${name}.jpg`)).blob();
        return new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result).split(",")[1]!);
          reader.onerror = () => reject(reader.error);
          reader.readAsDataURL(blob);
        });
      };
      const [deriva, corredor, tela, navegador, player] = await Promise.all([
        image("deriva"), image("estacao"), image("tela2"), image("navegador"), image("player"),
      ]);
      return {
        windows: [
          { hwnd: 1, title: "Deriva GT", process: "Deriva GT", width: 2560, height: 1440, icon_png_base64: null, thumbnail_png_base64: deriva },
          { hwnd: 2, title: "Corredor 9", process: "Corredor 9", width: 1920, height: 1080, icon_png_base64: null, thumbnail_png_base64: corredor },
          { hwnd: 3, title: "Navegador", process: "Navegador", width: 1400, height: 900, icon_png_base64: null, thumbnail_png_base64: navegador },
          { hwnd: 4, title: "Player de vídeo", process: "Player", width: 1280, height: 720, icon_png_base64: null, thumbnail_png_base64: player },
        ],
        monitors: [
          { index: 0, name: "Principal", width: 2560, height: 1440, primary: true, thumbnail_png_base64: deriva },
          { index: 1, name: "Tela 2", width: 1920, height: 1080, primary: false, thumbnail_png_base64: tela },
        ],
      };
    }
    if (command === "list_audio_apps") return [
      { pid: 1, display_name: "Deriva GT", process_name: "Deriva GT", active: true, peak: 0.7 },
      { pid: 2, display_name: "Corredor 9", process_name: "Corredor 9", active: false, peak: 0 },
    ];
    if (command === "output_options") throw new Error("Planejamento indisponível na fixture");
    if (command === "estimate_bitrate") return 6000000;
    if (command === "plugin:window|is_maximized") return false;
    if (command === "plugin:event|listen") { eventHandlers.set(args.event, args.handler); return 1; }
    if (command === "request_end") {
      const live = await (window as any).__TAURI_INTERNALS__.invoke("get_state");
      (window as any).fidelityEmit("share-state", { ...live, ending: {state:"ending", deadlineMs:Date.now()+5000} });
      endingTimer = setTimeout(() => (window as any).fidelityEmit("share-state", { ...live, phase:(window as any).fidelityFailStop ? "live" : "stopping", ending:{state:(window as any).fidelityFailStop ? "failed" : "ending", deadlineMs:null} }), 5000);
      return null;
    }
    if (command === "cancel_end") {
      clearTimeout(endingTimer);
      const live = await (window as any).__TAURI_INTERNALS__.invoke("get_state");
      (window as any).fidelityEmit("share-state", { ...live, ending:null }); return null;
    }
    if (command === "retry_end") return null;
    return null;
  },
};
client.setSession(scenario.has("login") ? null : { token: "fixture-local", exp: 9999999999, user: ana });
if (!scenario.has("login")) {
  try { localStorage.setItem("ms.live-shortcuts", JSON.stringify(["Ctrl+Shift+P", "Ctrl+Shift+M", "Ctrl+Shift+E"])); } catch { /* sem armazenamento */ }
}
client.me = async () => ana;
if (scenario.has("login")) {
  try { localStorage.setItem("ms.invite", "madscreen.app/c/7KQ2-OS"); } catch { /* sem armazenamento */ }
  client.previewInvite = async () => ({
    kind: "server", inviter: { id: "bruno", username: "bruno", displayName: "Bruno", avatar: portrait("bruno") },
    server: { id: "sempre", name: "Os de Sempre", memberCount: 9, liveCount: 3 }, channel: { id: "geral", name: "geral" },
    expiresAt: now + 7 * 86400, maxUses: 5, uses: 1,
  });
  client.login = async () => { throw Error("Nome ou senha não conferem."); };
}
client.servers = async () => scenario.has("loading") ? new Promise<Snapshot>(() => {}) : structuredClone(snapshot);
client.providers = async () => ({ discord: true, google: false, invite: true, firstUser: false });
client.register = async () => ({ token: "fixture-local", exp: 9999999999, user: ana });
client.request = async (_method, path, body: any) => (path === "/api/me" ? { user: ana, account: { password: true, provider: "discord" } } : path === "/api/admin/sfu" ? {
  mode: "auto", provider: "cloudflare", health: {
    cloudflare: { status: "healthy", latencyMs: 38, errorRate: null }, livekit: { status: "healthy", latencyMs: 61, errorRate: null },
  }, turn: { status: "unknown", latencyMs: null }, regions: { cloudflare: "São Paulo", livekit: null },
  usage: { bytes: { cloudflare: 42, livekit: 0 }, quotaBytes: 100, threshold: 0.8, resetsAt: Date.now() + 86400000, updatedAt: Date.now() - 5 * 60_000 }, transitions: [],
} : path === "/api/servers/sempre/invites" ? ([
  { code: "7KQ2-OS", kind: "server", expires: now + 7 * 86400, max_uses: 5, uses: 1, revoked: 0 },
  { code: "9MN4-TP", kind: "server", expires: now + 3 * 86400, max_uses: 10, uses: 0, revoked: 0 },
] satisfies InviteView[]) : path === "/api/invites" ? {
  code: "7KQ2-OS", link: "https://madscreen.app/c/7KQ2-OS", expiresAt: now + 7 * 86400, maxUses: 5, destination: snapshot.destination,
} : path === "/api/watch/start" ? {
  provider: "livekit", viewerId: `${body.owner}.fixture`, generation: 1, audio: true,
  livekit: { url: "wss://example.invalid", token: body.owner, room: body.owner, identity: "ana", publisherIdentity: `p-${body.owner}` },
} : { ok: true }) as never;
let publishSnapshot = (_snapshot: Snapshot): void => {};
client.connectHub = handlers => {
  publishSnapshot = next => handlers.onSnapshot(structuredClone(next));
  queueMicrotask(() => { handlers.onState(true); handlers.onSnapshot(structuredClone(snapshot)); });
  return { close() {} };
};

class FixtureSocket {
  static instances: FixtureSocket[] = [];
  static OPEN = 1; readyState = 1; onopen: (() => void) | null = null; onmessage: ((event: { data: string }) => void) | null = null;
  constructor() { FixtureSocket.instances.push(this); queueMicrotask(() => { this.onopen?.(); const nowMs = Date.now(); const participants = ownLive ? [{ viewerId: "v1", uid: "edu", name: "Edu", joinedAt: nowMs - 12 * 60000 }, { viewerId: "v2", uid: "hugo-4", name: "Hugo", joinedAt: nowMs - 4 * 60000 }, { viewerId: "v3", uid: "fabi", name: "Fabi", joinedAt: nowMs }] : undefined; this.onmessage?.({ data: JSON.stringify({ type: "hello", live: true, generation: 1, ...(participants ? { participants, viewers: participants.length } : {}) }) }); }); }
  send() {} close() { this.readyState = 3; }
}
(window as any).WebSocket = FixtureSocket;
// Medição local: 24 ms de ida e volta e 2 MiB a 18,4 Mb/s, para a captura usar o estado medido.
const nativeFetch = window.fetch.bind(window);
window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
  if (url === "http://127.0.0.1/health") {
    await wait(24);
    return new Response('{"ok":true}', { status: 200, headers: { "Content-Type": "application/json" } });
  }
  if (url === "http://127.0.0.1/api/upload-probe") {
    const body = init?.body as { arrayBuffer?: () => Promise<ArrayBuffer> } | null;
    if (body?.arrayBuffer) await body.arrayBuffer();
    await wait(910);
    return new Response('{"ok":true}', { status: 200, headers: { "Content-Type": "application/json" } });
  }
  return nativeFetch(input, init);
};
const statStart = performance.now();
(globalThis as any).qaCandidatePair = { type: "candidate-pair", nominated: true, state: "succeeded", currentRoundTripTime: 0.19 };
(globalThis as any).qaVideoStats = () => {
  const sec = Math.max(0.25, (performance.now() - statStart) / 1000);
  return { frameWidth: 1920, frameHeight: 1080, framesDecoded: Math.round(sec * 60), bytesReceived: Math.round(sec * 725000), packetsReceived: Math.round(sec * 500), packetsLost: 0 };
};
async function tracks(owner: string, cropToWindow = false): Promise<void> {
  const end = performance.now() + 10000;
  let room: any;
  while (!(room = Room.instances.findLast((item: any) => item.connection?.token === owner))) {
    if (performance.now() > end) throw Error(`A sala de ${owner} não abriu`);
    await new Promise(resolve => setTimeout(resolve, 30));
  }
  const image = new Image(); image.src = `/fixtures/${owner === "carol" ? "vale" : "neon"}.jpg`;
  await image.decode();
  const canvas = document.createElement("canvas");
  if (cropToWindow) {
    canvas.width = 1440; canvas.height = 900;
    const sx = Math.round((image.naturalWidth - 1440) / 2);
    canvas.getContext("2d")!.drawImage(image, sx, 0, 1440, 900, 0, 0, 1440, 900);
  } else {
    canvas.width = image.naturalWidth; canvas.height = image.naturalHeight;
    canvas.getContext("2d")!.drawImage(image, 0, 0);
  }
  const video = canvas.captureStream(30).getVideoTracks()[0]!;
  const audio = new AudioContext().createMediaStreamDestination().stream.getAudioTracks()[0]!;
  for (const streamTrack of [video, audio]) {
    const remote = track(streamTrack.kind); remote.mediaStreamTrack = streamTrack;
    room.emit(RoomEvent.TrackSubscribed, remote, publication(streamTrack.kind), { identity: `p-${owner}` });
  }
}
(window as any).fidelidade = {
  snapshot, tracks, publish: (next: Snapshot) => publishSnapshot(next),
  /** Títulos e espectadores do desenho para a captura de duas lives (tela 08), sem alterar as outras telas. */
  duasLives() {
    const next = structuredClone(snapshot);
    const room = next.servers[0]?.channels[0];
    const bruno = room?.live.find(person => person.username === "bruno");
    const carol = room?.live.find(person => person.username === "carol");
    if (bruno?.live) bruno.live.title = "Neon Run — capítulo 4";
    if (carol?.live) { carol.live.title = "Vale Antigo, primeira masmorra"; carol.live.viewers = 2; carol.live.since = now - (47 * 60 + 12); }
    publishSnapshot(next);
  },
  /** Cabeçalho do desenho para a captura de Assistindo (tela 07), sem alterar as outras telas. */
  async assistindo() {
    const end = performance.now() + 5000;
    while (document.querySelector(".watch-immersive-stage .watch-quality:not([hidden])")?.textContent !== "Auto  1080p") {
      if (performance.now() > end) throw Error("A qualidade Auto 1080p não apareceu na tela 07");
      await new Promise(resolve => setTimeout(resolve, 30));
    }
    const next = structuredClone(snapshot);
    const bruno = next.servers[0]?.channels[0]?.live.find(person => person.username === "bruno");
    if (bruno?.live) {
      bruno.live.title = "Neon Run — capítulo 4";
      bruno.live.since = Math.floor(Date.now() / 1000) - (84 * 60 + 8);
    }
    const members = next.servers[0]?.members;
    const ana = members?.find(person => person.id === "ana");
    const hugo = members?.find(person => person.username === "hugo-4");
    if (members && ana && hugo) {
      ana.watching = "Bruno";
      members.splice(members.indexOf(ana), 1);
      members.splice(members.indexOf(hugo) + 1, 0, ana);
    }
    publishSnapshot(next);
  },
  reconnect(owner: string, connected: boolean) {
    const room = Room.instances.findLast((item: any) => item.connection?.token === owner);
    if (!room) throw Error(`Sala de ${owner} ausente`);
    room.emit(connected ? RoomEvent.Reconnected : RoomEvent.Reconnecting);
  },
  end() {
    const socket = FixtureSocket.instances.findLast(item => item.readyState === 1);
    if (!socket) throw Error("Socket da live ausente");
    socket.onmessage?.({ data: JSON.stringify({ type: "ended", generation: 1 }) });
  },
};
await import("../../apps/madscreen-app/src/main");
