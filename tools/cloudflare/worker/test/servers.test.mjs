import assert from "node:assert/strict";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { build } from "esbuild";
import { createHmac, createHash } from "node:crypto";

// Usa SQLite real e os handlers reais; apenas o runtime DO/SFU é substituído no teste local.
const bundle = await build({ stdin: { contents: 'export { HubDO, default as worker } from "./src/index.ts"; export { signSession } from "./src/auth.ts";', resolveDir: process.cwd() }, bundle: true, write: false, format: "esm", platform: "node", plugins: [{ name: "do-runtime", setup(builder) {
  builder.onResolve({ filter: /^cloudflare:workers$/ }, () => ({ path: "runtime", namespace: "test" }));
  builder.onLoad({ filter: /.*/, namespace: "test" }, () => ({ contents: "export class DurableObject { constructor(ctx,env) { this.ctx=ctx;this.env=env; } }" }));
} }] });
const { HubDO, worker, signSession } = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString("base64")}`);
globalThis.WebSocketRequestResponsePair = class {};
WebSocket.READY_STATE_OPEN = WebSocket.OPEN;

function database() {
  const db = new DatabaseSync(":memory:");
  let transactionId = 0;
  const storage = {
    getAlarm: async () => null, setAlarm: async () => {},
    sql: { exec(query, ...args) {
      let rows = [];
      if (!args.length && query.trim().split(";").filter(part => part.trim()).length > 1) db.exec(query);
      else rows = db.prepare(query).all(...args);
      return { toArray: () => rows, one: () => { assert.equal(rows.length, 1); return rows[0]; }, [Symbol.iterator]: () => rows[Symbol.iterator]() };
    } },
    transactionSync(operation) {
      const name = `tx_${++transactionId}`;
      db.exec(`SAVEPOINT ${name}`);
      try { const result = operation(); db.exec(`RELEASE ${name}`); return result; }
      catch (error) { db.exec(`ROLLBACK TO ${name}; RELEASE ${name}`); throw error; }
    },
  };
  const sockets = [];
  const ctx = { storage, getWebSockets: tag => sockets.filter(socket => socket.tag === tag), setWebSocketAutoResponse() {} };
  const media = [];
  const stream = { forceStop: async uid => { media.push(["stop", uid]); }, revokeViewer: async uid => { media.push(["revoke", uid]); }, fetch: async request => { media.push(["forward", request.headers.get("x-ms-owner"), request.headers.get("x-ms-channel"), request.headers.has("Authorization")]); return Response.json({ ok: true }); } };
  const env = { SESSION_SECRET: "local-fixture-secret-never-used-in-production", HUB: { idFromName: name => name, get: () => hub }, STREAM: { idFromName: name => name, get: () => stream } };
  let hub;
  const open = () => { hub = new HubDO(ctx, env); return hub; };
  return { db, storage, env, media, sockets, open, get hub() { return hub; } };
}
const failure = code => error => error?.code === code;

test("Discord mantém identidade entre clientes e reinício; callback e PKCE são de uso único", async () => {
  const f = database();
  try {
    let hub = f.open();
    const first = await hub.oauthBegin("discord", "client-one", null);
    const profile = { sub: "stable-discord-id", username: "first_name", displayName: "Nome", avatar: "https://cdn.discordapp.com/old.png" };
    await hub.oauthFinish(first, "discord", profile);
    assert.equal(await hub.exchange("wrong-verifier"), null);
    const uid = await hub.exchange("client-one");
    assert.ok(uid); assert.equal(await hub.exchange("client-one"), null);
    await assert.rejects(hub.oauthFinish(first, "discord", profile), failure("estado_invalido"));
    hub = f.open();
    const second = await hub.oauthBegin("discord", "client-two", null);
    await hub.oauthFinish(second, "discord", { ...profile, username: "changed_name", avatar: "https://cdn.discordapp.com/new.png" });
    assert.equal(await hub.exchange("client-two"), uid);
    assert.equal(f.db.prepare("SELECT COUNT(*) AS n FROM identities WHERE provider='discord'").get().n, 1);
    assert.equal((await hub.me(uid)).user.avatar, "https://cdn.discordapp.com/new.png");
  } finally { f.db.close(); }
});

test("estado OAuth expirado ou de outro provedor e handoff expirado são recusados", async () => {
  const f = database(), originalNow = Date.now;
  let time = originalNow(); Date.now = () => time;
  try {
    const hub = f.open(), profile = { sub: "test-sub", username: "fixture", displayName: "Fixture", avatar: null };
    const wrong = await hub.oauthBegin("discord", "wrong-provider", null);
    await assert.rejects(hub.oauthFinish(wrong, "google", profile), failure("estado_invalido"));
    const expired = await hub.oauthBegin("discord", "expired", null);
    time += 601000;
    await assert.rejects(hub.oauthFinish(expired, "discord", profile), failure("estado_invalido"));
    const valid = await hub.oauthBegin("discord", "handoff", null);
    await hub.oauthFinish(valid, "discord", profile); time += 301000;
    assert.equal(await hub.exchange("handoff"), null);
  } finally { Date.now = originalNow; f.db.close(); }
});
const profile = name => ({ sub: `discord-${name}`, username: name, displayName: name, avatar: null });
async function oauth(hub, name, invite = null) {
  const challenge = `challenge-${name}`;
  const state = await hub.oauthBegin("discord", challenge, invite);
  await hub.oauthFinish(state, "discord", profile(name));
  const uid = await hub.exchange(challenge);
  if (invite) await hub.redeemInvite(uid, "oauth-fixture", invite);
  return uid;
}
async function api(fixture, uid, method, path, body) {
  const { token } = await signSession(uid, fixture.env.SESSION_SECRET);
  return worker.fetch(new Request(`https://fixture.example${path}`, { method, headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), fixture.env);
}

test("upload probe exige tamanho declarado dentro do limite", async () => {
  const url = "https://fixture.example/api/upload-probe";
  assert.equal((await worker.fetch(new Request(url, { method: "POST" }), {})).status, 411);
  assert.equal((await worker.fetch(new Request(url, { method: "POST", headers: { "content-length": "5000000" } }), {})).status, 413);
  assert.equal((await worker.fetch(new Request(url, { method: "POST", headers: { "content-length": "1" }, body: new Uint8Array(4 * 1024 * 1024 + 1) }), {})).status, 413);
  const valid = await worker.fetch(new Request(url, { method: "POST", headers: { "content-length": "2" }, body: "ok" }), {});
  assert.deepEqual(await valid.json(), { ok: true, bytes: 2 });
});

test("migração mantém contas, usos dos convites e círculos privados de amizade", async () => {
  const f = database();
  f.db.exec(`CREATE TABLE users(id TEXT PRIMARY KEY,username TEXT,display TEXT,avatar TEXT,recovery_hash TEXT,created_at INTEGER,last_seen INTEGER);
    CREATE TABLE friends(a TEXT,b TEXT,status TEXT,requester TEXT,created_at INTEGER,PRIMARY KEY(a,b));
    CREATE TABLE invites(code TEXT PRIMARY KEY,user_id TEXT,expires INTEGER,max_uses INTEGER,uses INTEGER);
    CREATE TABLE live(user_id TEXT PRIMARY KEY,title TEXT,since INTEGER,viewers INTEGER);
    INSERT INTO users VALUES ('u_aaaaaaaaaaaaaaaa','alice','Alice',NULL,'keep-hash',1,1),('u_bbbbbbbbbbbbbbbb','bob','Bob',NULL,NULL,2,2),('u_cccccccccccccccc','carol','Carol',NULL,NULL,3,3);
    INSERT INTO friends VALUES ('u_aaaaaaaaaaaaaaaa','u_bbbbbbbbbbbbbbbb','accepted','u_aaaaaaaaaaaaaaaa',1);
    INSERT INTO invites VALUES ('ABCD-EFGH','u_aaaaaaaaaaaaaaaa',9999999999,5,3);`);
  const hub = f.open();
  const alice = await hub.directorySnapshot("u_aaaaaaaaaaaaaaaa");
  const carol = await hub.directorySnapshot("u_cccccccccccccccc");
  assert.equal(alice.servers.length, 2);
  assert.equal(carol.servers.length, 1);
  assert(!carol.servers.some(server => server.members.some(member => member.username === "alice")));
  assert.equal(f.db.prepare("SELECT recovery_hash FROM users WHERE username='alice'").get().recovery_hash, "keep-hash");
  const preview = await hub.previewInvite("local", "ABCD-EFGH");
  assert.equal(preview.server.name, "Alice e amigos");
  assert.equal(f.db.prepare("SELECT uses FROM invites").get().uses, 3);
  f.open();
  assert.equal(f.db.prepare("SELECT COUNT(*) AS n FROM servers").get().n, 3);
  f.db.close();
});

