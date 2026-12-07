import { ApiFailure, type MadClient } from "./client";
import { banner, el } from "./dom";

interface SfuStatus {
  mode: "auto" | "cloudflare" | "livekit";
  provider: "cloudflare" | "livekit";
  health: Record<"cloudflare" | "livekit", { status: string; latencyMs: number | null; errorRate: number | null }>;
  turn?: { status: string; latencyMs: number | null };
  regions?: { cloudflare: string | null; livekit: string | null };
  usage: { bytes: { cloudflare: number; livekit: number }; quotaBytes: number; threshold: number; resetsAt: number; quotaEnforced?: boolean; updatedAt?: number | null };
  transitions: { at: number; from: "cloudflare" | "livekit"; to: "cloudflare" | "livekit"; reason: string }[];
}

const providerName = (id: string): string => id === "cloudflare" ? "Cloudflare" : "LiveKit de reserva";
const healthName: Record<string, string> = { healthy: "Saudável", degraded: "Degradado", down: "Indisponível", unknown: "Sem dado", unconfigured: "Não configurado" };

function usageAge(updatedAt: number | null | undefined): string {
  if (updatedAt == null) return "estimado";
  const sec = Math.max(0, Math.floor((Date.now() - updatedAt) / 1000));
  if (sec < 60) return "estimado, atualizado agora";
  const min = Math.floor(sec / 60);
  if (min < 60) return `estimado, atualizado há ${min} min`;
  return `estimado, atualizado há ${Math.floor(min / 60)} h`;
}

