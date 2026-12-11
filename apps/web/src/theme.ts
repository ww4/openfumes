import { useSyncExternalStore } from 'react';
import { loadSetting, saveSetting } from './settings.js';

export const THEMES = ['system', 'light', 'dark'] as const;
export type Theme = (typeof THEMES)[number];

const listeners = new Set<() => void>();
const device = () => matchMedia('(prefers-color-scheme: dark)');
const isDark = () => document.documentElement.dataset.theme === 'dark';

export function loadTheme(): Theme {
  return THEMES.find((t) => t === loadSetting('theme')) ?? 'system';
}

/** Show a theme. The styles read it from the page's root element, where theme.js first put it. */
function apply(theme: Theme): void {
  const dark = theme === 'system' ? device().matches : theme === 'dark';
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.documentElement.classList.toggle('dark', dark); // where Alby's wallet window looks, see WalletSettings
  listeners.forEach((tell) => tell());
}

export function chooseTheme(theme: Theme): void {
  saveSetting('theme', theme);
  apply(theme);
}

/** Start with the chosen theme, and keep up when the device goes from day to night. */
export function followDevice(): void {
  apply(loadTheme());
  device().addEventListener('change', () => { if (loadTheme() === 'system') apply('system'); });
}

function subscribe(tell: () => void): () => void {
  listeners.add(tell);
  return () => { listeners.delete(tell); };
}

/** Whether the app is dark right now, for what styles cannot reach, such as the map. */
export function useDark(): boolean {
  return useSyncExternalStore(subscribe, isDark);
}