test("convite entra no canal, é idempotente e preserva identidade OAuth", async () => {
  const f = database(); const hub = f.open();
  const alice = await oauth(hub, "alice");
  const made = await hub.changeDirectory(alice, "create", "", "Squad");
  const destination = made.snapshot.destination;
  const invitation = await hub.createInvite(alice, destination.serverId, destination.channelId);
  const bob = await oauth(hub, "bob", invitation.code);
  const joined = await hub.redeemInvite(bob, "local", invitation.code);
  assert.deepEqual(joined.destination, destination);
  assert.equal(joined.servers[0].channels[0].id, destination.channelId);
  assert.equal(f.db.prepare("SELECT uses FROM invites WHERE code=?").get(invitation.code).uses, 1);
  assert.equal(await oauth(hub, "bob", invitation.code), bob);
  await hub.redeemInvite(bob, "local", invitation.code);
  assert.equal(f.db.prepare("SELECT uses FROM invites WHERE code=?").get(invitation.code).uses, 1);
  const guestInvite = await hub.createInvite(alice, destination.serverId, destination.channelId);
  const registered = await hub.register("local", "guest", guestInvite.code, undefined, "senha-forte-1");
  assert.equal((await hub.directorySnapshot(registered.uid)).servers[0].id, destination.serverId);
  const exhausted = await hub.createInvite(alice, destination.serverId, destination.channelId);
  f.db.prepare("UPDATE invites SET uses=max_uses WHERE code=?").run(exhausted.code);
  await assert.rejects(hub.previewInvite("local", exhausted.code), failure("convite_esgotado"));
  f.db.prepare("UPDATE invites SET expires=1 WHERE code=?").run(guestInvite.code);
  await assert.rejects(hub.redeemInvite(bob, "local", guestInvite.code), failure("convite_expirado"));
  await assert.rejects(hub.previewInvite("local", "ZZZZ-ZZZZ"), failure("convite_invalido"));
  await hub.changeDirectory(alice, "role", destination.serverId, "admin", bob);
  await assert.rejects(hub.changeDirectory(alice, "leave", destination.serverId), failure("transfira_propriedade"));
  await hub.changeDirectory(alice, "transfer", destination.serverId, undefined, bob);
  await hub.changeDirectory(alice, "leave", destination.serverId);
  const inherited = (await hub.directorySnapshot(bob)).servers.find(server => server.id === destination.serverId);
  assert.equal(inherited.ownerId, bob);
  assert.equal(inherited.role, "owner");
  f.db.close();
});

test("permissões, publicação, isolamento e revogação usam o servidor do canal", async () => {
  const f = database(); const hub = f.open();
  const alice = await oauth(hub, "alice"); const bob = await oauth(hub, "bob"); const carol = await oauth(hub, "carol");
  const made = await hub.changeDirectory(alice, "create", "", "Privado"); const d = made.snapshot.destination;
  const invite = await hub.createInvite(alice, d.serverId, d.channelId); await hub.redeemInvite(bob, "local", invite.code);
  let response = await api(f, bob, "POST", `/api/servers/${d.serverId}/channels`, { name: "Jogo" }); assert.equal(response.status, 403);
  response = await api(f, carol, "GET", `/api/servers/${d.serverId}`); assert.equal(response.status, 403);
  await hub.changeDirectory(alice, "role", d.serverId, "admin", bob);
  response = await api(f, bob, "POST", `/api/servers/${d.serverId}/channels`, { name: "Jogo" }); assert.equal(response.status, 200);
  let state = await response.json(); const channel = state.servers.find(server => server.id === d.serverId).channels.find(item => item.name === "Jogo");
  response = await api(f, bob, "POST", "/api/share/start", { channelId: channel.id }); assert.equal(response.status, 200);
  assert.deepEqual(f.media.at(-1), ["forward", bob, channel.id, false]);
  assert.equal(await hub.setLive(bob, { channelId: channel.id, since: 1, viewers: 0, title: "Jogo" }), true);
  assert.equal((await hub.canWatch(alice, "bob")).ownerId, bob);
  await hub.requestFriend(carol, "bob"); await hub.answerRequest(bob, carol, true);
  const other = (await hub.changeDirectory(carol, "create", "", "Carol")).snapshot.servers[0];
  const otherInvite = await hub.createInvite(carol, other.id, other.channels[0].id);
  await hub.redeemInvite(bob, "local", otherInvite.code);
  // Outro servidor em comum e um heartbeat antigo não concedem acesso ao canal privado.
  f.db.prepare("UPDATE live SET updated=1 WHERE user_id=?").run(bob);
  await assert.rejects(hub.canWatch(carol, "bob"), failure("sem_acesso_servidor"));
  await assert.rejects(hub.canWatch(carol, "bob", channel.id), failure("sem_acesso_servidor"));
  response = await api(f, carol, "POST", "/api/watch/start", { owner: "bob" }); assert.equal(response.status, 403);
  response = await api(f, bob, "DELETE", `/api/servers/${d.serverId}/channels/${channel.id}`); assert.equal(response.status, 200);
  assert(f.media.some(entry => entry[0] === "stop" && entry[1] === bob));
  assert.equal(await hub.setLive(bob, { channelId: channel.id, since: 1, viewers: 0, title: "Removed" }), false);
  await hub.setLive(alice, { channelId: d.channelId, since: 1, viewers: 0, title: null });
  response = await api(f, bob, "DELETE", `/api/servers/${d.serverId}/members/me`); assert.equal(response.status, 200);
  assert(f.media.some(entry => entry[0] === "revoke" && entry[1] === bob));
  await assert.rejects(hub.canWatch(bob, "alice"), failure("sem_acesso_servidor"));
  f.db.close();
});

test("presença de espectador aparece apenas no servidor da live e some ao sair", async () => {
  const f = database(); const hub = f.open();
  try {
    const alice = await oauth(hub, "presence_alice"), bob = await oauth(hub, "presence_bob");
    const d = (await hub.changeDirectory(alice, "create", "", "Primeiro")).snapshot.destination;
    const invite = await hub.createInvite(alice, d.serverId, d.channelId);
    await hub.redeemInvite(bob, "local", invite.code);
    const other = (await hub.changeDirectory(alice, "create", "", "Outro")).snapshot.destination;
    const otherInvite = await hub.createInvite(alice, other.serverId, other.channelId);
    await hub.redeemInvite(bob, "local", otherInvite.code);
    const activity = async server => (await hub.directorySnapshot(alice)).servers.find(item => item.id === server).members.find(member => member.id === bob).watching;
    await hub.setLive(alice, { channelId: d.channelId, since: 1, viewers: 1, viewerUids: [bob], title: null });
    assert.equal(await activity(d.serverId), "presence_alice");
    assert.equal(await activity(other.serverId), null);
    f.db.exec("CREATE TRIGGER reject_watcher BEFORE INSERT ON live_watchers BEGIN SELECT RAISE(ABORT, 'fixture failure'); END");
    await assert.rejects(hub.setLive(alice, { channelId: d.channelId, since: 2, viewers: 2, viewerUids: [bob], title: "new" }), /fixture failure/);
    assert.equal(await activity(d.serverId), "presence_alice");
    assert.equal(f.db.prepare("SELECT title FROM live WHERE user_id = ?").get(alice).title, null);
    f.db.exec("DROP TRIGGER reject_watcher");
    await hub.setLive(alice, { channelId: d.channelId, since: 1, viewers: 0, viewerUids: [], title: null });
    assert.equal(await activity(d.serverId), null);
  } finally { f.db.close(); }
});


