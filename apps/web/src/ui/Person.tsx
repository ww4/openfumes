import { useEffect, useState, type ReactNode } from 'react';
import { getPerson } from '../api/client.js';
import { shortKey } from '../format.js';

/**
 * A person by the name in their Nostr profile. Names are not unique, so the key stays beside it. `children`, such as
 * the verified badge, go right after the name.
 */
export function Person({ pubkey, children }: { pubkey: string; children?: ReactNode }) {
  const [name, setName] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    setName(null);
    getPerson(pubkey).then(({ data }) => { if (current) setName(data.name); }, () => {});
    return () => { current = false; };
  }, [pubkey]);

  if (!name) return <span className="person">{shortKey(pubkey)} {children}</span>;
  return (
    <span className="person">
      <bdi>{name}</bdi> {children} <span className="person-key">{shortKey(pubkey)}</span>
    </span>
  );
}
