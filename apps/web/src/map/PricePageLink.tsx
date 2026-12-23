import type { StationView } from '@openfumes/scorer/views';

export type PricePage = NonNullable<StationView['pricePage']>;

/** The page to offer: only while no driver has reported a price here in the last 24 hours */
export function pricePageFor({ pricePage, prices }: StationView): PricePage | null {
  return pricePage && !prices.some((p) => p.freshness === 'fresh') ? pricePage : null;
}

/** What to do once the page is open. The words match what a visitor sees there. */
const WHERE: Record<NonNullable<PricePage['kind']> | 'store', (chain: string) => string> = {
  store: (chain) => `${chain} posts this station's prices on its own website.`,
  below: (chain) => `${chain} posts this station's prices on its own website. Scroll down there to see them.`,
  first: (chain) => `${chain} posts this station's prices in its station finder. It should be the first one listed.`,
  all: (chain) => `${chain} posts the prices of all its stations on one page. Look for this one there.`,
  pick: (chain) => `${chain} posts prices on its own website. Look up this station there to see them.`,
};

/** The same where the text beside the box already says that the chain posts its prices */
const HOW: Partial<typeof WHERE> = {
  below: () => 'Scroll down there to see the prices.',
  first: () => 'This station should be the first one listed.',
  all: () => 'All its stations are on one page. Look for this one there.',
  pick: () => 'Look up this station there to see its prices.',
};

/**
 * A box that opens the store's own page with its prices. All of it is the link, for thumbs. It opens beside the app, so
 * the app stays as it was, and nothing asks the chain's website for anything before the tap. `introduced` is for where the
 * text beside it already says whose prices these are.
 */
export function PricePageLink({ page: { chain, site, url, kind }, introduced = false, onLeave }: { page: PricePage; introduced?: boolean; onLeave?: (() => void) | undefined }) {
  const where = (introduced ? HOW : WHERE)[kind ?? 'store']?.(chain);
  return (
    <a className="price-page" href={url} target="_blank" rel="noopener noreferrer" onClick={onLeave}>
      <strong>See prices on {site}{'\u00a0'}<span aria-hidden="true">↗</span></strong>{' '}
      {where && <><span>{where}</span>{' '}</>}
      <span className="visually-hidden">Opens in a new tab</span>
    </a>
  );
}
