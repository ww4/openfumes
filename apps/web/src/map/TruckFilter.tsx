import type { Facility } from '@openfumes/protocol';

const TRUCKS: readonly Facility[] = ['trucks'];
const ANYTHING: readonly Facility[] = [];

/** What to ask the server for. Always the same list, so that nothing loads twice. */
export const hasOf = (trucks: boolean): readonly Facility[] => (trucks ? TRUCKS : ANYTHING);

/** Leaves out stations that are not known to have room for semis. */
export function TruckFilter({ trucks, onChange }: { trucks: boolean; onChange: (trucks: boolean) => void }) {
  return (
    <div>
      <label className="check">
        <input type="checkbox" checked={trucks} onChange={(e) => onChange(e.target.checked)} />
        Only stations for semi trucks
      </label>
      {trucks && (
        <p className="muted">
          These are marked for trucks in <a href="https://wiki.openstreetmap.org/wiki/Key:hgv" target="_blank" rel="noreferrer">OpenStreetMap</a>. Some truck stops are not marked yet, so they are missing here.
        </p>
      )}
    </div>
  );
}