test("logout revoga token copiado e descendente renovado, preserva outra sessao e persiste no reinicio", async () => {
  const f = database();
  try {
    const hub = f.open();
    const { uid } = await hub.register("127.0.0.1", "revocation_fixture", "", undefined, "senha-forte-1");
    const first = await signSession(uid, f.env.SESSION_SECRET);
    const oldIat = Math.floor(Date.now()/1000)-31*86400;
    const old = await signSession(uid, f.env.SESSION_SECRET, oldIat);
    const headers = token => ({Authorization:`Bearer ${token}`});
    const get = token => worker.fetch(new Request("https://worker.example.com/api/me",{headers:headers(token)}),f.env);
    const refreshed = await (await get(old.token)).json();
    assert.equal(typeof refreshed.token,"string");
    const logout = await worker.fetch(new Request("https://worker.example.com/api/logout",{method:"POST",headers:headers(refreshed.token)}),f.env);
    assert.equal(logout.status,200);
    assert.equal((await get(old.token)).status,401);
    assert.equal((await get(refreshed.token)).status,401);
    assert.equal((await get(first.token)).status,200);
    assert.ok(f.media.some(([op,id])=>op==="stop"&&id===uid));
    f.open();
    assert.equal((await get(old.token)).status,401);
    assert.equal((await get(first.token)).status,200);
    assert.equal(f.db.prepare("SELECT COUNT(*) AS n FROM revoked_sessions").get().n,1);
  } finally { f.db.close(); }
});


test("expulsao exige administrador, preserva dono e revoga o alvo correto sem apagar contas", async () => {
  const f=database(); const hub=f.open();
  try {
    const owner=await oauth(hub,"kick_owner"), member=await oauth(hub,"kick_member"), stranger=await oauth(hub,"kick_stranger");
    const made=await hub.changeDirectory(owner,"create","","Kick fixture");const d=made.snapshot.destination;
    const invite=await hub.createInvite(owner,d.serverId,d.channelId); await hub.redeemInvite(member,"local",invite.code);
    await hub.setLive(owner,{channelId:d.channelId,since:1,viewers:1,title:null});
    assert.equal((await api(f,stranger,"DELETE",`/api/servers/${d.serverId}/members/${member}`)).status,403);
    assert.equal((await api(f,member,"DELETE",`/api/servers/${d.serverId}/members/${owner}`)).status,403);
    assert.equal((await api(f,owner,"DELETE",`/api/servers/${d.serverId}/members/${member}`)).status,200);
    assert.ok(f.media.some(([op,id])=>op==="revoke"&&id===member));
    assert.ok(!f.media.some(([op,id])=>op==="revoke"&&id===owner));
    assert.equal((await api(f,member,"POST","/api/watch/start",{owner})).status,403);
    assert.equal((await api(f,member,"GET","/api/me")).status,200);
    f.open();
    assert.equal((await api(f,member,"POST","/api/watch/start",{owner})).status,403);
  } finally {f.db.close();}
});


test("token legado sem j migra sua linhagem na renovacao e logout invalida as duas versoes", async () => {
  const f=database();const hub=f.open();
  try {
    const {uid}=await hub.register("127.0.0.1","legacy_revocation","",undefined,"senha-forte-1");
    const now=Math.floor(Date.now()/1000),iat=now-31*86400;
    const encoded=Buffer.from(JSON.stringify({v:1,u:uid,iat,exp:iat+90*86400})).toString("base64url");
    const legacy=encoded+"."+createHmac("sha256",f.env.SESSION_SECRET).update(encoded).digest("base64url");
    const headers=token=>({Authorization:`Bearer ${token}`});
    const get=token=>worker.fetch(new Request("https://worker.example.com/api/me",{headers:headers(token)}),f.env);
    const response=await get(legacy);assert.equal(response.status,200);const renewed=await response.json();assert.equal(typeof renewed.token,"string");
    const logout=await worker.fetch(new Request("https://worker.example.com/api/logout",{method:"POST",headers:headers(renewed.token)}),f.env);assert.equal(logout.status,200);
    f.open();assert.equal((await get(legacy)).status,401);assert.equal((await get(renewed.token)).status,401);
    assert.equal(f.db.prepare("SELECT COUNT(*) AS n FROM users WHERE id=?").get(uid).n,1);
  } finally {f.db.close();}
});

test("limite de login por nome vale para conta existente e ausente com IPs distintos", async () => {
  const f = database();
  try {
    const hub = f.open();
    await hub.register("register", "limited_user", "", undefined, "senha-forte-1");
    for (const name of ["limited_user", "nonexistent_user"]) {
      for (let n = 1; n <= 10; n++) {
        await assert.rejects(hub.login(`10.0.0.${n}`, name, "senha-errada"), failure("credenciais_invalidas"));
      }
      await assert.rejects(hub.login("10.0.0.11", name.toUpperCase(), "senha-errada"), failure("limite_requisicoes"));
    }
  } finally { f.db.close(); }
});

