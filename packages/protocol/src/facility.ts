/** What a station can have besides gas. `trucks` is room for semis to get in, fuel and get out again. */
export const FACILITIES = ['trucks', 'diesel', 'def', 'showers', 'toilets'] as const;
export type Facility = (typeof FACILITIES)[number];

export function isFacility(s: string): s is Facility {
  return (FACILITIES as readonly string[]).includes(s);
}

/** Whether a station has each of them. What nobody knows is left out. */
export type Facilities = Partial<Record<Facility, boolean>>;
