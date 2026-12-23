import { COUNTRIES, type Country } from '@openfumes/protocol';
import { formatPrice } from '../format.js';

/**
 * A price set the way station signs set it: in the US with the tenths of a cent raised, in Canada in cents, with what it is
 * per. Read aloud as a plain amount.
 */
export function Price({ mills, country }: { mills: number; country: Country }) {
  const text = formatPrice(mills, country);
  if (!COUNTRIES[country].finalNine) {
    return (
      <span className="price">
        <span className="visually-hidden">{text} cents a litre</span>
        <span aria-hidden="true">{text}<small>¢/L</small></span>
      </span>
    );
  }
  return (
    <span className="price">
      <span className="visually-hidden">{text}</span>
      <span aria-hidden="true">
        {text.slice(0, -1)}
        <sup>{text.slice(-1)}</sup>
      </span>
    </span>
  );
}

/** Stands where a price would be when nobody has reported one. */
export function NoPrice() {
  return (
    <span className="no-price">
      <span className="visually-hidden">No price</span>
      <span aria-hidden="true">- - -</span>
    </span>
  );
}
