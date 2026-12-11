/** Says which stations truck mode shows, and that it does not know them all. */
export function TruckNote() {
  return (
    <p className="muted">
      Only stations known to have room for semi trucks, from <a href="https://wiki.openstreetmap.org/wiki/Key:hgv" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> and drivers. If one is missing, turn off truck mode, open the station and choose "Add or correct what is here".
    </p>
  );
}
