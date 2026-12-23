# How the event numbers were picked

Every Nostr event has a kind, a number that says what it is. Nobody hands these numbers out, so two apps can pick the same one without knowing. OpenFumes used 1573 to 1579 and 31573 until December 2026. Then a sticker trading app turned out to use five of those, and someone else the last one.

| Kind | What it is | Before |
| --- | --- | --- |
| 3660 | Fuel price report | 1573 |
| 3661 | Points award | 1574 |
| 3662 | Pledge | 1575 |
| 3663 | Claim | 1576 |
| 3664 | Station name | 1577 |
| 3665 | Account move | 1578 |
| 3666 | Charging price report | 1579 |
| 3667 | What a station has | |
| 33660 | Station price | 31573 |
| 33668 | Events the scorer vouches for | |
| 33669 | Watch list with a reward | |

The first and 33660 say in their `currency` and `unit` tags what the prices are in. Another country needs no kind of its own: a relay is asked for an area, and the area says which country.

3668, 3669 and 33661 to 33666 are kept for later. 33667 has a few events from a post scheduler.

## What was checked on 2026-12-11

- **The relays themselves.** 2,672 public addresses came from relay monitors and from people's relay lists, and 1,732 of them let us connect. Each was asked for 3660 to 3669 and 33660 to 33669, one kind at a time. 1,352 answered all twenty questions, and none had an event of 3660 to 3669 or of 33660. The same run asked for 1576 and 1577, the sticker app's kinds, and found them on about 60 relays, so the questions do find what is there.
- **The [NIPs repository](https://github.com/nostr-protocol/nips)**: its table of kinds and the changes in the 1,930 pull requests that could be fetched, open or closed.
- **Lists of kinds**: the [registry of kinds](https://github.com/nostr-protocol/registry-of-kinds) and its pull requests, [nostrbook](https://nostrbook.dev/kinds), and the [monitor of undocumented kinds](https://undocumented.nostrkinds.info/).

Relays that ask for a login or a payment could not be checked, and relays may delete old events. So this shows that nobody visibly uses the numbers, not that nobody ever did.

## Adding a kind

Take the next one here that is free. Ask relays about it first, one kind at a time: some relays answer with nothing when asked for several at once. An empty answer from one relay proves little.

## The place tag

The place moved at the same time, from a `station` or `charger` tag to the `i` tag of [NIP-73](https://github.com/nostr-protocol/nips/blob/master/73.md). Relays can be searched only by tags with one letter, so nobody could ask for the prices at one station.
