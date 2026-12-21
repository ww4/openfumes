import type { Facilities, Facility } from '@openfumes/protocol';

interface Look {
  /** One or two words, for a tile in the editor */
  short: string;
  yes: string;
  no: string;
  /** What the form asks about, when that is not the same as `yes` */
  ask?: string;
  /** Drawn in lines on a square of 24 */
  icon: string;
}

/** What each thing is called, and its picture. The order is that of the page: what decides where to stop comes first. */
export const FACILITY_LOOKS: Record<Facility, Look> = {
  trucks: { short: 'Semi trucks', yes: 'Semi trucks', no: 'No semi trucks', ask: 'Room for semi trucks', icon: 'M2 6h12v10H2zM14 10h4l4 3.5V16h-8M6.5 16a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM17.5 16a2 2 0 1 0 0 4 2 2 0 0 0 0-4z' },
  diesel: { short: 'Diesel', yes: 'Diesel', no: 'No diesel', icon: 'M4 21V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v16M3 21h12M4 10h10M14 13h2a2 2 0 0 1 2 2v2a1.5 1.5 0 0 0 3 0V9l-3-3' },
  def: { short: 'DEF', yes: 'DEF', no: 'No DEF', ask: 'DEF at the pump', icon: 'M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11zM9.5 14.5a2.5 2.5 0 0 0 2.5 2.5' },
  regular: { short: 'Regular', yes: 'Regular', no: 'No regular', icon: 'M4 21V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v16M3 21h12M4 10h10M14 13h2a2 2 0 0 1 2 2v2a1.5 1.5 0 0 0 3 0V9l-3-3' },
  midgrade: { short: 'Midgrade', yes: 'Midgrade', no: 'No midgrade', icon: 'M4 21V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v16M3 21h12M4 10h10M14 13h2a2 2 0 0 1 2 2v2a1.5 1.5 0 0 0 3 0V9l-3-3' },
  premium: { short: 'Premium', yes: 'Premium', no: 'No premium', icon: 'M4 21V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v16M3 21h12M4 10h10M14 13h2a2 2 0 0 1 2 2v2a1.5 1.5 0 0 0 3 0V9l-3-3' },
  taxfree_diesel: { short: 'Off-road diesel', yes: 'Off-road diesel', no: 'No off-road diesel', icon: 'M7 13.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7zM18 16a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM4 14V8h6l1.5 5H18l2 3.5M8 8V4h3.5v4M15 13V9' },
  ethanol_free: { short: 'Ethanol-free', yes: 'Ethanol-free', no: 'No ethanol-free', icon: 'M5 18h14l-1.5-3h-11zM9 15V9l3-4 3 4v6M3 21c2 0 2-1 4.5-1S10 21 12 21s2-1 4.5-1 2.5 1 4.5 1' },
  e85: { short: 'E85', yes: 'E85', no: 'No E85', icon: 'M4 21V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v16M3 21h12M4 10h10M14 13h2a2 2 0 0 1 2 2v2a1.5 1.5 0 0 0 3 0V9l-3-3' },
  unl88: { short: 'UNL88', yes: 'UNL88', no: 'No UNL88', icon: 'M4 21V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v16M3 21h12M4 10h10M14 13h2a2 2 0 0 1 2 2v2a1.5 1.5 0 0 0 3 0V9l-3-3' },
  kerosene: { short: 'Kerosene', yes: 'Kerosene', no: 'No kerosene', icon: 'M7 8h10v13H7zM9 8V5h6v3M12 12c-1.5 2-1.5 3.5 0 5 1.5-1.5 1.5-3 0-5z' },
  propane: { short: 'Propane fill', yes: 'Propane fill', no: 'No propane fill', icon: 'M8 6h8a3 3 0 0 1 3 3v9a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3V9a3 3 0 0 1 3-3zM10 6V3h4v3M12 10v6M9.5 13.5 12 16l2.5-2.5' },
  propane_exchange: { short: 'Tank exchange', yes: 'Propane tank exchange', no: 'No propane tank exchange', icon: 'M5 9h5v11H5zM14 9h5v11h-5zM6.5 9V6h2v3M15.5 9V6h2v3M8 4.5c2-2 6-2 8 0M16 2.5v2h-2' },
  open24: { short: '24 hours', yes: 'Open 24 hours', no: 'Not open all night', ask: 'Open 24 hours', icon: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7.5V12l3 2' },
  store: { short: 'Store', yes: 'Store', no: 'No store', icon: 'M4 10v10h16V10M3 10l2-6h14l2 6M3 10a3 3 0 0 0 6 0 3 3 0 0 0 6 0 3 3 0 0 0 6 0M10 20v-5h4v5' },
  toilets: { short: 'Restrooms', yes: 'Restrooms', no: 'No restrooms', icon: 'M7 3.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zM17 3.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zM4.5 9h5v6H8.5v6h-3v-6h-1zM17 9l-3 7h1.5v5h3v-5H20zM12 3v18' },
  showers: { short: 'Showers', yes: 'Showers', no: 'No showers', icon: 'M5 21V6a3 3 0 0 1 6 0v1M7.5 11a3.5 3.5 0 0 1 7 0zM8 14.5v1M11 14.5v1M14 14.5v1M8 18.5v1M11 18.5v1M14 18.5v1' },
  air: { short: 'Air', yes: 'Air for tires', no: 'No air for tires', icon: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM12 4v2M12 18v2M4 12h2M18 12h2' },
  carWash: { short: 'Car wash', yes: 'Car wash', no: 'No car wash', icon: 'M4 18v-4l2-4h12l2 4v4zM4 14h16M7 18v2M17 18v2M7 4v2M12 3v3M17 4v2' },
  atm: { short: 'ATM', yes: 'ATM', no: 'No ATM', icon: 'M3 6h18v12H3zM12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM6 9v0M18 15v0' },
  payAtPump: { short: 'Pay at pump', yes: 'Pay at the pump', no: 'Pay inside', ask: 'Pay at the pump', icon: 'M4 21V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v16M3 21h12M7 7h4M17 10h5v7h-5zM17 13h5' },
  cards: { short: 'Cards', yes: 'Takes cards', no: 'No cards', ask: 'Takes cards', icon: 'M3 5h18v14H3zM3 10h18M7 15h4' },
  cash: { short: 'Cash', yes: 'Takes cash', no: 'No cash', ask: 'Takes cash', icon: 'M12 3v18M16.5 7.5C16 6 14.5 5 12 5c-2.8 0-4.5 1.3-4.5 3.3 0 4.7 9.5 2.3 9.5 7.2 0 2.2-2 3.5-5 3.5-2.8 0-4.6-1.2-5-3' },
  selfService: { short: 'Self-serve', yes: 'Self-service', no: 'An attendant fills up', ask: 'Self-service pumps', icon: 'M12 3.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7zM5 20.5c.5-3.6 3.4-6 7-6s6.5 2.4 7 6' },
};

/** The picture of one thing. The words beside it say the same, so it is only for show. */
export function FacilityIcon({ facility }: { facility: Facility }) {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={FACILITY_LOOKS[facility].icon} />
    </svg>
  );
}

/** The editor's sections, in the order of the page. Fuels first, and what trucks need last, or first in truck mode. */
const SECTIONS: { name: string; facilities: Facility[] }[] = [
  { name: 'Fuels', facilities: ['regular', 'midgrade', 'premium', 'diesel', 'def', 'taxfree_diesel', 'ethanol_free', 'e85', 'unl88', 'kerosene', 'propane', 'propane_exchange'] },
  { name: 'At the station', facilities: ['open24', 'store', 'toilets', 'air', 'carWash', 'atm'] },
  { name: 'Paying', facilities: ['payAtPump', 'cards', 'cash', 'selfService'] },
  { name: 'For trucks', facilities: ['trucks', 'showers'] },
];

export function sectionsFor(trucks: boolean): { name: string; facilities: Facility[] }[] {
  return trucks ? [SECTIONS[3]!, SECTIONS[0]!, SECTIONS[1]!, SECTIONS[2]!] : SECTIONS;
}

/** Every facility, in the order the page shows them. */
export const facilityOrder = (trucks: boolean): Facility[] => sectionsFor(trucks).flatMap((s) => s.facilities);

/** What a tile says: here, not here, or not known. */
export type Answer = 'yes' | 'no' | 'unknown';

/** A tap moves a tile on: here, then not here, then not sure again. */
export const nextAnswer = (answer: Answer): Answer => (answer === 'unknown' ? 'yes' : answer === 'yes' ? 'no' : 'unknown');

export const answerOf = (facilities: Facilities, facility: Facility): Answer =>
  facilities[facility] === undefined ? 'unknown' : facilities[facility] ? 'yes' : 'no';

/** What someone changed. Setting a tile back to not sure says nothing, since there is no vote for that. */
export function changedAnswers(before: Facilities, after: Partial<Record<Facility, Answer>>): Facilities {
  const changed: Facilities = {};
  for (const [facility, answer] of Object.entries(after) as [Facility, Answer][]) {
    if (answer !== 'unknown' && answer !== answerOf(before, facility)) changed[facility] = answer === 'yes';
  }
  return changed;
}

/** `Love's store list`, said the way a person would. The truck scales' list is of places, not stores. */
export function listName(chain: string): string {
  return chain === 'CAT Scale' ? 'the CAT Scale list' : `${chain} store list`;
}

/** The same, to start a sentence with */
export const ListName = (chain: string): string => listName(chain).replace(/^t/, 'T');
