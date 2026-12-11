import { useState } from 'react';
import { chooseTheme, loadTheme, THEMES, type Theme } from '../theme.js';

const NAMES: Record<Theme, string> = { system: 'Same as device', light: 'Light', dark: 'Dark' };

/** Light or dark. Remembered in this browser. */
export function Appearance() {
  const [theme, setTheme] = useState(loadTheme);
  return (
    <>
      <h3 id="appearance">Appearance</h3>
      <fieldset className="choices" aria-labelledby="appearance">
        {THEMES.map((t) => (
          <label key={t} className="check">
            <input type="radio" name="theme" checked={theme === t} onChange={() => { setTheme(t); chooseTheme(t); }} />
            {NAMES[t]}
          </label>
        ))}
      </fieldset>
    </>
  );
}
