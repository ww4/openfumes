import { KIND_ZAP_RECEIPT } from '@openfumes/protocol';
import { SimplePool } from 'nostr-tools/pool';
import { publish } from '../outbox/publish.js';
import { allRelays } from '../relay/profile.js';

const WAIT_MS = 60_000;

/**
 * Wait for the receipt of a payment and pass it to the app's own relay, where the scorer looks for it. The reporter's
 * wallet service publishes it, but may not be able to reach that relay. It is signed, so who passes it on is no matter.
 */
export function forwardReceipt(claimId: string): void {
  const pool = new SimplePool();
  const relays = allRelays();
  const stop = () => {
    sub.close();
    pool.close(relays);
  };
  const sub = pool.subscribe(relays, { kinds: [KIND_ZAP_RECEIPT], '#e': [claimId] }, {
    onevent: (event) => void publish(event),
  });
  setTimeout(stop, WAIT_MS);
}
