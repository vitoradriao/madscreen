import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";

const bundle = await build({ entryPoints: ["src/stream.ts"], bundle: true, write: false, format: "esm", platform: "node", plugins: [{ name: "do-runtime", setup(builder) {
  builder.onResolve({ filter: /^cloudflare:workers$/ }, () => ({ path: "runtime", namespace: "test" }));
  builder.onLoad({ filter: /.*/, namespace: "test" }, () => ({ contents: "export class DurableObject { constructor(ctx,env) { this.ctx=ctx;this.env=env; } }" }));
} }] });
const { StreamDO } = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString("base64")}`);
globalThis.WebSocketRequestResponsePair = class {};

test("publicação Ultra e AV1 chegam ao status e ao espectador, inclusive clientes antigos", async () => {
  for (const [ultra, av1] of [[true, undefined], [undefined, true], [undefined, undefined]]) {
    const storage = { sql: { exec: () => ({ toArray: () => [] }) }, getAlarm: async () => null, setAlarm: async () => {} };
    const ctx = { storage, getWebSockets: () => [], setWebSocketAutoResponse() {}, blockConcurrencyWhile: fn => fn() };
    const hub = { resolveShare: async () => ({ destination: { kind: "channel", channelId: "channel" } }), canWatch: async () => ({}), setLive: async () => true };
    const stream = new StreamDO(ctx, { HUB: { idFromName: x => x, get: () => hub } });
    let id = 0;
    stream.providers.set("cloudflare", {
      id: "cloudflare", newSession: async () => `session-${++id}`,
      publish: async () => ({ signaling: "sdp", sdp: "answer", tracks: [{ mid: "0" }] }),
      subscribe: async () => ({ signaling: "sdp", sdp: "offer", tracks: [{ mid: "0" }] }),
      close: async () => {},
    });
    const request = (path, body, uid = "owner") => stream.fetch(new Request(`https://fixture.example/api/${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { "Content-Type": "application/json", "x-ms-uid": uid, "x-ms-name": uid, "x-ms-owner": "owner" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }));
    const published = await request("share/start", {
      offer: "offer",
      mid: "0",
      ...(ultra === undefined ? {} : { ultra }),
      ...(av1 === undefined ? {} : { av1 }),
    });
    assert.equal(published.status, 200);
    const statusBody = await (await request("stream/status", undefined, "viewer")).json();
    assert.equal(statusBody.ultra, ultra === true);
    assert.equal(statusBody.av1, av1 === true);
    const watchBody = await (await request("watch/start", {}, "viewer")).json();
    assert.equal(watchBody.ultra, ultra === true);
    assert.equal(watchBody.av1, av1 === true);
  }
});
