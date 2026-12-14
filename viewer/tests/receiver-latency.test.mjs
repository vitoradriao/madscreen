import assert from "node:assert/strict";
import { test } from "node:test";
import { PlayoutController, requestReceiverLatency, resolveReceiverTargets, formatReceiverPreference } from "../shared/receiver-latency.ts";

test("alvos Ultra e overrides validam os limites", () => {
  assert.deepEqual(resolveReceiverTargets(), { ultra: false, videoMs: 0, audioMs: 40 });
  assert.deepEqual(resolveReceiverTargets({ ultra: false }), { ultra: false, videoMs: 0, audioMs: 40 });
  assert.deepEqual(resolveReceiverTargets({ ultra: true }), { ultra: true, videoMs: 250, audioMs: 250 });
  for (const value of [0, 150, 250, 400]) {
    assert.deepEqual(resolveReceiverTargets({ ultra: true, ultraTargetMs: value }), { ultra: true, videoMs: value, audioMs: value });
    assert.deepEqual(resolveReceiverTargets({ ultra: true, labVideoTargetMs: value, labAudioTargetMs: value }), { ultra: true, videoMs: value, audioMs: value });
  }
  for (const key of ["ultraTargetMs", "labVideoTargetMs", "labAudioTargetMs"]) for (const value of [-1, 1.5, 401, NaN]) {
    assert.throws(() => resolveReceiverTargets({ [key]: value }), RangeError);
  }
  assert.deepEqual(resolveReceiverTargets({ labVideoTargetMs: 300, labAudioTargetMs: 200 }), { ultra: false, videoMs: 300, audioMs: 200 });
  assert.throws(() => resolveReceiverTargets({ labVideoTargetMs: 301 }), RangeError);
  assert.throws(() => resolveReceiverTargets({ labAudioTargetMs: 201 }), RangeError);
  assert.equal(formatReceiverPreference({ requestedMs: 250, reportedMs: 250, status: "readback-matched" }), "250 ms (aceito 250 ms)");
  assert.equal(formatReceiverPreference({ requestedMs: 250, reportedMs: null, status: "refused" }), "250 ms (recusado)");
});

test("receiver sem API não recebe expando que imita suporte", () => {
  const receiver = {};
  const result = requestReceiverLatency(receiver, 0, 0);
  assert.deepEqual(Object.keys(receiver), []);
  assert.equal(result.jitterBufferTarget.status, "unsupported");
  assert.equal(result.playoutDelayHint.status, "unsupported");
});

test("preferências herdadas usam unidades da API sem prometer buffer real", () => {
  const receiver = Object.create({ jitterBufferTarget: null, playoutDelayHint: null });
  const result = requestReceiverLatency(receiver, 40, 40);
  assert.equal(receiver.jitterBufferTarget, 40);
  assert.equal(receiver.playoutDelayHint, 0.04);
  assert.equal(result.playoutDelayHint.reportedMs, 40);
  assert.equal(result.jitterBufferTarget.status, "readback-matched");
});

test("setter silencioso não comprova preferência aplicada", () => {
  const receiver = { get jitterBufferTarget() { return 20; }, set jitterBufferTarget(_) {} };
  assert.deepEqual(requestReceiverLatency(receiver, 0).jitterBufferTarget,
    { requestedMs: 0, reportedMs: 20, status: "readback-different" });
});

test("API que recusa ou não fornece leitura não interrompe mídia", () => {
  const refused = { set jitterBufferTarget(_) { throw Error("unsupported"); } };
  assert.equal(requestReceiverLatency(refused, 0).jitterBufferTarget.status, "refused");
  const unreadable = { set jitterBufferTarget(_) {}, get jitterBufferTarget() { throw Error("read"); } };
  assert.equal(requestReceiverLatency(unreadable, 0).jitterBufferTarget.status, "readback-unavailable");
  assert.equal(requestReceiverLatency(undefined, 40).playoutDelayHint, undefined);
});

test("buffer exige prejuízo repetido com jitter, limita a 60 ms e devolve a latência", () => {
  const c = new PlayoutController();
  let now=0;
  const step=(jitter,bad)=>c.observe(now+=1000,jitter,bad);
  for(let i=0;i<20;i++) assert.equal(step(12,false),null);
  assert.equal(step(12,true),null);
  now+=5000;
  assert.equal(step(12,true),null);
  assert.equal(step(1,true),null);
  for(const target of [20,40,60,null]){
    assert.equal(step(12,true),null);
    assert.equal(step(12,true),target);
  }
  for(const target of [40,20,0]){
    for(let i=0;i<14;i++)assert.equal(step(2,false),null);
    assert.equal(step(2,false),target);
  }
});
