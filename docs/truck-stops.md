# Finding truck stops

Truck mode shows stations known to have room for semi trucks: OpenStreetMap's `hgv` and `fuel:HGV_diesel` tags, and
drivers who agree. The big chains are mostly tagged. Independent truck stops often are not, and some are not on the map at
all. This is how OpenFumes finds them and asks drivers.

## What drivers see

- **"Can a semi fill up here?"** on a station that may be a truck stop and that nobody has answered for yet. Yes or No
  sends the same answer as the "At this station" box (kind 3667, `trucks`). Two drivers who agree settle it, and the
  station is then in truck mode, or stays out of it. The card says why the station is asked about.
- **Sats for an answer.** Anyone can pledge sats for whoever settles it: the pledge form has "Whether semis can fill up
  here" beside the fuels. The second driver to agree wins, yes or no, so nobody gains by answering one way. The pledger
  pays from their own wallet, as with any pledge; see the spec, kind 3662 and 3663.
- **Possible truck stops around here**, under the Truck Mode banner: the stations in view that still need an answer,
  most likely first, with any sats offered.
- **A truck stop that is not on the map**, also under the banner. As for any station, the driver leaves a note on
  OpenStreetMap, here with a text to start from that says what truck drivers need. A local mapper adds it, and the next
  nightly update brings it in.

Answers that two drivers agree on, and that they let OpenStreetMap have, are offered on the admin page under **Changes for
OpenStreetMap** as `hgv=yes` or `hgv=no`, like any other answer (see [osm.md](osm.md)). Mind the truck stops drawn as two
stations there, car pumps and truck pumps.

## The list of possible truck stops

The list ships with the code as `data/truck-questions.ndjson.xz` (1,632 stations, December 2026). The scorer reads
`TRUCK_QUESTIONS_PATH` (by default `truck-questions.ndjson` beside the station list) at start; unpack it with
`unxz -k data/truck-questions.ndjson.xz` when running from a checkout. Without the file, nothing is asked. One JSON
object a line:

```json
{"station": "osm:way/123", "priority": 12, "sources": ["osm_score", "atp"]}
```

A line may also have `"name"` and `"from"`: the name a store list in All The Places gives the station, and whose list
that is, such as `"name": "Frankfort Truck Stop (Midway)", "from": "Valero"`. Where OpenStreetMap has no name for the
station, the app shows that one, says it is from that store list, and search finds it, until drivers agree on a name.
It never goes to OpenStreetMap. Only names from All The Places (CC0) go here.

`sources` says what the hint rests on, and the app puts it in words:

| Source | Meaning |
| --- | --- |
| `osm_score` | What is around the station on OpenStreetMap: a junction with a motorway, truck parking, a CAT scale, showers, a truck wash, a name like "travel plaza" |
| `atp` | A brand's or network's own store list in [All The Places](https://www.alltheplaces.xyz) (CC0) marks it for trucks or names it a truck stop |
| `natsn_lead` | A truck stop network's directory lists it. A lead only: never in the shipped list |

**What the shipped list rests on.** Only two open sources: OpenStreetMap itself (ODbL, the same data as the station
list) and the brands' and Roady's own store lists as [All The Places](https://www.alltheplaces.xyz) publishes them (CC0).
It holds station ids and those two source names, nothing else. No proprietary data went into it: leads from truck stop
directories, apps or forums are kept apart, by whoever made the list, and never ship.

The list is made outside the app. Rules for what goes into it:

- **Leads, not data.** A locator, app or forum can tell us a station may be a truck stop. Nothing from it is copied into
  OpenFumes or OpenStreetMap. A driver's answer, or a person looking at imagery that OpenStreetMap may use (Esri, Bing,
  Mapillary, Panoramax), the business's own website or public records, is what confirms it. Not Google Maps or Street View.
- **Respect the source's terms and robots.txt.** Roady's, Trucker Path and Mudflap do not allow collecting their lists.
- **Stations only.** Every line names a station OpenFumes already has. A truck stop missing from OpenStreetMap goes there
  first, through a note or a mapper.

To change the list, replace the file and restart the scorer (`systemctl restart openfumes-scorer`).
