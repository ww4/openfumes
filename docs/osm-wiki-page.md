# The page on the OpenStreetMap wiki

For `https://wiki.openstreetmap.org/wiki/Organised_Editing/Activities/OpenFumes`. It is wiki markup, ready to paste. If the start date moves, change it here and in [osm-notice.md](osm-notice.md).

```
'''OpenFumes''' adds names and facilities of gas stations in the United States, from what drivers saw there.

== Who we are ==
[https://openfumes.org OpenFumes] is a free, open-source app where drivers report gas prices. Its stations come from OpenStreetMap. It is run by a volunteer, with no company behind it. The code is at https://github.com/ww4/openfumes.

Contact: [[User:OpenFumes|OpenFumes]] on OpenStreetMap, or hello@openfumes.org

Account used for the edits: [https://www.openstreetmap.org/user/OpenFumes OpenFumes]

== What we add ==
About one in six US gas stations in OpenStreetMap has no name or brand, and few say whether they have restrooms, air or room for trucks. Drivers who stop there know. We add, only to existing <code>amenity=fuel</code> objects:

* <code>name</code>, where there is no name or brand
* <code>hgv</code>
* fuels: <code>fuel:octane_87</code>, <code>fuel:octane_89</code>, <code>fuel:diesel</code>, <code>fuel:adblue</code>, <code>fuel:taxfree_diesel</code> (dyed off-road diesel), <code>fuel:ethanol_free</code>, <code>fuel:e85</code>, <code>fuel:e15</code> (sold as UNL88), <code>fuel:kerosene</code>, <code>fuel:propane</code> (filling a tank, not tank exchange). Premium is left out, because it is 91, 92 or 93 depending on the region
* <code>toilets</code>, <code>shower</code>, <code>compressed_air</code>, <code>car_wash</code>, <code>atm</code>, <code>shop=convenience</code>
* <code>payment:credit_cards</code>, <code>payment:cash</code>, <code>self_service</code>
* <code>opening_hours=24/7</code>

Each is <code>yes</code> or <code>no</code>, except that a "no" is never sent for <code>shop</code> or <code>opening_hours</code>. A tag is only sent where OpenStreetMap does not already say the same, also under a common other spelling such as <code>fuel:DEF</code> or <code>payment:cards</code>. We do not add, move or delete stations.

== How it works ==
# A driver answers questions in the app about a station they are at. They are told to answer only what they have seen there. A name needs at least one driver who saw it at the station.
# A second driver has to say the same.
# A person, not a program, looks at each change beside what OpenStreetMap says now, and approves or rejects it.
# The approved ones are uploaded in small changesets, separate for places far apart.

Nothing is copied from other maps, directories or websites. Drivers agree before they send an answer that it may be added to OpenStreetMap.

If someone undoes one of our changes, we do not make it again.

== Finding our edits ==
Every changeset has the hashtag <code>#openfumes</code>, <code>created_by=OpenFumes</code> and <code>source=survey</code>.

== Timeline ==
Edits start on January 4, 2027 at the earliest, and go on as drivers report. We expect a few dozen a week at first.

== Rewards ==
Drivers get points in the app for prices and for naming a station that had no name: 15 for the first to give the name and 3 for the second, only once they agree. Points are shown on a leaderboard and cannot be exchanged for anything. There are no points for facilities. The person who approves edits gets nothing for them.

== Problems ==
Please comment on the changeset, or write to hello@openfumes.org. We read both, and we will stop and fix our edits if something is wrong.
```