/** Só aparece para contas autorizadas pelo Worker; consulta não interrompe sessões existentes. */
export function createSfuAdminPanel(client: Pick<MadClient, "request">) {
  let disposed = false, active = false, loading = false, sequence = 0;
  let lastTransition = "";
  let controller: AbortController | null = null;
  let timer: ReturnType<typeof setInterval> | undefined;
  const alerts = el("div", { class: "alerts" });
  const transitionNotice = el("div", { class: "small muted", role: "status", hidden: true });
  const mode = el("select", { class: "input" },
    el("option", { value: "auto", textContent: "Automático" }),
    el("option", { value: "cloudflare", textContent: "Forçar Cloudflare" }),
    el("option", { value: "livekit", textContent: "Forçar LiveKit de reserva" }));
  mode.setAttribute("aria-label", "Provedor para novas transmissões");
  const radioOpts: [string, string, string][] = [
    ["auto", "Automático", "Escolhe pelo uso do mês e pela saúde das sondas. Recomendado."],
    ["cloudflare", "Forçar Cloudflare", ""],
    ["livekit", "Forçar LiveKit", ""],
  ];
  const radios = new Map<string, HTMLInputElement>();
  const radioList = el("div", { class: "sfu-radio-list", role: "radiogroup", ariaLabel: "Provedor das novas lives" }, ...radioOpts.map(([val, title, desc]) => {
    const input = el("input", { type: "radio", name: "sfu-provider-mode", value: val });
    radios.set(val, input);
    input.addEventListener("change", () => { if (input.checked) { mode.value = val; void load({ mode: val }); } });
    return el("label", { class: "sfu-radio-item" }, input, el("span", { class: "sfu-radio-copy" }, el("strong", {}, title), desc ? el("span", {}, desc) : null));
  }));
  mode.classList.add("sfu-sr-select");
  const usageBar = el("progress", { class: "usage-meter", max: 1, value: 0 });
  usageBar.setAttribute("aria-label", "Uso estimado da Cloudflare neste ciclo");
  const usageValue = el("strong", { class: "small" });
  const usageWhen = el("span", { class: "small muted" });
  const usageSection = el("div", { class: "sfu-block" }, el("h4", {}, "Uso do mês"), usageBar, el("div", { class: "sfu-usage-row" }, usageValue, usageWhen));
  const probeList = el("div", {});
  const probesSection = el("div", { class: "sfu-block" }, el("h4", {}, "Sondas"), probeList);
  const root = el("div", { class: "card stack sfu-panel", hidden: true },
    el("h3", {}, "Serviço de transmissão"),
    el("p", { class: "settings-sub" }, "Só para quem administra o serviço. Ninguém mais vê esta seção."),
    el("h4", {}, "Provedor das novas lives"), radioList, mode,
    el("p", { class: "small muted", textContent: "Vale só para lives novas. As que estão no ar continuam onde começaram." }),
    usageSection, probesSection, transitionNotice, alerts);

  async function load(change?: { mode?: string; refresh?: boolean }): Promise<void> {
    if (disposed || !active || loading) return;
    const current = ++sequence;
    controller = new AbortController();
    loading = mode.disabled = true;
    try {
      const status = await client.request<SfuStatus>(change ? "POST" : "GET", "/api/admin/sfu", change, true, controller.signal);
      if (disposed || !active || sequence !== current) return;
      root.hidden = false;
      mode.value = status.mode;
      for (const [val, input] of radios) { input.checked = val === status.mode; input.disabled = false; }
      const used = Math.max(0, status.usage.bytes.cloudflare);
      const quota = Math.max(1, status.usage.quotaBytes);
      usageBar.max = quota;
      usageBar.value = used;
      usageValue.textContent = `${Math.round(used / quota * 100)} % da cota gratuita`;
      usageWhen.textContent = usageAge(status.usage.updatedAt);
      const regions = status.regions;
      const turn = status.turn ?? { status: "unknown", latencyMs: null };
      const rows: [string, { status: string; latencyMs: number | null }][] = [
        [`Cloudflare${regions?.cloudflare ? `, ${regions.cloudflare}` : ""}`, status.health.cloudflare],
        [`LiveKit, ${regions?.livekit ?? "região padrão"}`, status.health.livekit],
        ["TURN reserva", turn],
      ];
      probeList.replaceChildren(...rows.map(([name, info]) => el("div", { class: "probe" },
        el("span", { class: "probe-name" }, name),
        el("span", { class: "probe-ms mono" }, info.latencyMs === null ? "—" : `${info.latencyMs} ms`),
        el("span", { class: "probe-state" }, healthName[info.status] ?? "Sem dado"))));
      const transition = status.transitions.at(-1);
      const key = transition ? `${transition.at}/${transition.from}/${transition.to}/${transition.reason}` : "";
      if (transition && key !== lastTransition) {
        lastTransition = key;
        const reason = transition.reason === "usage-threshold" ? "limite de uso estimado"
          : transition.reason === "cloudflare-down" ? "falha na Cloudflare"
            : transition.reason === "cloudflare-recovered" ? "recuperação da Cloudflare" : "escolha manual";
        transitionNotice.textContent = `Troca para ${providerName(transition.to)} em ${new Date(transition.at).toLocaleString("pt-BR")}: ${reason}.`;
      }
      transitionNotice.hidden = !transitionNotice.textContent;
      alerts.replaceChildren();
      timer ??= setInterval(() => { if (!document.hidden && root.isConnected) void load(); }, 30_000);
    } catch (error) {
      if (disposed || !active || sequence !== current) return;
      if (error instanceof ApiFailure && (error.status === 403 || error.status === 404 || error.code === "sfu_desabilitado")) {
        root.hidden = true;
        clearInterval(timer); timer = undefined;
      } else {
        if (!root.hidden) alerts.replaceChildren(banner("error", "Não foi possível consultar o serviço de transmissão. Tente novamente."));
      }
    } finally {
      if (sequence === current) loading = mode.disabled = false;
    }
  }
  mode.addEventListener("change", () => { void load({ mode: mode.value }); });
  const hide = (): void => {
    active = false; sequence++; controller?.abort(); controller = null;
    loading = mode.disabled = false;
    clearInterval(timer); timer = undefined;
  };
  return { root, show() { active = true; void load(); }, hide, dispose() { disposed = true; hide(); } };
}
