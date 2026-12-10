import { isPlug, PLUG_NAMES, PLUGS } from '@openfumes/protocol';
import type { ChargerFilter } from '../api/client.js';
import { loadSetting, saveSetting } from '../settings.js';

export function loadChargerFilter(): ChargerFilter {
  const plug = loadSetting('plug') ?? undefined;
  return { plug: isPlug(plug) ? plug : null, fast: loadSetting('fast-only') === 'yes' };
}

/** Which plug the car has, and whether to leave out chargers that take hours. Remembered in this browser. */
export function ChargerFilters({ filter, onChange }: { filter: ChargerFilter; onChange: (filter: ChargerFilter) => void }) {
  const change = (part: Partial<ChargerFilter>) => {
    const next = { ...filter, ...part };
    saveSetting('plug', next.plug ?? '');
    saveSetting('fast-only', next.fast ? 'yes' : 'no');
    onChange(next);
  };
  return (
    <div className="charger-filters">
      <label>
        <span>Plug</span>
        <select value={filter.plug ?? ''} onChange={(e) => change({ plug: isPlug(e.target.value) ? e.target.value : null })}>
          <option value="">Any plug</option>
          {PLUGS.map((plug) => <option key={plug} value={plug}>{PLUG_NAMES[plug]}</option>)}
        </select>
      </label>
      <label className="check">
        <input type="checkbox" checked={filter.fast} onChange={(e) => change({ fast: e.target.checked })} />
        Fast only
      </label>
    </div>
  );
}
