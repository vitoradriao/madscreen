import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { build } from "esbuild";

const bundle = await build({
  stdin: {
    contents: 'export { StreamDO, HubDO, default as worker } from "./src/index.ts"; export { signSession } from "./src/auth.ts";',
    resolveDir: process.cwd(),
  },
  bundle: true,
  write: false,
  format: "esm",
  platform: "node",
  plugins: [{
    name: "do-runtime",
    setup(builder) {
      builder.onResolve({ filter: /^cloudflare:workers$/ }, () => ({ path: "runtime", namespace: "test" }));
      builder.onResolve({ filter: /^\.\/web\.generated$/ }, () =>
        existsSync(resolve(process.cwd(), "src/web.generated.ts")) ? undefined : { path: "web-generated", namespace: "test" },
      );
      builder.onLoad({ filter: /^runtime$/, namespace: "test" }, () => ({
        contents: "export class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }",
      }));
      builder.onLoad({ filter: /^web-generated$/, namespace: "test" }, () => ({
        contents: 'export const webAssets = { csp: "", pages: {}, assets: {} };',
      }));
    },
  }],
});

const { StreamDO, HubDO, worker, signSession } = await import(
  `data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString("base64")}`
);

globalThis.WebSocketRequestResponsePair = class {};
WebSocket.READY_STATE_OPEN = WebSocket.OPEN;

function makeWebSocketPairClass() {
  return class MockWebSocketPair {
    constructor() {
      const makeSocket = (peerRef) => ({
        readyState: WebSocket.OPEN,
        sent: [],
        closed: null,
        send(text) {
          this.sent.push(text);
          peerRef.current?.messages?.push(text);
        },
        close(code = 1000, reason = "") {
          this.readyState = WebSocket.CLOSED;
          this.closed = { code, reason };
        },
      });
      const clientRef = { current: null };
      const server = makeSocket(clientRef);
      const client = {
        messages: [],
        closed: null,
        close(code = 1000, reason = "") {
          server.close(code, reason);
          this.closed = { code, reason };
        },
      };
      clientRef.current = client;
      this[0] = client;
      this[1] = server;
    }
  };
}

function makeDatabase(options = {}) {
  const db = new DatabaseSync(":memory:");
  let transactionId = 0;
  let alarm = null;
  const sockets = [];
  const tagsMap = new Map();
  let alarmHook = options.onSetAlarm ?? null;

  const storage = {
    getAlarm: async () => alarm,
    setAlarm: async (value) => {
      alarm = value;
      if (alarmHook) await alarmHook(value);
    },
    sql: {
      exec(query, ...args) {
        let rows = [];
        if (!args.length && query.trim().split(";").filter((part) => part.trim()).length > 1) {
          db.exec(query);
        } else {
          rows = db.prepare(query).all(...args);
        }
        return {
          toArray: () => rows,
          one: () => {
            assert.equal(rows.length, 1);
            return rows[0];
          },
          [Symbol.iterator]: () => rows[Symbol.iterator](),
        };
      },
    },
    transactionSync(operation) {
      const name = `tx_${++transactionId}`;
      db.exec(`SAVEPOINT ${name}`);
      try {
        const result = operation();
        db.exec(`RELEASE ${name}`);
        return result;
      } catch (error) {
        db.exec(`ROLLBACK TO ${name}; RELEASE ${name}`);
        throw error;
      }
    },
  };

  const ctx = {
    storage,
    setWebSocketAutoResponse() {},
    blockConcurrencyWhile: (operation) => operation(),
    acceptWebSocket(ws, tags = []) {
      sockets.push(ws);
      tagsMap.set(ws, tags);
    },
    getWebSockets(tag) {
      const active = sockets.filter((ws) => ws.readyState === WebSocket.OPEN);
      if (!tag) return active;
      return active.filter((ws) => tagsMap.get(ws)?.includes(tag));
    },
    getTags(ws) {
      return tagsMap.get(ws) ?? [];
    },
  };

  return {
    db,
    ctx,
    sockets,
    setAlarmHook(fn) {
      alarmHook = fn;
    },
    resetAlarm() {
      alarm = null;
    },
  };
}

