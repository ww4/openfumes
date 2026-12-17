/** What the shaded areas on the map of the whole country mean */
export function ActivityNote({ days }: { days: number }) {
  return (
    <div className="map-note activity-note" role="status">
      <p><strong>Prices from the last {days} days</strong></p>
      <p className="activity-key">
        Fewer
        <span aria-hidden="true">{[1, 2, 3].map((shade) => <i key={shade} className={`hex shade-${shade}`} />)}</span>
        More
      </p>
      <p>Tap an area to zoom in</p>
    </div>
  );
}
