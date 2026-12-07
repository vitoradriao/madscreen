export type Theme = 'dark' | 'light' | 'contrast';
const key = 'ms.theme';
const valid = (value: unknown): value is Theme => value === 'dark' || value === 'light' || value === 'contrast';

export function currentTheme(): Theme {
  const value = document.documentElement.dataset.theme;
  return valid(value) ? value : 'dark';
}

export function videoTheme(): Theme {
  return currentTheme() === 'light' ? 'dark' : currentTheme();
}

export interface Appearance {
  glass: boolean;
  motion: "system" | "reduce" | "allow";
  text: number;
}

const defaultAppearance: Appearance = { glass: true, motion: "system", text: 100 };
const appearanceKey = "ms.appearance";

export function getAppearance(): Appearance {
  try {
    const saved = JSON.parse(localStorage.getItem(appearanceKey) ?? "null") as Partial<Appearance> | null;
    if (saved) return {
      glass: saved.glass !== false,
      motion: saved.motion === "reduce" || saved.motion === "allow" ? saved.motion : "system",
      text: typeof saved.text === "number" && saved.text >= 90 && saved.text <= 130 ? saved.text : 100,
    };
  } catch { /* Preferência ausente ou inválida. */ }
  return defaultAppearance;
}

function applyAppearance(value: Appearance, root = document.documentElement): void {
  root.dataset.glass = value.glass && root.dataset.theme !== "contrast" ? "default" : "solid";
  root.dataset.motion = value.motion;
  root.style.setProperty("font-size", `${value.text}%`);
}

export function setAppearance(value: Appearance): void {
  localStorage.setItem(appearanceKey, JSON.stringify(value));
  applyAppearance(value);
}

export function applyVideoAppearance(root: HTMLElement): void {
  root.dataset.theme = videoTheme();
  applyAppearance(getAppearance(), root);
}

function applyTheme(theme: Theme): void {
  document.documentElement.dataset.theme = theme;
  applyAppearance(getAppearance());
  const mediaTheme = videoTheme();
  for (const surface of document.querySelectorAll<HTMLElement>('.stage, .tile:not(.channel-live-card), .watch-diagnostics, .watch-mix, .watch-split-pill, .watch-compact .watch-panel')) surface.dataset.theme = mediaTheme;
}

export function setTheme(theme: Theme): void {
  // Não anuncia preferência salva se o armazenamento falhar.
  localStorage.setItem(key, theme);
  applyTheme(theme);
}

export function initializeTheme(): void {
  let theme: Theme = 'dark';
  try { const saved = localStorage.getItem(key); if (valid(saved)) theme = saved; } catch { /* Cinema sem armazenamento. */ }
  applyTheme(theme);
}
