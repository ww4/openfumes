// Every number in the scoring rules lives here. Changing one means a new RULES_VERSION, from a moment that is still to come
// (V3_FROM), so that what was scored before stays the same. Adding a country does not, as long
// as nothing changes for the stations of the others: every result there stays the same.
// Times are in seconds and prices in mills (thousandths of a dollar), per gallon in the US and per litre in Canada.

import type { Country } from '@openfumes/protocol';

export const RULES_VERSION = 'v3';
/**
 * Reports made from this moment on are scored by v3, and earlier ones by v2, whenever that is done. So points and claims
 * already given stay as they were, with the same event ids, when a scorer starts again or is rebuilt from the relay.
 * It must be later than the moment a server first runs this code: a report made in between would be scored by v2 when
 * it comes and by v3 after a restart.
 */
export const V3_FROM = 1_799_366_400; // 2027-01-08 00:00 UTC
/** The version of the rules for something made at a time, which is in every event the scorer signs */
export const rulesAt = (createdAt: number): string => (createdAt < V3_FROM ? 'v2' : createdAt < CHARGE_LIMITS_FROM || CHARGE_LIMITS_FROM === V3_FROM ? RULES_VERSION : 'v4');
/**
 * From when charging prices are under the limits below, and count towards them. The same moment as V3_FROM, as long as this
 * code first runs on a server before that. If it does not, put a moment here that is still to come, and leave V3_FROM as
 * it is: what the scorer signs from then on is `v4`, and nothing given under v3 changes.
 */
export const CHARGE_LIMITS_FROM: number = V3_FROM;

/** Points and rewards are for this many different places, stations and chargers together, per person in any EARNING_WINDOW_S. More prices count, and earn nothing. */
export const EARNING_STATIONS = 100;
export const EARNING_WINDOW_S = 86_400;
/** A report earns nothing when getting there from another one would have taken more than this, in a straight line */
export const EARNING_SPEED_MPS = 44.704; // 100 miles an hour
/**
 * and it is this much further than that. A price that is typed has the time of typing, so someone who enters what they
 * saw on the way has several stations at one moment. Ten miles is about ten minutes of driving.
 */
export const EARNING_SPEED_SLACK_M = 16_093; // 10 miles

export const MAX_FUTURE_SKEW_S = 600;
export const MAX_OBSERVED_AGE_S = 86_400;
/** Accepted range as a multiple of the regional reference price */
export const BAND_LOW = 0.5;
export const BAND_HIGH = 1.6;
/** Accepted range when there is no reference price, in the US */
export const ABS_MIN_MILLS = 1000;
export const ABS_MAX_MILLS = 9990;
/**
 * The same by country. In Canada it is 50.0 to 500.0 cents a litre, about a third of an ordinary price and three times one.
 * Diesel has been 283 cents on average in one Ontario city, and the far north pays more. It still stops a price per gallon,
 * about 6.00, and one with a digit missing.
 */
export const ABS_LIMITS_MILLS: Record<Country, readonly [low: number, high: number]> = { US: [ABS_MIN_MILLS, ABS_MAX_MILLS], CA: [500, 5000] };
export const THROTTLE_S = 1800;

/** 2.89 and 2.899 are the same price */
export const MATCH_TOLERANCE_MILLS = 11;
/**
 * The same by country. A cent a litre is a real difference in Canada, and signs there show every digit, so only two
 * tenths of a cent either way is the same price.
 */
export const MATCH_TOLERANCE_BY_COUNTRY: Record<Country, number> = { US: MATCH_TOLERANCE_MILLS, CA: 2 };
export const CONFIRM_WINDOW_S = 86_400;
export const CONFIRM_REPEAT_S = 43_200;

/**
 * Prices read this close together are about the same moment. When they differ, a receipt is right over a photo of the
 * pump, and that over a photo of the sign.
 */
export const OUTRANKS_S = 3600;
/** How long a pump that charged something other than it showed is warned about, after it was last seen */
export const PUMP_WARNING_S = 604_800; // 7 days

