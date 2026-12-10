import { formatPrice } from '../format.js';

/** A price set the way station signs set it, with the tenths of a cent raised. Read aloud as a plain amount. */
export function Price({ mills }: { mills: number }) {
  const text = formatPrice(mills);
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
