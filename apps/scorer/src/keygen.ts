import { generateSecretKey, getPublicKey } from 'nostr-tools/pure';

// Prints a new key for the scorer, as lines for its environment file.
const secretKey = generateSecretKey();
console.log(`# Public key: ${getPublicKey(secretKey)}`);
console.log(`SCORER_SECRET_KEY=${Buffer.from(secretKey).toString('hex')}`);
