const defaults = { mute: "m", fullscreen: "f", mix: "s", alongside: "l" };
export type WatchAction = keyof typeof defaults;
const storageKey = "ms.watch-keys";
const keys = { ...defaults };

function available(action: WatchAction, key: string): boolean {
  return /^[a-z]$/.test(key) && key !== "i" && key !== "d"
    && Object.entries(keys).every(([binding, value]) => binding === action || value !== key);
}

try {
  const saved = JSON.parse(localStorage.getItem(storageKey) ?? "null") as Partial<typeof defaults> | null;
  for (const action of Object.keys(defaults) as WatchAction[]) {
    const key = saved?.[action];
    if (key && available(action, key)) keys[action] = key;
  }
} catch { /* Atalhos padrão quando o armazenamento não está disponível. */ }

export function watchKey(action: WatchAction): string {
  return keys[action];
}

export function setWatchKey(action: WatchAction, key: string): boolean {
  if (!available(action, key)) return false;
  localStorage.setItem(storageKey, JSON.stringify({ ...keys, [action]: key }));
  keys[action] = key;
  return true;
}
