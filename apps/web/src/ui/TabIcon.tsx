/** A folded map, a route between two places, and a person. The name beside it says the same, so it is only for show. */
const SHAPES = {
  map: 'M3.5 6.5 9 4l6 2.5L20.5 4v13.5L15 20l-6-2.5L3.5 20zM9 4v13.5M15 6.5V20',
  route: 'M6 16.5a2.25 2.25 0 1 0 0 4.5 2.25 2.25 0 0 0 0-4.5zM18 3a2.25 2.25 0 1 0 0 4.5A2.25 2.25 0 0 0 18 3zM8.25 18.75H15a3.25 3.25 0 0 0 0-6.5H9a3.25 3.25 0 0 1 0-6.5h6.75',
  profile: 'M12 3.5a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM4.5 20.5c.6-3.6 3.6-6 7.5-6s6.9 2.4 7.5 6',
};

export function TabIcon({ tab }: { tab: keyof typeof SHAPES }) {
  return (
    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={SHAPES[tab]} />
    </svg>
  );
}