async function withFixture(run) {
  const OriginalResponse = globalThis.Response;
  const OriginalWebSocketPair = globalThis.WebSocketPair;
  const originalFetch = globalThis.fetch;

  globalThis.WebSocketPair = makeWebSocketPairClass();
  globalThis.Response = class extends OriginalResponse {
    constructor(body, init) {
      if (init?.status === 101) {
        super(null, { status: 200, headers: init.headers });
        Object.defineProperty(this, "status", { value: 101 });
        Object.defineProperty(this, "webSocket", { value: init.webSocket });
        return;
      }
      super(body, init);
    }
  };
  globalThis.fetch = async (input) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith("https://livekit.example/twirp/livekit.RoomService/")) {
      return new OriginalResponse(JSON.stringify({}), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    throw new Error(`Unexpected network access: ${url}`);
  };

  const hubDb = makeDatabase();
  const streamDbs = new Map();
  const streams = new Map();
  let hub;
  let resolvePublishedHook = null;

  const env = {
    SESSION_SECRET: "local-stream-privacy-secret",
    SFU_PROVIDER: "livekit",
    LIVEKIT_URL: "wss://livekit.example",
    LIVEKIT_API_KEY: "test-key",
    LIVEKIT_API_SECRET: "lk-test-secret",
    HUB: {
      idFromName: (name) => name,
      get: () => ({
        assertSession: (...args) => hub.assertSession(...args),
        resolveShare: (...args) => hub.resolveShare(...args),
        canWatch: (...args) => hub.canWatch(...args),
        setLive: (...args) => hub.setLive(...args),
        recordMediaUsage: (...args) => hub.recordMediaUsage(...args),
        recordSfuOutcome: (...args) => hub.recordSfuOutcome(...args),
        selectSfu: (...args) => hub.selectSfu(...args),
        async resolvePublished(...args) {
          if (resolvePublishedHook) await resolvePublishedHook(...args);
          return hub.resolvePublished(...args);
        },
      }),
    },
    STREAM: {
      idFromName: (uid) => uid,
      get: (uid) => {
        if (!streams.has(uid)) {
          const store = makeDatabase();
          streamDbs.set(uid, store);
          streams.set(uid, new StreamDO(store.ctx, env));
        }
        return streams.get(uid);
      },
    },
  };
  hub = new HubDO(hubDb.ctx, env);

  async function oauth(name) {
    const challenge = `ch-${name}`;
    const state = await hub.oauthBegin("discord", challenge, null);
    await hub.oauthFinish(state, "discord", {
      sub: `sub-${name}`,
      username: name,
      displayName: name,
      avatar: null,
    });
    return hub.exchange(challenge);
  }

  const ownerUid = await oauth("ana");
  const viewerUid = await oauth("bob");
  const outsiderUid = await oauth("eve");
  const created = await hub.changeDirectory(ownerUid, "create", "", "Sala QA");
  const channelId = created.snapshot.destination.channelId;
  const invite = await hub.createInvite(ownerUid, created.snapshot.destination.serverId, channelId);
  await hub.redeemInvite(viewerUid, "local", invite.code);

  const api = async (uid, method, path, body, extraHeaders = {}) => {
    const { token } = await signSession(uid, env.SESSION_SECRET);
    const headers = {
      Authorization: `Bearer ${token}`,
      ...extraHeaders,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    };
    return worker.fetch(
      new Request(`https://fixture.example${path}`, {
        method,
        headers,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
      env,
    );
  };

  const connectWs = async (uid, owner = ownerUid) => {
    const { token } = await signSession(uid, env.SESSION_SECRET);
    const response = await worker.fetch(
      new Request(`https://fixture.example/api/stream/ws?owner=${owner}`, {
        method: "GET",
        headers: {
          Upgrade: "websocket",
          "Sec-WebSocket-Protocol": `ms.${token}`,
        },
      }),
      env,
    );
    assert.equal(response.status, 101);
    const client = response.webSocket;
    let cursor = 0;
    return {
      client,
      allEvents: () => client.messages.map((text) => JSON.parse(text)),
      drainEvents: () => {
        const next = client.messages.slice(cursor).map((text) => JSON.parse(text));
        cursor = client.messages.length;
        return next;
      },
    };
  };

  const savedRoomState = (uid = ownerUid) => {
    const row = streamDbs.get(uid)?.db.prepare("SELECT data FROM room_state WHERE id = 1").get();
    return row ? JSON.parse(row.data) : null;
  };

  const reopenStream = (uid = ownerUid) => {
    const store = streamDbs.get(uid);
    const reopened = new StreamDO(store.ctx, env);
    streams.set(uid, reopened);
    return reopened;
  };

  try {
    await run({
      hub,
      env,
      ownerUid,
      viewerUid,
      outsiderUid,
      channelId,
      streamDbs,
      streams,
      api,
      connectWs,
      savedRoomState,
      reopenStream,
      setResolvePublishedHook(fn) {
        resolvePublishedHook = fn;
      },
    });
  } finally {
    await Promise.allSettled([...streams.values()].map((stream) => stream.cleaning));
    await new Promise((resolve) => setTimeout(resolve, 10));
    globalThis.Response = OriginalResponse;
    globalThis.WebSocketPair = OriginalWebSocketPair;
    globalThis.fetch = originalFetch;
    hubDb.db.close();
    for (const store of streamDbs.values()) store.db.close();
  }
}

test("legado sem videoPaused e omissão mantêm false; tipos inválidos retornam 400 sem mutar estado", async () => {
  await withFixture(async ({ ownerUid, viewerUid, channelId, api, connectWs, savedRoomState, reopenStream, streamDbs }) => {
    const start = await api(ownerUid, "POST", "/api/share/start", {
      providers: ["livekit"],
      channelId,
      audioMid: "audio",
    });
    assert.equal(start.status, 200);
    const { generation } = await start.json();
    assert.equal((await (await api(viewerUid, "GET", `/api/stream/status?owner=${ownerUid}`)).json()).videoPaused, false);

    // Simula registro SQLite legado onde `publisher.videoPaused` não existia.
    const legacy = savedRoomState();
    delete legacy.publisher.videoPaused;
    legacy.publisher.lastHeartbeat = 123456;
    streamDbs.get(ownerUid).db
      .prepare("UPDATE room_state SET data = ? WHERE id = 1")
      .run(JSON.stringify(legacy));
    reopenStream();

    const viewerWs = await connectWs(viewerUid);
    const [hello] = viewerWs.drainEvents();
    assert.equal(hello.type, "hello");
    assert.equal(hello.live, true);
    assert.equal(hello.generation, generation);
    assert.equal(hello.videoPaused, false);

    // Omissão não altera estado nem emite video-privacy.
    const omitted = await api(ownerUid, "POST", "/api/share/heartbeat", { generation });
    assert.equal(omitted.status, 200);
    assert.deepEqual(viewerWs.drainEvents(), []);
    assert.equal(savedRoomState().publisher.videoPaused, undefined);

    // Enviar explicitamente false em estado legado também não duplica evento.
    const explicitFalse = await api(ownerUid, "POST", "/api/share/heartbeat", { generation, videoPaused: false });
    assert.equal(explicitFalse.status, 200);
    assert.deepEqual(viewerWs.drainEvents(), []);
    assert.equal(savedRoomState().publisher.videoPaused, false);

    // Tipos inválidos devem retornar 400 invalidBody sem alterar lastHeartbeat nem videoPaused.
    await api(ownerUid, "POST", "/api/share/heartbeat", { generation, videoPaused: true });
    viewerWs.drainEvents();
    const beforeInvalid = savedRoomState();
    for (const bad of ["true", 1, null, {}, []]) {
      const res = await api(ownerUid, "POST", "/api/share/heartbeat", { generation, videoPaused: bad });
      assert.equal(res.status, 400);
      assert.equal((await res.json()).error, "corpo_invalido");
      assert.deepEqual(viewerWs.drainEvents(), []);
      const afterInvalid = savedRoomState();
      assert.equal(afterInvalid.publisher.videoPaused, true);
      assert.equal(afterInvalid.publisher.lastHeartbeat, beforeInvalid.publisher.lastHeartbeat);
    }
  });
});

test("pausa, omissão após pausa, repetição sem duplicata, novo espectador/status e retomada na mesma geração", async () => {
  await withFixture(async ({ ownerUid, viewerUid, channelId, api, connectWs, savedRoomState, reopenStream }) => {
    const start = await api(ownerUid, "POST", "/api/share/start", { providers: ["livekit"], channelId });
    assert.equal(start.status, 200);
    const { generation } = await start.json();

    const hostWs = await connectWs(ownerUid);
    const viewerWs = await connectWs(viewerUid);
    hostWs.drainEvents();
    viewerWs.drainEvents();

    // Pausa real -> persiste, emite video-privacy com mesma geração e sem reemitir live.
    const pause = await api(ownerUid, "POST", "/api/share/heartbeat", { generation, videoPaused: true });
    assert.equal(pause.status, 200);
    const pauseJson = await pause.json();
    assert.equal(pauseJson.generation, generation);
    assert.equal(savedRoomState().publisher.videoPaused, true);

    assert.deepEqual(viewerWs.drainEvents(), [{ type: "video-privacy", generation, videoPaused: true }]);
    assert.deepEqual(hostWs.drainEvents(), [{ type: "video-privacy", generation, videoPaused: true }]);

    // Repetição de videoPaused: true e omissão não alteram nem duplicam evento.
    assert.equal((await api(ownerUid, "POST", "/api/share/heartbeat", { generation, videoPaused: true })).status, 200);
    assert.equal((await api(ownerUid, "POST", "/api/share/heartbeat", { generation })).status, 200);
    assert.deepEqual(viewerWs.drainEvents(), []);
    assert.equal(savedRoomState().publisher.videoPaused, true);

    // Novo espectador / status HTTP e reinício do DO conhecem a pausa atual.
    reopenStream();
    const statusPaused = await (await api(viewerUid, "GET", `/api/stream/status?owner=${ownerUid}`)).json();
    assert.equal(statusPaused.videoPaused, true);
    assert.equal(statusPaused.generation, generation);

    const lateViewerWs = await connectWs(viewerUid);
    const [lateHello] = lateViewerWs.drainEvents();
    assert.equal(lateHello.type, "hello");
    assert.equal(lateHello.videoPaused, true);
    assert.equal(lateHello.generation, generation);

    // Retomada na mesma geração.
    const resume = await api(ownerUid, "POST", "/api/share/heartbeat", { generation, videoPaused: false });
    assert.equal(resume.status, 200);
    assert.equal((await resume.json()).generation, generation);
    assert.equal(savedRoomState().publisher.videoPaused, false);
    assert.deepEqual(lateViewerWs.drainEvents(), [{ type: "video-privacy", generation, videoPaused: false }]);

    // Repetição de retomada não duplica.
    assert.equal((await api(ownerUid, "POST", "/api/share/heartbeat", { generation, videoPaused: false })).status, 200);
    assert.deepEqual(lateViewerWs.drainEvents(), []);
  });
});

test("dono errado, geração antiga e mudança concorrente de geração são recusados sem alterar estado", async () => {
  await withFixture(async ({ env, ownerUid, viewerUid, outsiderUid, channelId, api, connectWs, savedRoomState, setResolvePublishedHook }) => {
    const start = await api(ownerUid, "POST", "/api/share/start", { providers: ["livekit"], channelId });
    const { generation } = await start.json();
    const viewerWs = await connectWs(viewerUid);
    viewerWs.drainEvents();

    // Outro usuário (espectador autorizado ou terceiro) não pode dar heartbeat na sala do dono.
    for (const actor of [viewerUid, outsiderUid]) {
      const direct = await env.STREAM.get(ownerUid).fetch(new Request("https://fixture.example/api/share/heartbeat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-ms-uid": actor,
          "x-ms-name": actor,
          "x-ms-owner": ownerUid,
        },
        body: JSON.stringify({ generation, videoPaused: true }),
      }));
      assert.equal(direct.status, 403);
      assert.equal((await direct.json()).error, "sem_permissao");
      const viaWorker = await api(actor, "POST", "/api/share/heartbeat", { generation, videoPaused: true });
      assert.equal(viaWorker.status, 409);
      assert.equal(savedRoomState().publisher.videoPaused, false);
      assert.deepEqual(viewerWs.drainEvents(), []);
    }

    // Geração antiga/incorreta recusada.
    const stale = await api(ownerUid, "POST", "/api/share/heartbeat", { generation: generation + 1, videoPaused: true });
    assert.equal(stale.status, 409);
    assert.equal((await stale.json()).error, "geracao_antiga");
    assert.equal(savedRoomState().publisher.videoPaused, false);
    assert.deepEqual(viewerWs.drainEvents(), []);

    // Geração encerra enquanto heartbeat aguarda resolvePublished.
    let releaseResolve;
    let enteredResolve;
    const entered = new Promise((r) => { enteredResolve = r; });
    setResolvePublishedHook(async () => {
      enteredResolve();
      await new Promise((r) => { releaseResolve = r; });
    });

    const inflight = api(ownerUid, "POST", "/api/share/heartbeat", { generation, videoPaused: true });
    await entered;
    setResolvePublishedHook(null);
    const stopRes = await api(ownerUid, "POST", "/api/share/stop", { generation });
    assert.equal(stopRes.status, 200);
    releaseResolve();

    const hbAfterStop = await inflight;
    assert.equal(hbAfterStop.status, 409);
    assert.equal((await hbAfterStop.json()).error, "geracao_antiga");
    assert.equal(savedRoomState().publisher, null);
    const events = viewerWs.drainEvents();
    assert.equal(events.some((ev) => ev.type === "video-privacy"), false);
  });
});

