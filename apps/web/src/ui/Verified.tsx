const BLUE = '#1d9bf0';
const LOBES = 8;

/** The circles around the edge, which give the badge its scalloped shape */
const lobes = Array.from({ length: LOBES }, (_, i) => {
  const angle = ((i + 0.5) * 2 * Math.PI) / LOBES;
  return { x: 10 + 6.5 * Math.cos(angle), y: 10 + 6.5 * Math.sin(angle) };
});

/**
 * The blue badge people know as the mark of a verified person. It goes beside the person, never beside an amount,
 * where a check mark looks as if the reward had been taken.
 */
export function Verified() {
  return (
    <span className="verified" title="Verified: has paid at least three different people">
      <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true">
        <circle cx="10" cy="10" r="7.6" fill={BLUE} />
        {lobes.map(({ x, y }) => <circle key={x + y * 100} cx={x} cy={y} r="3.2" fill={BLUE} />)}
        <path d="m6.2 10.3 2.7 2.7 5-5.6" fill="none" stroke="#ffffff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <span className="visually-hidden">Verified</span>
    </span>
  );
}
