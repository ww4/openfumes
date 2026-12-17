/** Says that only stations with rewards are on the map, and how to see the rest. */
export function BountyBanner({ onOff }: { onOff: () => void }) {
  return (
    <section className="truck-banner" aria-label="Rewards">
      <div className="truck-banner-head">
        <h2>Rewards only</h2>
        <button type="button" className="link" onClick={onOff}>Show all stations</button>
      </div>
    </section>
  );
}
