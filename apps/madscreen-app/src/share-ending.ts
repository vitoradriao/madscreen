export interface EndingSnapshot { state: "ending" | "ended" | "failed"; deadlineMs: number | null }
export function endingDisplay(ending: EndingSnapshot | null, now = Date.now()) {
  return {
    text: ending?.state === "ending" ? "Encerrando live…" : ending?.state === "ended" ? "Live encerrada" : ending?.state === "failed" ? "Não foi possível encerrar." : "",
    seconds: ending?.deadlineMs == null ? "" : `${Math.max(1, Math.ceil((ending.deadlineMs - now) / 1000))} s`,
    action: ending?.state === "failed" ? "Tentar novamente" : "Desfazer",
    actionable: ending?.state === "failed" || (ending?.state === "ending" && ending.deadlineMs !== null),
  };
}
