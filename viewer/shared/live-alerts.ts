/** Canais em que quero aviso de live nova, só neste aparelho. É preferência local: não vai para o servidor e ninguém fica sabendo. */
const storageKey = "ms.liveAlerts";
const alertingIds = new Set<string>();

try {
  const saved: unknown = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
  if (Array.isArray(saved)) for (const id of saved) if (typeof id === "string") alertingIds.add(id);
} catch { /* Sem armazenamento ou lista ilegível: nenhum canal avisa. */ }

export function isAlerting(channelId: string): boolean {
  return alertingIds.has(channelId);
}

export function setAlerting(channelId: string, on: boolean): void {
  if (alertingIds.has(channelId) === on) return;
  if (on) alertingIds.add(channelId); else alertingIds.delete(channelId);
  try { localStorage.setItem(storageKey, JSON.stringify([...alertingIds])); } catch { /* Sem armazenamento: vale até fechar a janela. */ }
}
