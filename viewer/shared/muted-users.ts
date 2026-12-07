/** Quem eu silenciei só neste aparelho. É preferência local: não vai para o servidor e quem fala não fica sabendo. */
const storageKey = "ms.mutedUsers";
/** Nome de antes de seguirmos o prefixo `ms.`; só é lido para migrar a lista. */
const legacyStorageKey = "madscreen.mutedUsers";
const mutedIds = new Set<string>();
const listeners = new Set<(userId: string, muted: boolean) => void>();

function readIds(key: string): void {
  const saved: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
  if (Array.isArray(saved)) for (const id of saved) if (typeof id === "string") mutedIds.add(id);
}

try {
  readIds(storageKey);
  if (localStorage.getItem(legacyStorageKey) !== null) {
    readIds(legacyStorageKey);
    localStorage.setItem(storageKey, JSON.stringify([...mutedIds]));
    localStorage.removeItem(legacyStorageKey);
  }
} catch { /* Sem armazenamento ou lista ilegível: ninguém silenciado. */ }

export function isMutedForMe(userId: string): boolean {
  return mutedIds.has(userId);
}

export function setMutedForMe(userId: string, muted: boolean): void {
  if (mutedIds.has(userId) === muted) return;
  if (muted) mutedIds.add(userId); else mutedIds.delete(userId);
  try { localStorage.setItem(storageKey, JSON.stringify([...mutedIds])); } catch { /* Sem armazenamento: vale até fechar a janela. */ }
  for (const listener of listeners) listener(userId, muted);
}

/** Avisa a cada mudança real, com a pessoa e o novo estado. Devolve a função que cancela o aviso. */
export function onMutedChange(listener: (userId: string, muted: boolean) => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
