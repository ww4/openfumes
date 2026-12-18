# The notice to the OpenStreetMap community

For the United States category on https://community.openstreetmap.org (the forum takes Markdown). Post it at least two weeks before the first edit. If the start date moves, change it here and in [osm-wiki-page.md](osm-wiki-page.md).

Title:

```
Planned: names and facilities of US gas stations, seen by drivers (OpenFumes)
```

Body:

```
Hi all,

We run [OpenFumes](https://openfumes.org), a free, open-source app where drivers report gas prices. Its stations come from OpenStreetMap, and we'd like to give back what our drivers learn about them. We plan to start on January 4, 2027, and we'd like to hear what you think first.

**What:** tags on existing `amenity=fuel` objects in the US. Names where there is no name or brand, the fuels sold, and facilities such as `toilets`, `compressed_air`, `hgv` and `fuel:adblue`. No new, moved or deleted stations.

**How:** two drivers have to say the same about a station, from what they saw there. Then a person looks at each change by hand before it is uploaded. Nothing comes from other maps or websites, and drivers agree to the contribution.

**How much:** a few dozen edits a week at first, from one account, [OpenFumes](https://www.openstreetmap.org/user/OpenFumes), with the hashtag #openfumes.

The details are on the wiki: https://wiki.openstreetmap.org/wiki/Organised_Editing/Activities/OpenFumes

Three questions we'd like your view on:

1. Truck stops are often mapped as two `amenity=fuel` objects, with `hgv=no` on the car pumps and `hgv=yes` on the truck pumps. We leave those alone. Is that the mapping you want to keep?
2. For diesel exhaust fluid we would use `fuel:adblue=yes`, which is far more common than `fuel:DEF=yes`. Any objection in the US?
3. For the fuels, we use `fuel:octane_87` and `fuel:octane_89` for regular and midgrade, `fuel:e15` for UNL88, `fuel:ethanol_free`, and `fuel:taxfree_diesel` for dyed off-road diesel. Premium is left out, since it is 91 to 93 depending on the region. Are these the keys you'd want?

Thanks,
OpenFumes (hello@openfumes.org)
