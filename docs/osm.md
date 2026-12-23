# Giving back to OpenStreetMap

The station list comes from [OpenStreetMap](https://www.openstreetmap.org). When drivers agree on a station's name or on what it has, that can go back there, where everyone can use it. A person looks at every change first. Nothing is sent by itself.

This is for stations in the United States only. The notice went to the American community, so what drivers say about Canadian stations stays in OpenFumes. The scorer leaves them out of what it gives the admin page, and the admin page leaves them out again. Canada has a [community of its own](https://community.openstreetmap.org/c/communities/ca/69), which would need the same notice first.

## What is offered

The admin page lists a change when all of this is true:

- At least two people said the same, and agreed that OpenStreetMap gets it. The app tells them before they send.
- For a name, at least one of them saw it at the station. Names that rest on links or receipts alone are not offered.
- OpenStreetMap does not say it already. The page asks it each time the list is opened, and again before sending.
- Nobody chose **Do not send** for it before, and it was not sent before. If someone in OpenStreetMap undoes a change, it is not offered again.
- No mapper changed it in OpenStreetMap after the drivers said it. A mapper's change counts from the night the station list first had it, and is never argued with from here.

**OpenStreetMap changed what drivers said** lists where that happened. It is there to see, and nothing is sent. Station pages in the app link to the station on OpenStreetMap and its history, so a driver who disagrees can take it up with the mapper there.

| In the app | Tag |
| --- | --- |
| Name | `name` |
| Semi trucks | `hgv` |
| Regular, midgrade | `fuel:octane_87`, `fuel:octane_89`. Premium is not sent, because it is 91, 92 or 93 depending on the region |
| Diesel, DEF, off-road diesel | `fuel:diesel`, `fuel:adblue`, `fuel:taxfree_diesel` |
| Ethanol-free, E85, UNL88 | `fuel:ethanol_free`, `fuel:e85`, `fuel:e15` |
| Kerosene, propane fill | `fuel:kerosene`, `fuel:propane` |
| Open 24 hours | `opening_hours=24/7`. A no is not sent, because it does not say the hours |
| Store | `shop=convenience`. A no is not sent |
| Restrooms, showers | `toilets`, `shower` |
| Air, car wash, ATM | `compressed_air`, `car_wash`, `atm` |
| Takes cards, takes cash | `payment:credit_cards`, `payment:cash` |
| Self-service | `self_service` |

Pay at the pump and propane tank exchange have no tag there, so they stay in OpenFumes.

## Stations missing from the map

The app does not add stations, except the truck stops above. A driver at one that the map does not have taps **Station not on the map?** under "Which station?". The app first shows the stations it has within 150 m, in case it is one of those. If not, it opens OpenStreetMap's page for leaving a [note](https://wiki.openstreetmap.org/wiki/Notes), at the driver's location. Notes need no account. A local mapper checks the note and adds the station, and the nightly update of the station list brings it into the app. Nothing passes through OpenFumes, so there is nothing to approve here.

## Truck stops from the chains' store lists

The app also marks truck stops from the chains' own store lists, as [All The Places](https://www.alltheplaces.xyz) collects them (CC0; see the README). This is the app's own data, kept apart from OpenStreetMap's:

- **A station OpenStreetMap has, without `hgv`.** The app shows it as a truck stop, and its page says "Truck stop info from Love's store list. Been here? Confirm it." OpenStreetMap's tags stay as they are, and where it says `hgv=no` that stands. When two drivers confirm it, `hgv=yes` is offered in the list above like any other change.
- **A truck stop OpenStreetMap does not have.** The app shows it as a hollow orange dot, "Unconfirmed truck stop", with an id like `atp:loves_us/382` instead of an OpenStreetMap one. Drivers can report prices there and confirm it. When two drivers confirm that semis fill up there, it appears under **New truck stops**, marked "New object, needs imagery check". These are never sent from the admin page: the notice covers only changes to stations OpenStreetMap already has. Check it on the aerial photos, add it in OpenStreetMap by hand if it is there, and mark it as added. The nightly update then brings in the OpenStreetMap station. If two drivers say semis do not fill up there, it leaves the map.

The chain data itself is never sent to OpenStreetMap. Only what drivers confirmed is, the same way as everything else here.

## Setting it up

OpenStreetMap has [rules for organised editing](https://osmfoundation.org/wiki/Organised_Editing_Guidelines). They ask for a page about the activity, and a notice to the community at least two weeks before it starts. Drafts of both are in [osm-wiki-page.md](osm-wiki-page.md) and [osm-notice.md](osm-notice.md).

1. Make an OpenStreetMap account for the project, such as `OpenFumes`. On its profile, say who runs it and link to the wiki page.
2. Put the wiki page at `Organised Editing/Activities/OpenFumes`, and post the notice. Answer what people ask, and change the plan where they are right.
3. After two weeks, logged in as the project's account, [register an application](https://www.openstreetmap.org/oauth2/applications/new). Name: `OpenFumes`. Redirect URI: `urn:ietf:wg:oauth:2.0:oob`. Permissions: **Read user preferences** and **Modify the map**. Keep the page with the client ID and secret open.
4. On the server, run `openfumes-osm-setup` as root. It asks for both, shows an address to open, and asks for the code that OpenStreetMap shows there. The token goes to `/var/lib/openfumes-secrets/osm.env`, which only root can read.

The admin page then has a link to **Changes for OpenStreetMap**.

## Approving a batch

Look at each change, choose the right ones and send them, at most 50 at once. Places far apart go into separate changesets. Each has `source=survey`, `#openfumes` and a link to the wiki page.

Watch for two things:

- **Semi trucks at a truck stop with two sets of pumps.** OpenStreetMap often has car pumps marked `hgv=no` beside truck pumps marked `hgv=yes`. Both are right. Do not send a change for the car pumps.
- **Replies.** People comment on changesets. OpenStreetMap emails them to the project's account, and they deserve an answer.

`/var/lib/openfumes-admin/osm.jsonl` has what was sent or declined, when and by whom.

To stop, delete `/var/lib/openfumes-secrets/osm.env`, run `systemctl restart openfumes-admin`, and remove the application under the account's settings in OpenStreetMap.