test("nova live começa com videoPaused false e concorrência durante save não emite valor obsoleto", async () => {
  await withFixture(async ({ ownerUid, viewerUid, channelId, api, connectWs, savedRoomState, streamDbs }) => {
    const first = await (await api(ownerUid, "POST", "/api/share/start", { providers: ["livekit"], channelId })).json();
    await api(ownerUid, "POST", "/api/share/heartbeat", { generation: first.generation, videoPaused: true });
    assert.equal(savedRoomState().publisher.videoPaused, true);
    await api(ownerUid, "POST", "/api/share/stop", { generation: first.generation });

    // Nova live deve iniciar ativa (videoPaused: false).
    const second = await (await api(ownerUid, "POST", "/api/share/start", { providers: ["livekit"], channelId })).json();
    assert.notEqual(second.generation, first.generation);
    assert.equal(savedRoomState().publisher.videoPaused, false);

    const viewerWs = await connectWs(viewerUid);
    const [hello] = viewerWs.drainEvents();
    assert.equal(hello.videoPaused, false);
    assert.equal(hello.generation, second.generation);

    // Concorrência durante save(): Req1 pausa (true) e suspende em setAlarm; Req2 retoma (false) e conclui.
    const store = streamDbs.get(ownerUid);
    store.resetAlarm();
    let releaseFirstSave;
    let firstSaveEnteredResolve;
    const firstSaveEntered = new Promise((r) => { firstSaveEnteredResolve = r; });
    let alarmCalls = 0;
    store.setAlarmHook(async () => {
      alarmCalls++;
      if (alarmCalls === 1) {
        firstSaveEnteredResolve();
        await new Promise((r) => { releaseFirstSave = r; });
      }
    });

    const req1 = api(ownerUid, "POST", "/api/share/heartbeat", { generation: second.generation, videoPaused: true });
    await firstSaveEntered;
    const req2 = api(ownerUid, "POST", "/api/share/heartbeat", { generation: second.generation, videoPaused: false });
    const res2 = await req2;
    assert.equal(res2.status, 200);
    releaseFirstSave();
    const res1 = await req1;
    assert.equal(res1.status, 200);

    // O valor obsoleto `true` de req1 não pode ser emitido após req2 já ter salvo `false`.
    assert.equal(savedRoomState().publisher.videoPaused, false);
    const emitted = viewerWs.drainEvents().filter((ev) => ev.type === "video-privacy");
    assert.deepEqual(emitted, [{ type: "video-privacy", generation: second.generation, videoPaused: false }]);
  });
});

test("pedido de keyframe tem a mesma sequência no evento e no heartbeat", async () => {
  await withFixture(async ({ ownerUid, viewerUid, channelId, api, connectWs, streams, streamDbs }) => {
    const {generation} = await (await api(ownerUid, "POST", "/api/share/start", {providers:["livekit"],channelId})).json();
    const host = await connectWs(ownerUid);
    await connectWs(viewerUid);
    host.drainEvents();
    const socket = streamDbs.get(ownerUid).sockets.at(-1);
    for (const seq of [1,2]) {
      await streams.get(ownerUid).webSocketMessage(socket, JSON.stringify({type:"keyframe"}));
      assert.deepEqual(host.drainEvents(), [{type:"keyframe",generation,keyframeSeq:seq}]);
      const beat = await (await api(ownerUid,"POST","/api/share/heartbeat",{generation})).json();
      assert.equal(beat.keyframeSeq,seq);
      assert.equal(beat.keyframe,true);
      assert.equal((await (await api(ownerUid,"POST","/api/share/heartbeat",{generation})).json()).keyframe,false);
    }
  });
});
