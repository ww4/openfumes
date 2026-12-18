# Draft: the page on the OpenStreetMap wiki

For `https://wiki.openstreetmap.org/wiki/Organised_Editing/Activities/OpenFumes`. Not posted yet. Fill in what is in [brackets].

---

**OpenFumes** adds names and facilities of gas stations in the United States, from what drivers saw there.

## Who we are

[OpenFumes](https://openfumes.org) is a free, open-source app where drivers report gas prices. Its stations come from OpenStreetMap. It is run by [name], a volunteer, with no company behind it. The code is at https://github.com/ww4/openfumes.

Contact: [OpenStreetMap user name], or [email address]

Account used for the edits: [OpenFumes]

## What we add

About one in six US gas stations in OpenStreetMap has no name or brand, and few say whether they have restrooms, air or room for trucks. Drivers who stop there know. We add, only to existing `amenity=fuel` objects:

* `name`, where there is no name or brand
* `hgv`
* fuels: `fuel:octane_87`, `fuel:octane_89`, `fuel:diesel`, `fuel:adblue`, `fuel:taxfree_diesel` (dyed off-road diesel), `fuel:ethanol_free`, `fuel:e85`, `fuel:e15` (sold as UNL88), `fuel:kerosene`, `fuel:propane` (filling a tank, not tank exchange). Premium is left out, because it is 91, 92 or 93 depending on the region
* `toilets`, `shower`, `compressed_air`, `car_wash`, `atm`, `shop=convenience`
* `payment:credit_cards`, `payment:cash`, `self_service`
* `opening_hours=24/7`

Each is `yes` or `no`, except that a "no" is never sent for `shop` or `opening_hours`. A tag is only sent where OpenStreetMap does not already say the same, also under a common other spelling such as `fuel:DEF` or `payment:cards`. We do not add, move or delete stations.

## How it works

1. A driver answers questions in the app about a station they are at. They are told to answer only what they have seen there. A name needs at least one driver who saw it at the station.
2. A second driver has to say the same.
3. A person, not a program, looks at each change beside what OpenStreetMap says now, and approves or rejects it.
4. The approved ones are uploaded in small changesets, separate for places far apart.

Nothing is copied from other maps, directories or websites. Drivers agree before they send an answer that it may be added to OpenStreetMap.

If someone undoes one of our changes, we do not make it again.

## Finding our edits

Every changeset has the hashtag `#openfumes`, `created_by=OpenFumes` and `source=survey`.

## Timeline

Edits start on [date, at least two weeks after the notice] and go on as drivers report. We expect a few dozen a week at first.

## Rewards

Drivers get points in the app for prices and for naming a station that had no name: 15 for the first to give the name and 3 for the second, only once they agree. Points are shown on a leaderboard and cannot be exchanged for anything. There are no points for facilities. The person who approves edits gets nothing for them.

## Problems

Please comment on the changeset, or write to us. We read both, and we will stop and fix our edits if something is wrong.
