export interface ReceiverPreference {
  requestedMs: number;
  reportedMs: number | null;
  status: "unsupported" | "refused" | "readback-matched" | "readback-different" | "readback-unavailable";
}

export interface ReceiverLatency {
  jitterBufferTarget: ReceiverPreference;
  playoutDelayHint?: ReceiverPreference;
}

export const DEFAULT_ULTRA_BUFFER_MS = 250;
export const MAX_LAB_BUFFER_MS = 400;

export function resolveReceiverTargets(options: { ultra?: boolean; ultraTargetMs?: number; labVideoTargetMs?: number; labAudioTargetMs?: number } = {}): { ultra: boolean; videoMs: number; audioMs: number } {
  const ultra = options.ultra === true;
  for (const [value, max] of [[options.ultraTargetMs, MAX_LAB_BUFFER_MS], [options.labVideoTargetMs, ultra ? MAX_LAB_BUFFER_MS : 300], [options.labAudioTargetMs, ultra ? MAX_LAB_BUFFER_MS : 200]] as const) {
    if (value !== undefined && (!Number.isInteger(value) || value < 0 || value > max)) throw new RangeError("Alvo de buffer invalido");
  }
  const base = options.ultraTargetMs ?? DEFAULT_ULTRA_BUFFER_MS;
  return { ultra, videoMs: options.labVideoTargetMs ?? (ultra ? base : 0), audioMs: options.labAudioTargetMs ?? (ultra ? base : 40) };
}

export function formatReceiverPreference(pref: ReceiverPreference | null | undefined): string {
  if (!pref) return "—";
  const status = pref.status === "unsupported" ? "não suportado" : pref.status === "refused" ? "recusado"
    : pref.reportedMs === null ? "leitura indisponível" : `aceito ${pref.reportedMs} ms`;
  return `${pref.requestedMs} ms (${status})`;
}

/** Readback confirms only a preference. It does not measure the actual playout buffer. */
function request(receiver: object | undefined, key: string, requestedMs: number, unitsPerMs: number): ReceiverPreference {
  const result: ReceiverPreference = { requestedMs, reportedMs: null, status: "unsupported" };
  if (!Number.isFinite(requestedMs) || requestedMs < 0) throw new RangeError("Invalid receiver latency");
  if (!receiver || !(key in receiver)) return result;
  const target = receiver as Record<string, unknown>;
  try { target[key] = requestedMs * unitsPerMs; }
  catch { return { ...result, status: "refused" }; }
  try {
    const value = target[key];
    if (typeof value !== "number" || !Number.isFinite(value)) return { ...result, status: "readback-unavailable" };
    const reportedMs = value / unitsPerMs;
    return { ...result, reportedMs, status: Math.abs(reportedMs - requestedMs) < 0.001 ? "readback-matched" : "readback-different" };
  } catch { return { ...result, status: "readback-unavailable" }; }
}

export function requestReceiverLatency(receiver: object | undefined, jitterMs: number, playoutMs?: number): ReceiverLatency {
  return {
    jitterBufferTarget: request(receiver, "jitterBufferTarget", jitterMs, 1),
    ...(playoutMs === undefined ? {} : { playoutDelayHint: request(receiver, "playoutDelayHint", playoutMs, 0.001) }),
  };
}

export function copyReceiverLatency(value: ReceiverLatency | null): ReceiverLatency | null {
  return value && {
    jitterBufferTarget: { ...value.jitterBufferTarget },
    ...(value.playoutDelayHint ? { playoutDelayHint: { ...value.playoutDelayHint } } : {}),
  };
}

/** One sample per HUD interval. Never trade latency for NACKs alone. */
export class PlayoutController {
  private target = 0;
  private affected = 0;
  private stable = 0;
  private lastAt: number | null = null;

  observe(now: number, jitterMs: number | null, impaired: boolean): number | null {
    if (this.lastAt !== null && (now - this.lastAt > 2500 || now <= this.lastAt)) {
      this.affected = this.stable = 0;
    }
    this.lastAt = now;
    this.affected = jitterMs !== null && jitterMs >= 8 && impaired ? this.affected + 1 : 0;
    this.stable = jitterMs !== null && jitterMs < 5 && !impaired ? this.stable + 1 : 0;
    if (this.affected >= 2 && this.target < 60) {
      this.affected = 0;
      this.target += 20;
      return this.target;
    }
    if (this.stable >= 15 && this.target > 0) {
      this.stable = 0;
      this.target -= 20;
      return this.target;
    }
    return null;
  }
}
