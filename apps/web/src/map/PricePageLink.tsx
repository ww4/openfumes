import type { StationView } from '@openfumes/scorer/views';

type PricePage = NonNullable<StationView['pricePage']>;

/** The page to offer: only while no driver has reported a price here in the last 24 hours */
export function pricePageFor({ pricePage, prices }: StationView): PricePage | null {
  return pricePage && !prices.some((p) => p.freshness === 'fresh') ? pricePage : null;
}

/**
 * A box that opens the store's own page with its prices. All of it is the link, for thumbs. It opens beside the app, so
 * the app stays as it was, and nothing asks the chain's website for anything before the tap.
 */
export function PricePageLink({ page: { chain, site, url, kind }, onLeave }: { page: PricePage; onLeave?: (() => void) | undefined }) {
  return (
    <a className="price-page" href={url} target="_blank" rel="noopener noreferrer" onClick={onLeave}>
      <strong>See prices on {site}{'\u00a0'}<span aria-hidden="true">↗</span></strong>{' '}
      <span>
        {kind === 'all' ? `${chain} posts the prices of all its stations on one page. Look for this one there.`
          : kind === 'pick' ? `${chain} posts prices for one station at a time. Pick this one there.`
          : `${chain} posts this station's prices on its own website.`}
        {kind === 'details' && ' Tap “View Details” there.'}
      </span>{' '}
      <span className="visually-hidden">Opens in a new tab</span>
    </a>
  );
}
