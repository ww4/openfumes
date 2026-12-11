/** Sending an answer is agreeing to this. Events say so with the tag `contribute`. */
export function OsmConsent({ what }: { what: 'it' | 'them' }) {
  return (
    <>
      By sending {what} you agree that we may add {what} to <a href="https://www.openstreetmap.org/about" target="_blank" rel="noopener noreferrer">OpenStreetMap</a>, the free map of the world, under <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">its open license</a>.
    </>
  );
}
