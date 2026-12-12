// Checks the project account's secret key and prints it as the admin page reads it. Run by openfumes-answers-setup.
// With PROFILE set, also gives the account a profile, unless it has one already.
import { makeRelays, npub, readKey, sign } from './nostr.mjs';

const stop = (why) => { console.error(why); process.exit(1); };
const { ANSWER_NSEC, PROFILE, PUBLIC_URL, ANSWER_RELAYS } = process.env;

let account;
try { account = readKey(ANSWER_NSEC); } catch (error) { stop(error.message); }
console.error(`The account is ${npub(account.pubkey)}`);

if (PROFILE) {
  const relays = makeRelays(ANSWER_RELAYS ? ANSWER_RELAYS.split(',') : undefined);
  const has = await relays.query({ kinds: [0], authors: [account.pubkey] });
  if (has.length) console.error('It has a profile already, so that was left as it is');
  else {
    const host = new URL(PUBLIC_URL).host;
    const profile = {
      name: 'OpenFumes',
      display_name: 'OpenFumes',
      about: 'The project account of OpenFumes, the open source map of gas prices that drivers report. Questions about the app are answered here, and a person reads every reply before it goes out.',
      website: PUBLIC_URL,
      picture: `${PUBLIC_URL}/logo.png`,
      nip05: `openfumes@${host}`,
    };
    // Not a reason to stop: the profile can also be set in any Nostr app.
    await relays.publish(sign({ kind: 0, created_at: Math.floor(Date.now() / 1000), tags: [], content: JSON.stringify(profile) }, account.secret))
      .then((took) => console.error(`Profile sent to ${took.length} relays`), (error) => console.error(`The profile was not sent (${error.message}). Set it in a Nostr app instead`));
  }
}
process.stdout.write(`ANSWER_KEY=${Buffer.from(account.secret).toString('hex')}\nANSWER_PUBKEY=${account.pubkey}\n`);
