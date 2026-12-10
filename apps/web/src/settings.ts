/** Small preferences for this browser. Lost quietly when storage is blocked. */
export function loadSetting(name: string): string | null {
  try {
    return localStorage.getItem(`openfumes-${name}`);
  } catch {
    return null;
  }
}

export function saveSetting(name: string, value: string): void {
  try {
    localStorage.setItem(`openfumes-${name}`, value);
  } catch {
    // Nothing depends on it.
  }
}