test("cadastro e login HTTP preservam senha com espaços e acentos", async () => {
  const f = database();
  try {
    f.open();
    const post = (path, body) => worker.fetch(new Request(`https://worker.example.com${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }), f.env);
    const weak = await post("/auth/register", { username: "web_user", password: "1234567" });
    assert.equal(weak.status, 400);
    assert.equal((await weak.json()).error, "senha_invalida");
    const password = " senha á forte ";
    const registered = await post("/auth/register", { username: "web_user", password });
    assert.equal(registered.status, 200);
    const body = await registered.json();
    assert.equal(typeof body.token, "string");
    assert.equal("recoveryKey" in body, false);
    assert.equal((await post("/auth/login", { username: "web_user", password })).status, 200);
    assert.equal((await post("/auth/login", { username: "web_user", password: password.trim() })).status, 401);
    const uid = f.db.prepare("SELECT id FROM users WHERE username = ?").get("web_user").id;
    f.db.prepare("UPDATE users SET recovery_hash = ? WHERE id = ?").run(createHash("sha256").update("AAAAABBBBBCCCCCDDDDD").digest("hex"), uid);
    assert.equal((await post("/auth/login", { username: "web_user", recoveryKey: "AAAAA-BBBBB-CCCCC-DDDDD" })).status, 200);
  } finally { f.db.close(); }
});

test("senha, troca de sessão, OAuth e chave legada", async () => {
  const f = database();
  try {
    const hub = f.open();
    await assert.rejects(hub.register("short", "short_fixture", "", undefined, "1234567"), failure("senha_invalida"));
    const { uid } = await hub.register("127.0.0.1", "rotation_fixture", "", undefined, "senha-forte-1");
    const { token } = await signSession(uid, f.env.SESSION_SECRET);
    const call = (method, path, body, auth = token) => worker.fetch(new Request(`https://worker.example.com${path}`, { method, headers: { Authorization: `Bearer ${auth}`, ...(body ? { "Content-Type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) }), f.env);
    assert.deepEqual((await (await call("GET", "/api/me")).json()).account, { password: true, provider: null });
    assert.equal((await call("POST", "/api/me/password", { current: "incorreta", password: "senha-forte-2" })).status, 401);
    const older = (await signSession(uid, f.env.SESSION_SECRET, Math.floor(Date.now() / 1000) - 10)).token;
    const closes = [];
    f.sockets.push({ tag: `u:${uid}`, close: (code, reason) => closes.push([code, reason]) }, { tag: "u:outro", close: () => closes.push("indevido") });
    const rotated = await call("POST", "/api/me/password", { current: "senha-forte-1", password: "senha-forte-2" });
    assert.equal(rotated.status, 200);
    assert.deepEqual(closes, [[4001, "sessao encerrada"]]);
    const { token: renewed } = await rotated.json();
    assert.equal((await call("GET", "/api/me", undefined, older)).status, 401);
    assert.equal((await call("GET", "/api/me", undefined, renewed)).status, 200);
    await assert.rejects(hub.login("127.0.0.1", "rotation_fixture", "senha-forte-1"), failure("credenciais_invalidas"));
    assert.equal((await hub.login("127.0.0.1", "rotation_fixture", "senha-forte-2")).uid, uid);
    const discord = await oauth(hub, "rotation_discord");
    const oauthToken = (await signSession(discord, f.env.SESSION_SECRET)).token;
    assert.deepEqual((await (await call("GET", "/api/me", undefined, oauthToken)).json()).account, { password: false, provider: "discord" });
    assert.equal((await call("POST", "/api/me/password", { current: "x", password: "senha-forte-2" }, oauthToken)).status, 409);
    const legacyHash = createHash("sha256").update("AAAAABBBBBCCCCCDDDDD").digest("hex");
    f.db.prepare("UPDATE users SET recovery_hash = ? WHERE id = ?").run(legacyHash, uid);
    assert.equal((await hub.login("legacy", "rotation_fixture", "AAAAA-BBBBB-CCCCC-DDDDD")).uid, uid);
  } finally { f.db.close(); }
});

function online(f, uid) {
  const socket = { tag: `u:${uid}`, readyState: 1, send() {}, close() { this.readyState = 3; } };
  f.sockets.push(socket); return socket;
}

test("convite pessoal: cadastro sem servidor, concorrência, repetição e relação removida", async () => {
  const f = database();
  try {
    const hub = f.open(), ana = await oauth(hub, "ana");
    assert.equal((await hub.friends(ana)).servers.length, 0);
    const invite = await hub.createInvite(ana, undefined, undefined, "personal");
    assert.equal(invite.maxUses, 1); assert.equal(invite.kind, "personal");
    const preview = await hub.previewInvite("preview", invite.code);
    assert.equal(preview.server, undefined); assert.equal(preview.kind, "personal");
    const results = await Promise.allSettled([hub.register("reg-a", "bruno", invite.code, undefined, "senha-forte-1"), hub.register("reg-b", "carla", invite.code, undefined, "senha-forte-1")]);
    assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
    const bruno = results.find(result => result.status === "fulfilled").value.uid;
    let snapshot = await hub.friends(bruno);
    assert.equal(snapshot.friends.length, 1); assert.equal(snapshot.friends[0].id, ana); assert.equal(snapshot.servers.length, 0);
    await hub.redeemInvite(bruno, "repeat", invite.code);
    assert.equal(f.db.prepare("SELECT uses FROM invites WHERE code = ?").get(invite.code).uses, 1);
    await hub.removeFriend(bruno, ana);
    snapshot = await hub.redeemInvite(bruno, "repeat", invite.code);
    assert.equal(snapshot.friends.length, 0); assert.equal(snapshot.servers.length, 0);
    assert.equal(f.db.prepare("SELECT COUNT(*) AS n FROM users").get().n, 2);
  } finally { f.db.close(); }
});

test("OAuth mantém convite para aceite explícito; pessoal e servidor nunca misturam efeitos", async () => {
  const f = database();
  try {
    const hub = f.open(), ana = await oauth(hub, "ana");
    const personal = await hub.createInvite(ana, undefined, undefined, "personal");
    const state = await hub.oauthBegin("discord", "bruno-login", personal.code);
    await hub.oauthFinish(state, "discord", profile("bruno"));
    const bruno = await hub.exchange("bruno-login");
    assert.equal((await hub.friends(bruno)).friends.length, 0);
    await assert.rejects(hub.redeemInvite(ana, "self", personal.code), failure("convite_proprio"));
    await hub.redeemInvite(bruno, "accept", personal.code);
    assert.equal((await hub.friends(bruno)).servers.length, 0);
    const d = (await hub.changeDirectory(ana, "create", "", "Squad")).snapshot.destination;
    const server = await hub.createInvite(ana, d.serverId, d.channelId);
    const carla = await oauth(hub, "carla"); await hub.redeemInvite(carla, "accept", server.code);
    assert.equal((await hub.friends(carla)).friends.length, 0);
    await hub.changeDirectory(carla, "leave", d.serverId);
    assert.equal((await hub.redeemInvite(carla, "repeat", server.code)).servers.length, 0);
    await hub.revokeInvite(ana, personal.code);
    await assert.rejects(hub.redeemInvite(bruno, "revoked", personal.code), failure("convite_revogado"));
    const expired = await hub.createInvite(ana, undefined, undefined, "personal");
    const pending = await hub.oauthBegin("discord", "expired-login", expired.code);
    f.db.prepare("UPDATE invites SET expires=1 WHERE code=?").run(expired.code);
    await hub.oauthFinish(pending, "discord", profile("dora"));
    const dora = await hub.exchange("expired-login");
    await assert.rejects(hub.redeemInvite(dora, "expired", expired.code), failure("convite_expirado"));
    assert.equal((await hub.friends(dora)).friends.length, 0);
  } finally { f.db.close(); }
});

test("sessão privada: terceiro do mesmo servidor é recusado, snapshots filtram e remoção revoga ambos", async () => {
  const f = database();
  try {
    const hub = f.open(), ana = await oauth(hub, "ana"), bruno = await oauth(hub, "bruno"), carla = await oauth(hub, "carla");
    await hub.requestFriend(ana, "bruno"); await hub.answerRequest(bruno, ana, true);
    await hub.requestFriend(ana, "carla"); await hub.answerRequest(carla, ana, true);
    await assert.rejects(hub.startDirect(ana, bruno), failure("amigo_offline"));
    online(f, ana); online(f, bruno); online(f, carla);
    const { sessionId } = await hub.startDirect(ana, bruno);
    assert.equal((await hub.startDirect(bruno, ana)).sessionId, sessionId);
    const destination = { kind: "direct", sessionId };
    await hub.setLive(ana, { destination, since: 1, viewers: 1, title: "Privada" });
    assert.equal((await hub.friends(bruno)).friends.find(friend => friend.id === ana).live.title, "Privada");
    // Sem o destino o espectador recebe destino_alterado ao assistir por Amigos.
    assert.deepEqual((await hub.friends(bruno)).friends.find(friend => friend.id === ana).live.destination, destination);
    assert.equal((await hub.friends(carla)).friends.find(friend => friend.id === ana).live, null);
    assert.equal((await hub.friends(carla)).directSessions.length, 0);
    const d = (await hub.changeDirectory(ana, "create", "", "Comum")).snapshot.destination;
    const invite = await hub.createInvite(ana, d.serverId, d.channelId); await hub.redeemInvite(carla, "join", invite.code);
    await assert.rejects(hub.canWatch(carla, ana), failure("sessao_privada_encerrada"));
    await assert.rejects(hub.canWatch(carla, ana, destination), failure("sessao_privada_encerrada"));
    assert.equal((await hub.friends(carla)).servers[0].channels[0].live.length, 0);
    await hub.declineDirect(bruno, sessionId);
    assert.equal((await hub.friends(bruno)).directSessions[0].declined, true);
    await hub.removeFriend(ana, bruno);
    await assert.rejects(hub.resolveShare(ana, destination), failure("sessao_privada_encerrada"));
    await assert.rejects(hub.canWatch(bruno, ana, destination), failure("sessao_privada_encerrada"));
    assert.equal(f.db.prepare("SELECT cleanup FROM direct_sessions WHERE id=?").get(sessionId).cleanup, 1);
    assert.equal((await hub.friends(carla)).servers.length, 1);
  } finally { f.db.close(); }
});

test("destino ausente falha sem criar servidor e cliente antigo recebe atualização explícita", async () => {
  const f = database();
  try {
    const hub = f.open(), uid = await oauth(hub, "ana");
    await assert.rejects(hub.resolveShare(uid), failure("destino_obrigatorio"));
    const response = await api(f, uid, "POST", "/api/share/start", {});
    assert.equal(response.status, 409); assert.equal((await response.json()).error, "destino_obrigatorio");
    assert.equal(await hub.setLive(uid, { since: 1, viewers: 0, title: null }), false);
    assert.equal((await hub.friends(uid)).servers.length, 0);
    assert.equal((await api(f, uid, "POST", "/api/invites/redeem", {code:"ABCD-EFGH"})).status, 400);
  } finally { f.db.close(); }
});

test("reconexão permite 29 segundos, expira aos 30 e nunca revive geração antiga", async () => {
  const f = database(), originalNow = Date.now;
  let time = originalNow(); Date.now = () => time;
  try {
    const hub = f.open(), ana = await oauth(hub, "ana"), bruno = await oauth(hub, "bruno");
    await hub.requestFriend(ana, "bruno"); await hub.answerRequest(bruno, ana, true);
    online(f, ana); const socket = online(f, bruno);
    const {sessionId} = await hub.startDirect(ana, bruno), target = {kind:"direct",sessionId};
    socket.close(); hub.direct.presence(bruno); time += 29000;
    await hub.canWatch(bruno, ana, target);
    await assert.rejects(hub.resolveShare(ana, target, true), failure("amigo_offline"));
    online(f, bruno); hub.direct.presence(bruno); time += 2000;
    await hub.canWatch(bruno, ana, target);
    f.sockets.filter(socket => socket.tag === `u:${bruno}`).forEach(socket => socket.close());
    hub.direct.presence(bruno); time += 30000;
    await assert.rejects(hub.canWatch(bruno, ana, target), failure("sessao_privada_encerrada"));
    online(f, bruno); hub.direct.presence(bruno);
    const next = await hub.startDirect(ana, bruno); assert.notEqual(next.sessionId, sessionId);
    await assert.rejects(hub.canWatch(bruno, ana, target), failure("sessao_privada_encerrada"));
  } finally { Date.now = originalNow; f.db.close(); }
});


test("matriz dono/admin/membro, transferência explícita e revogação de convites", async () => {
  const f = database();
  try {
    const hub=f.open(), owner=await oauth(hub,"dono"), admin=await oauth(hub,"admin_user"), member=await oauth(hub,"membro"), otherAdmin=await oauth(hub,"admin_dois");
    const d=(await hub.changeDirectory(owner,"create","","Squad")).snapshot.destination;
    const invite=await hub.createInvite(owner,d.serverId,d.channelId);
    for(const uid of [admin,member,otherAdmin])await hub.redeemInvite(uid,"join",invite.code);
    await hub.changeDirectory(owner,"role",d.serverId,"admin",admin);await hub.changeDirectory(owner,"role",d.serverId,"admin",otherAdmin);
    await assert.rejects(hub.changeDirectory(admin,"rename",d.serverId,"Outro"),failure("sem_permissao"));
    await assert.rejects(hub.changeDirectory(admin,"role",d.serverId,"member",otherAdmin),failure("sem_permissao"));
    await assert.rejects(hub.changeDirectory(admin,"kick",d.serverId,undefined,otherAdmin),failure("sem_permissao"));
    await assert.rejects(hub.changeDirectory(member,"channel_create",d.serverId,"Canal"),failure("sem_permissao"));
    const memberInvite=await hub.createInvite(member,d.serverId);
    assert.equal(memberInvite.destination.serverId,d.serverId);
    await assert.rejects(hub.listInvites(member,d.serverId),failure("sem_permissao"));
    await assert.rejects(hub.revokeInvite(member,invite.code),failure("sem_permissao"));
    await hub.revokeInvite(member,memberInvite.code);
    await assert.rejects(hub.createInvite(await oauth(hub,"de_fora"),d.serverId),failure("sem_acesso_servidor"));
    await hub.changeDirectory(admin,"channel_create",d.serverId,"Canal");
    await hub.changeDirectory(admin,"kick",d.serverId,undefined,member);
    assert.equal((await hub.friends(member)).servers.length,0);
    await hub.revokeInvite(admin,invite.code);
    await assert.rejects(hub.redeemInvite(member,"revoked",invite.code),failure("convite_revogado"));
    await assert.rejects(hub.changeDirectory(owner,"leave",d.serverId),failure("transfira_propriedade"));
    await assert.rejects(hub.changeDirectory(admin,"transfer",d.serverId,undefined,otherAdmin),failure("sem_permissao"));
    await hub.changeDirectory(owner,"transfer",d.serverId,undefined,admin);
    assert.equal((await hub.friends(admin)).servers[0].role,"owner");
    await hub.changeDirectory(owner,"leave",d.serverId);
    await hub.changeDirectory(admin,"remove",d.serverId);
    assert.equal((await hub.friends(otherAdmin)).servers.length,0);
  }finally{f.db.close();}
});

test("admin promove membro comum sem poder rebaixar, mexer em admin, no dono ou em si", async () => {
  const f = database();
  try {
    const hub = f.open();
    const owner = await oauth(hub, "papel_dono"), admin = await oauth(hub, "papel_admin"), member = await oauth(hub, "papel_membro"), otherAdmin = await oauth(hub, "papel_admin2"), outsider = await oauth(hub, "papel_membro2");
    const d = (await hub.changeDirectory(owner, "create", "", "Papéis")).snapshot.destination;
    const invite = await hub.createInvite(owner, d.serverId, d.channelId);
    for (const uid of [admin, member, otherAdmin, outsider]) await hub.redeemInvite(uid, "join", invite.code);
    await hub.changeDirectory(owner, "role", d.serverId, "admin", admin);
    await hub.changeDirectory(owner, "role", d.serverId, "admin", otherAdmin);
    await assert.rejects(hub.changeDirectory(member, "role", d.serverId, "admin", outsider), failure("sem_permissao"));
    await hub.changeDirectory(admin, "role", d.serverId, "admin", member);
    assert.equal((await hub.friends(member)).servers.find(server => server.id === d.serverId)?.role, "admin");
    await assert.rejects(hub.changeDirectory(admin, "role", d.serverId, "member", member), failure("sem_permissao"));
    await assert.rejects(hub.changeDirectory(admin, "role", d.serverId, "member", otherAdmin), failure("sem_permissao"));
    await assert.rejects(hub.changeDirectory(admin, "role", d.serverId, "member", admin), failure("sem_permissao"));
    await assert.rejects(hub.changeDirectory(admin, "role", d.serverId, "member", owner), error => error?.code === "sem_permissao" || error?.code === "dono_servidor");
    await hub.changeDirectory(owner, "role", d.serverId, "member", otherAdmin);
    assert.equal((await hub.friends(otherAdmin)).servers.find(server => server.id === d.serverId)?.role, "member");
  } finally { f.db.close(); }
});

test("convites ativos do servidor informam quem criou, sem expor dados extras", async () => {
  const f = database();
  try {
    const hub = f.open();
    const owner = await oauth(hub, "autor_dono"), admin = await oauth(hub, "autor_admin"), member = await oauth(hub, "autor_membro");
    const d = (await hub.changeDirectory(owner, "create", "", "Squad")).snapshot.destination;
    const first = await hub.createInvite(owner, d.serverId, d.channelId);
    for (const uid of [admin, member]) await hub.redeemInvite(uid, "join", first.code);
    await hub.changeDirectory(owner, "role", d.serverId, "admin", admin);
    f.db.prepare("UPDATE users SET avatar=? WHERE id=?").run("https://cdn.discordapp.com/avatars/1/a.png", owner);
    f.db.prepare("UPDATE users SET avatar=? WHERE id=?").run("http://insegura.example/a.png", admin);
    const byAdmin = await hub.createInvite(admin, d.serverId, d.channelId);
    const byMember = await hub.createInvite(member, d.serverId, d.channelId);
    f.db.prepare("INSERT INTO invites (code,user_id,expires,max_uses,uses,server_id,channel_id,kind) VALUES (?,?,?,?,0,?,?,'server')").run("LEGA-CY01", "u_inexistente", 1, 5, d.serverId, d.channelId);
    const personal = await hub.createInvite(owner, undefined, undefined, "personal");
    const forAdmin = await (await api(f, admin, "GET", `/api/servers/${d.serverId}/invites`)).json();
    const forOwner = await hub.listInvites(owner, d.serverId);
    assert.deepEqual(forAdmin, JSON.parse(JSON.stringify(forOwner)));
    const byCode = Object.fromEntries(forOwner.map(row => [row.code, row]));
    assert.deepEqual(Object.keys(byCode[first.code]).sort(), ["code", "creator", "expires", "kind", "max_uses", "revoked", "uses"]);
    assert.deepEqual(Object.keys(byCode[first.code].creator).sort(), ["avatar", "displayName", "id"]);
    assert.equal(byCode[first.code].creator.id, owner);
    assert.equal(byCode[first.code].creator.avatar, "https://cdn.discordapp.com/avatars/1/a.png?size=128");
    assert.equal(byCode[byAdmin.code].creator.id, admin);
    assert.equal(byCode[byAdmin.code].creator.avatar, null);
    assert.equal(byCode[byMember.code].creator.id, member);
    assert.equal(byCode["LEGA-CY01"].creator, null);
    assert.equal(byCode["LEGA-CY01"].expires, 1);
    assert(!byCode[personal.code]);
    assert.deepEqual(forOwner.map(row => row.expires), [...forOwner.map(row => row.expires)].sort((x, y) => y - x));
    assert.equal((await api(f, member, "GET", `/api/servers/${d.serverId}/invites`)).status, 403);
    const own = await hub.listInvites(owner);
    assert.deepEqual(own.map(row => row.code), [personal.code]);
    assert(!("creator" in own[0]));
  } finally { f.db.close(); }
});

test("prévia de convite de servidor informa membros e lives ativas", async () => {
  const f = database();
  try {
    const hub = f.open();
    const alice = await oauth(hub, "preview_alice");
    const made = await hub.changeDirectory(alice, "create", "", "Squad");
    const d = made.snapshot.destination;
    const invite = await hub.createInvite(alice, d.serverId, d.channelId);
    await oauth(hub, "preview_bob", invite.code);
    await hub.setLive(alice, { channelId: d.channelId, since: 1, viewers: 0, title: "Jogo" });
    const preview = await hub.previewInvite("preview-counts", invite.code);
    assert.equal(preview.server.memberCount, 2);
    assert.equal(preview.server.liveCount, 1);
  } finally { f.db.close(); }
});

test("convites de servidor aceitam prazo e limite, mantêm padrões e recusam opções em convite pessoal", async () => {
  const f = database(), originalNow = Date.now;
  let time = originalNow(); Date.now = () => time;
  try {
    const hub = f.open();
    const owner = await oauth(hub, "dono_prazo");
    const bob = await oauth(hub, "bob_prazo");
    const carol = await oauth(hub, "carol_prazo");
    const dave = await oauth(hub, "dave_prazo");
    const made = await hub.changeDirectory(owner, "create", "", "Prazo");
    const d = made.snapshot.destination;
    const t0 = Math.floor(time / 1000);

    const defA = await api(f, owner, "POST", "/api/invites", { serverId: d.serverId, channelId: d.channelId });
    assert.equal(defA.status, 200);
    const bodyDefA = await defA.json();
    assert.equal(bodyDefA.maxUses, 5);
    assert.equal(bodyDefA.expiresAt, t0 + 7 * 86400);
    await hub.redeemInvite(dave, "join_dave", bodyDefA.code);

    const defB = await api(f, owner, "POST", `/api/servers/${d.serverId}/invites`, { channelId: d.channelId });
    assert.equal(defB.status, 200);
    const bodyDefB = await defB.json();
    assert.equal(bodyDefB.maxUses, 5);
    assert.equal(bodyDefB.expiresAt, t0 + 7 * 86400);

    const oneUseRes = await api(f, owner, "POST", "/api/invites", { serverId: d.serverId, channelId: d.channelId, expiresInDays: 1, maxUses: 1 });
    assert.equal(oneUseRes.status, 200);
    const oneUse = await oneUseRes.json();
    assert.equal(oneUse.maxUses, 1);
    assert.equal(oneUse.expiresAt, t0 + 86400);
    const prevOne = await hub.previewInvite("p1", oneUse.code);
    assert.equal(prevOne.maxUses, 1);
    assert.equal(prevOne.expiresAt, t0 + 86400);
    await hub.redeemInvite(bob, "r1", oneUse.code);
    await assert.rejects(hub.previewInvite("p2", oneUse.code), failure("convite_esgotado"));
    await assert.rejects(hub.redeemInvite(carol, "r2", oneUse.code), failure("convite_esgotado"));

    const oneDayRes = await api(f, owner, "POST", `/api/servers/${d.serverId}/invites`, { channelId: d.channelId, expiresInDays: 1, maxUses: 3 });
    assert.equal(oneDayRes.status, 200);
    const oneDay = await oneDayRes.json();
    assert.equal(oneDay.maxUses, 3);
    assert.equal(oneDay.expiresAt, t0 + 86400);

    const threeDayRes = await api(f, owner, "POST", `/api/servers/${d.serverId}/invites`, { channelId: d.channelId, expiresInDays: 3, maxUses: 2 });
    assert.equal(threeDayRes.status, 200);
    const threeDay = await threeDayRes.json();
    assert.equal(threeDay.maxUses, 2);
    assert.equal(threeDay.expiresAt, t0 + 3 * 86400);

    const tenRes = await api(f, owner, "POST", `/api/servers/${d.serverId}/invites`, { channelId: d.channelId, maxUses: 10 });
    assert.equal(tenRes.status, 200);
    assert.equal((await tenRes.json()).maxUses, 10);

    const badDays = [{ expiresInDays: 0 }, { expiresInDays: 8 }, { expiresInDays: 1.5 }, { expiresInDays: "3" }, { expiresInDays: null }, { expiresInDays: true }];
    const badUses = [{ maxUses: 0 }, { maxUses: 11 }, { maxUses: 2.5 }, { maxUses: "2" }, { maxUses: null }, { maxUses: false }];
    for (const bad of badDays) {
      const r1 = await api(f, owner, "POST", "/api/invites", { serverId: d.serverId, channelId: d.channelId, ...bad });
      assert.equal(r1.status, 400);
      assert.equal((await r1.json()).error, "corpo_invalido");
      const r2 = await api(f, bob, "POST", `/api/servers/${d.serverId}/invites`, { channelId: d.channelId, ...bad });
      assert.equal(r2.status, 400);
      assert.equal((await r2.json()).error, "corpo_invalido");
    }
    for (const bad of badUses) {
      const r1 = await api(f, dave, "POST", "/api/invites", { serverId: d.serverId, channelId: d.channelId, ...bad });
      assert.equal(r1.status, 400);
      assert.equal((await r1.json()).error, "corpo_invalido");
      const r2 = await api(f, bob, "POST", `/api/servers/${d.serverId}/invites`, { channelId: d.channelId, ...bad });
      assert.equal(r2.status, 400);
      assert.equal((await r2.json()).error, "corpo_invalido");
    }

    const personalOk = await api(f, owner, "POST", "/api/invites", { kind: "personal" });
    assert.equal(personalOk.status, 200);
    const personalBody = await personalOk.json();
    assert.equal(personalBody.kind, "personal");
    assert.equal(personalBody.maxUses, 1);
    assert.equal(personalBody.expiresAt, t0 + 7 * 86400);
    for (const badPersonal of [{ expiresInDays: 7 }, { maxUses: 1 }, { expiresInDays: 1, maxUses: 5 }]) {
      const r = await api(f, owner, "POST", "/api/invites", { kind: "personal", ...badPersonal });
      assert.equal(r.status, 400);
      assert.equal((await r.json()).error, "corpo_invalido");
    }

    time += 86400 * 1000;
    await assert.rejects(hub.previewInvite("exp1", oneDay.code), failure("convite_expirado"));
    await assert.rejects(hub.redeemInvite(carol, "exp2", oneDay.code), failure("convite_expirado"));
    assert.equal((await hub.previewInvite("ok3", threeDay.code)).maxUses, 2);
    time += 2 * 86400 * 1000;
    await assert.rejects(hub.previewInvite("exp3", threeDay.code), failure("convite_expirado"));
    await assert.rejects(hub.redeemInvite(carol, "exp4", threeDay.code), failure("convite_expirado"));
  } finally { Date.now = originalNow; f.db.close(); }
});

test("desfazer revogação exige token e ator da revogação atual e restaura o mesmo convite", async () => {
  const f = database(), originalNow = Date.now;
  let time = originalNow(); Date.now = () => time;
  try {
    const hub = f.open();
    const owner = await oauth(hub, "undo_owner"), admin = await oauth(hub, "undo_admin"), member = await oauth(hub, "undo_member"), guest = await oauth(hub, "undo_guest");
    const d = (await hub.changeDirectory(owner, "create", "", "Undo")).snapshot.destination;
    const t0 = Math.floor(time / 1000);
    const invite = await hub.createInvite(owner, d.serverId, d.channelId);
    for (const uid of [admin, member]) await hub.redeemInvite(uid, "join", invite.code);
    await hub.changeDirectory(owner, "role", d.serverId, "admin", admin);
    const before = f.db.prepare("SELECT expires,max_uses,uses FROM invites WHERE code=?").get(invite.code);

    // DELETE ativo revoga na hora, grava ator e devolve o token de Desfazer.
    const revoked = await api(f, owner, "DELETE", `/api/invites/${invite.code}`);
    assert.equal(revoked.status, 200);
    const revokedBody = await revoked.json();
    assert.equal(revokedBody.ok, true);
    assert.equal(typeof revokedBody.undoToken, "string");
    const stored = f.db.prepare("SELECT revoked,revoke_token,revoked_by FROM invites WHERE code=?").get(invite.code);
    assert.equal(stored.revoked, 1);
    assert.equal(stored.revoke_token, revokedBody.undoToken);
    assert.equal(stored.revoked_by, owner);

    // Enquanto revogado, recusa prévia e resgate até a restauração confirmada.
    await assert.rejects(hub.previewInvite("undo_p1", invite.code), failure("convite_revogado"));
    await assert.rejects(hub.redeemInvite(guest, "undo_r1", invite.code), failure("convite_revogado"));

    // Outro ator, token errado e corpo sem token falham sem reativar.
    await assert.rejects(hub.restoreInvite(admin, invite.code, revokedBody.undoToken), failure("desfazer_invalido"));
    await assert.rejects(hub.restoreInvite(owner, invite.code, crypto.randomUUID()), failure("desfazer_invalido"));
    const noToken = await api(f, owner, "POST", `/api/invites/${invite.code}/restore`, {});
    assert.equal(noToken.status, 400);
    assert.equal(f.db.prepare("SELECT revoked FROM invites WHERE code=?").get(invite.code).revoked, 1);

    // A restauração confirmada devolve o mesmo código, usos e prazo, limpando token e ator.
    const restored = await api(f, owner, "POST", `/api/invites/${invite.code}/restore`, { undoToken: revokedBody.undoToken });
    assert.equal(restored.status, 200);
    assert.deepEqual(await restored.json(), { ok: true });
    const after = f.db.prepare("SELECT expires,max_uses,uses,revoked,revoke_token,revoked_by FROM invites WHERE code=?").get(invite.code);
    assert.equal(after.expires, before.expires);
    assert.equal(after.max_uses, before.max_uses);
    assert.equal(after.uses, before.uses);
    assert.equal(after.revoked, 0);
    assert.equal(after.revoke_token, null);
    assert.equal(after.revoked_by, null);
    await assert.rejects(hub.restoreInvite(owner, invite.code, revokedBody.undoToken), failure("convite_nao_revogado"));

    // Revogação de outra pessoa e permissão atual: admin rebaixado não restaura.
    const byAdmin = await hub.createInvite(admin, d.serverId, d.channelId);
    const adminToken = (await hub.revokeInvite(admin, byAdmin.code)).undoToken;
    await hub.changeDirectory(owner, "role", d.serverId, "member", admin);
    await assert.rejects(hub.restoreInvite(admin, byAdmin.code, adminToken), failure("sem_permissao"));
    await assert.rejects(hub.restoreInvite(owner, byAdmin.code, adminToken), failure("desfazer_invalido"));

    // Revogar de novo gera outro token; DELETE em convite já revogado invalida o anterior e não concede Desfazer.
    const againBody = await (await api(f, owner, "DELETE", `/api/invites/${invite.code}`)).json();
    assert.equal(typeof againBody.undoToken, "string");
    const second = await api(f, owner, "DELETE", `/api/invites/${invite.code}`);
    assert.equal(second.status, 200);
    assert.deepEqual(await second.json(), { ok: true });
    await assert.rejects(hub.restoreInvite(owner, invite.code, againBody.undoToken), failure("desfazer_invalido"));
    await assert.rejects(hub.restoreInvite(owner, invite.code, revokedBody.undoToken), failure("desfazer_invalido"));

    // Convite esgotado, expirado e legado não voltam; convite pessoal volta só para o criador.
    const oneUse = await hub.createInvite(owner, d.serverId, d.channelId, "server", { maxUses: 1 });
    await hub.redeemInvite(guest, "undo_r2", oneUse.code);
    const oneToken = (await hub.revokeInvite(owner, oneUse.code)).undoToken;
    await assert.rejects(hub.restoreInvite(owner, oneUse.code, oneToken), failure("convite_esgotado"));
    const expiring = await hub.createInvite(owner, d.serverId, d.channelId);
    const expiringToken = (await hub.revokeInvite(owner, expiring.code)).undoToken;
    f.db.prepare("UPDATE invites SET expires=? WHERE code=?").run(t0 - 1, expiring.code);
    await assert.rejects(hub.restoreInvite(owner, expiring.code, expiringToken), failure("convite_expirado"));
    f.db.prepare("INSERT INTO invites (code,user_id,expires,max_uses,uses,server_id,channel_id,kind) VALUES (?,?,?,?,0,NULL,?,'server')").run("LEGA-UNDO", owner, t0 + 86400, 5, d.channelId);
    const legacyToken = (await hub.revokeInvite(owner, "LEGA-UNDO")).undoToken;
    await assert.rejects(hub.restoreInvite(owner, "LEGA-UNDO", legacyToken), failure("convite_invalido"));
    // Revogação antiga, sem token gravado, continua revogada e sem Desfazer.
    f.db.prepare("INSERT INTO invites (code,user_id,expires,max_uses,uses,server_id,channel_id,kind,revoked) VALUES (?,?,?,?,0,?,?,'server',1)").run("OLDR-EVOK", owner, t0 + 86400, 5, d.serverId, d.channelId);
    await assert.rejects(hub.restoreInvite(owner, "OLDR-EVOK", crypto.randomUUID()), failure("desfazer_invalido"));
    assert.equal(f.db.prepare("SELECT revoked FROM invites WHERE code=?").get("OLDR-EVOK").revoked, 1);
    const personal = await hub.createInvite(owner, undefined, undefined, "personal");
    const personalToken = (await hub.revokeInvite(owner, personal.code)).undoToken;
    await assert.rejects(hub.restoreInvite(admin, personal.code, personalToken), failure("desfazer_invalido"));
    await hub.restoreInvite(owner, personal.code, personalToken);
    assert.equal(f.db.prepare("SELECT revoked,revoke_token FROM invites WHERE code=?").get(personal.code).revoked, 0);

    // Teto de 10 ativos por criador também vale ao restaurar.
    const quota = await oauth(hub, "undo_quota");
    const dq = (await hub.changeDirectory(quota, "create", "", "Quota")).snapshot.destination;
    const many = [];
    for (let i = 0; i < 10; i++) many.push(await hub.createInvite(quota, dq.serverId, dq.channelId));
    const quotaToken = (await hub.revokeInvite(quota, many[0].code)).undoToken;
    await hub.createInvite(quota, dq.serverId, dq.channelId);
    await assert.rejects(hub.restoreInvite(quota, many[0].code, quotaToken), failure("limite_convites"));
  } finally { Date.now = originalNow; f.db.close(); }
});

test("convite direto de servidor chega offline, exige amizade e só o destinatário aceita", async () => {
  const f = database();
  try {
    let hub = f.open();
    const ana = await oauth(hub, "ana"), bia = await oauth(hub, "bia"), carol = await oauth(hub, "carol");
    const { serverId } = (await hub.changeDirectory(ana, "create", "", "Clube")).snapshot.destination;
    const path = "/api/friends/server-invites";
    const send = () => api(f, ana, "POST", path, { friendId: bia, serverId });
    await hub.requestFriend(ana, "bia");
    assert.equal((await send()).status, 403);
    await hub.answerRequest(bia, ana, true);
    await assert.rejects(hub.inviteFriend(bia, ana, serverId), failure("sem_acesso_servidor"));
    const sent = await (await send()).json();
    const [invite] = sent.serverInvites;
    assert.equal(invite.incoming, false);
    assert.equal(invite.friendId, bia);
    assert.deepEqual((await (await send()).json()).serverInvites, [invite]);
    assert.deepEqual((await hub.friends(carol)).serverInvites, []);
    assert.deepEqual(await hub.listInvites(ana, serverId), []);
    hub = f.open();
    const before = await hub.friends(bia);
    assert.equal(before.servers.length, 0);
    assert.deepEqual(before.serverInvites, [{ ...invite, incoming: true, friendId: ana }]);
    const answer = (uid, action) => api(f, uid, "POST", path + "/answer", { id: invite.id, action });
    for (const [uid, action] of [[carol,"accept"], [ana,"accept"], [bia,"cancel"], [ana,"decline"]]) {
      assert.equal((await answer(uid, action)).status, 404);
    }
    const joined = await (await answer(bia, "accept")).json();
    assert.equal(joined.destination.serverId, serverId);
    assert.equal(joined.servers[0].role, "member");
    assert.deepEqual(joined.serverInvites, []);
    assert.deepEqual((await hub.friends(ana)).serverInvites, []);
    assert.equal((await answer(bia, "accept")).status, 404);
    assert.equal((await send()).status, 409);
  } finally { f.db.close(); }
});

test("convite de servidor atualiza por socket e não sobrevive a cancelamento, recusa, expiração, saída ou desfazer amizade", async () => {
  const f = database();
  try {
    const hub = f.open(), ana = await oauth(hub,"ana"), bia = await oauth(hub,"bia"), carol = await oauth(hub,"carol");
    const { serverId } = (await hub.changeDirectory(carol, "create", "", "Grupo")).snapshot.destination;
    await hub.redeemInvite(ana, "test", (await hub.createInvite(carol,serverId)).code);
    await hub.requestFriend(ana, "bia");
    await hub.answerRequest(bia, ana, true);
    const messages = [];
    online(f,bia).send = msg => messages.push(JSON.parse(msg));
    const send = async () => (await hub.inviteFriend(ana, bia, serverId)).serverInvites[0].id;
    const stale = async id => {
      assert.deepEqual((await hub.friends(bia)).serverInvites, []);
      await assert.rejects(hub.answerServerInvite(bia, id, "accept"), failure("convite_indisponivel"));
    };
    let id = await send();
    assert.equal(messages.at(-1).serverInvites[0].serverName, "Grupo");
    await hub.answerServerInvite(ana,id,"cancel");
    assert.deepEqual(messages.at(-1).serverInvites, []);
    await stale(id);
    id = await send();
    await hub.answerServerInvite(bia,id,"decline");
    await stale(id);
    id = await send();
    f.db.prepare("UPDATE friend_server_invites SET expires = 0 WHERE id = ?").run(id);
    await stale(id);
    id = await send();
    await hub.removeFriend(ana, bia);
    await hub.requestFriend(bia, "ana");
    await hub.answerRequest(ana, bia, true);
    await stale(id);
    id = await send();
    await hub.changeDirectory(ana,"leave",serverId);
    assert.deepEqual(messages.at(-1).serverInvites, []);
    await stale(id);
  } finally { f.db.close(); }
});

test("entrada por link resolve convites de amigos e um convite antigo nunca permite reentrar", async () => {
  const f = database();
  try {
    const hub = f.open(), ana = await oauth(hub, "ana"), bia = await oauth(hub, "bia");
    await hub.requestFriend(ana, "bia");
    await hub.answerRequest(bia, ana, true);
    const { serverId } = (await hub.changeDirectory(ana, "create", "", "Grupo")).snapshot.destination;
    const old = (await hub.inviteFriend(ana,bia,serverId)).serverInvites[0];
    await hub.changeDirectory(ana,"rename",serverId,"Grupo novo");
    assert.equal((await hub.friends(bia)).serverInvites[0].serverName, "Grupo novo");
    const link = await hub.createInvite(ana,serverId);
    const joined = await hub.redeemInvite(bia,"fixture",link.code);
    assert.deepEqual(joined.serverInvites, []);
    await hub.changeDirectory(bia,"leave",serverId);
    await assert.rejects(hub.answerServerInvite(bia,old.id,"accept"), failure("convite_indisponivel"));
    await hub.inviteFriend(ana,bia,serverId);
    await hub.changeDirectory(ana,"remove",serverId);
    assert.deepEqual((await hub.friends(bia)).serverInvites, []);
    assert.equal(f.db.prepare("SELECT COUNT(*) AS n FROM friend_server_invites").get().n, 0);
  } finally { f.db.close(); }
});
