import test from "node:test";
import assert from "node:assert/strict";
import { MadClient } from "../shared/client.ts";

const store = new Map();
globalThis.localStorage = { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, String(value)), removeItem: key => store.delete(key) };
const session = { token: "t", exp: 9_999_999_999, user: { id: "u", username: "u", displayName: "U" } };
const reply = (status, body) => new Response(JSON.stringify(body), { status });
const revoked = () => reply(401, { error: "sessao_revogada", message: "Esta sessão foi encerrada." });

test("cadastro e entrada enviam senha sem alterar espaços ou acentos", async () => {
  const requests = [];
  globalThis.fetch = async (url, options) => {
    requests.push([new URL(url).pathname, JSON.parse(options.body)]);
    return reply(200, session);
  };
  const client = new MadClient("https://w.example");
  await client.register("ana", " senha ç ", "ABCD-1234");
  await client.login("ana", " senha ç ");
  assert.deepEqual(requests, [
    ["/auth/register", { username: "ana", password: " senha ç ", code: "ABCD-1234", acceptInvite: true }],
    ["/auth/login", { username: "ana", password: " senha ç " }],
  ]);
});

test("sessão revogada pelo Worker: logout só esquece o token local", async () => {
  globalThis.fetch = async () => revoked();
  const client = new MadClient("https://w.example", session);
  await client.logout();
  assert.equal(client.session, null);
});

test("erro de rede no logout continua sendo erro e mantém a sessão", async () => {
  globalThis.fetch = async () => { throw new Error("offline"); };
  const client = new MadClient("https://w.example", session);
  await assert.rejects(client.logout());
  assert.ok(client.session);
});

test("troca de senha envia os valores e atualiza a sessão", async () => {
  globalThis.fetch = async (url, options) => {
    assert.equal(new URL(url).pathname, "/api/me/password");
    assert.deepEqual(JSON.parse(options.body), { current: "chave antiga", password: "nova senha" });
    return reply(200, { ...session, token: "novo" });
  };
  const client = new MadClient("https://w.example", session);
  await client.changePassword("chave antiga", "nova senha");
  assert.equal(client.session.token, "novo");
});

test("fechamento 4001 do hub confirma a sessão na hora, sem esperar 3 falhas", async () => {
  const sockets = [];
  globalThis.WebSocket = class { static OPEN = 1; constructor() { sockets.push(this); } close() {} };
  globalThis.fetch = async () => revoked();
  const client = new MadClient("https://w.example", session);
  let hub;
  const lost = new Promise(resolve => { hub = client.connectHub({ onSnapshot() {}, onAuthLost: resolve }); });
  sockets[0].onclose({ code: 4001 });
  await lost;
  hub.close(); // cancela o timer de reconexão
});
