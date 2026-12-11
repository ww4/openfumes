import type { ReactNode } from 'react';

/** A link out of the app. It opens beside it, because an installed app has no way back from another page. */
export function Out({ href, children }: { href: string; children: ReactNode }) {
  return <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>;
}