/** Someone who had reports accepted on this many different days, in UTC, can get passes for anonymous reports */
export const PASS_MIN_DAYS = 3;
/** Only days this recent count */
export const PASS_DAYS_WINDOW_S = 7_776_000; // 90 days
/** How many passes one person gets in any PASS_PERIOD_S */
export const PASSES_PER_PERIOD = 10;
export const PASS_PERIOD_S = 604_800; // 7 days

export const FRESH_S = 86_400;
export const AGING_S = 259_200;
export const STALE_S = 1_209_600;

export const POINTS_CHANGE = 10;
export const POINTS_CONFIRM = 3;
export const POINTS_BONUS = 5;
/** POINTS_CHANGE is multiplied by this, from the freshness of the price being replaced */
export const STALENESS_MULTIPLIER = { fresh: 1, aging: 2, stale: 3, expired: 3 } as const;

/** A station's name counts once this many people give the same one */
export const NAME_CONFIRM_PEOPLE = 2;
/** For the first of them, once the name counts */
export const POINTS_NAME = 15;
/** For the second */
export const POINTS_NAME_CONFIRM = 3;
/** How many names still waiting for a second person are offered at a station */
export const NAME_SUGGESTIONS_SHOWN = 3;
/** How many pages are linked as evidence for a name */
export const NAME_LINKS_SHOWN = 3;

/** What a station has counts as known from drivers once this many people say the same */
export const FACILITY_CONFIRM_PEOPLE = 2;

/** Charging prices change far less often than gas prices, so they stay good for longer. */
export const CHARGE_FRESH_S = 604_800; // 7 days
export const CHARGE_AGING_S = 2_592_000; // 30 days
export const CHARGE_STALE_S = 7_776_000; // 90 days
/** Half a cent either way is the same charging price */
export const CHARGE_TOLERANCE_MILLS = 5;
/** The lowest and highest charging price accepted, by what it is per */
export const CHARGE_BANDS = { kwh: [50, 2000], minute: [10, 3000], hour: [100, 60_000] } as const;
export const CHARGE_MAX_SESSION_MILLS = 20_000;

export const PLEDGE_MIN_SATS = 21;
export const PLEDGE_MAX_SATS = 50_000;
export const PLEDGE_MAX_TTL_S = 2_592_000; // 30 days
/** After this long without payment, a claim counts against the pledger */
export const CLAIM_PAY_WINDOW_S = 1_209_600; // 14 days
/** How many keys one person can have moved through, which keeps looking them up cheap */
export const MAX_KEYS_PER_PERSON = 16;
/** Who had reports accepted on this many different days, in UTC, counts as established. Keys are free, but time is not. */
export const ESTABLISHED_MIN_DAYS = 3;
/** and with at least this long from the first to the last, since three dates can fall within little more than a day */
export const ESTABLISHED_MIN_SPAN_S = 604_800; // 7 days
/** A pledger is verified after paying this many different established people */
export const VERIFIED_MIN_PEOPLE = 3;
/** and while at least this share of the claims that came due were paid */
export const VERIFIED_MIN_SHARE = 0.9;
/** Someone can let their app pay reporters with this many points without asking */
export const AUTOPAY_MIN_POINTS = 100;
/** and by default it then pays at most this much in any 24 hours */
export const AUTOPAY_DAILY_SATS = 1000;

/** Limits on lists with automatic rewards, so that one event cannot make the scorer do unbounded work */
export const BOUNTY_LIST_MAX_STATIONS = 500;
/** How many lists with rewards one person can have on at once */
export const BOUNTY_LISTS_PER_PERSON = 20;
/** No station gets more than this from one list, which is far less than a pledge may be: these are thank-yous */
export const BOUNTY_MAX_SATS = 5000;
export const BOUNTY_MIN_AFTER_S = 86_400; // 1 day
export const BOUNTY_MAX_AFTER_S = 2_592_000; // 30 days
export const BOUNTY_MAX_CAP_SATS = 1_000_000;
