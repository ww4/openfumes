# The splash page

The page at [openfumes.org](https://openfumes.org) while the app is in beta: a live preview of the app, and a form to join by email. The app has its own address, `app.openfumes.org`, which anyone may open; only approved keys may report. People join from the app with their Nostr key, or by email, and get a link that lets the app in. `/open` on this page goes to the app.

| Path | What it is |
| --- | --- |
| `site/` | The page. `body.html` is everything between the body tags; `page.sh` adds the rest |
| `screens/take.mjs` | Takes the pictures of the app, from the app as it was just built. It needs a browser. The map comes from `screens/tiles/` |
| `screens/tiles/` | The map's style, tiles, fonts and icons for those pictures, from [OpenFreeMap](https://openfreemap.org/) (© OpenMapTiles, data © OpenStreetMap contributors), so that pictures can be taken without the internet |
| `screens/demo.json` | The stations and example prices in those pictures. The page says that they are examples |
| `page.sh` | Puts the page together from `site/` and the pictures |
| `site/sign.webp` | The sign in the photo: [Shell Gas Station.jpg](https://commons.wikimedia.org/wiki/File:Shell_Gas_Station.jpg), in the public domain |
| `stations-map.py` | Makes `site/stations.bin`, the dot map, from the station list |
| `server/requests.mjs` | Keeps the requests: the email address, the area if given, and the time. No visitor addresses |
| `server/openfumes-beta` | Shows the requests. `openfumes-beta csv` prints them for a spreadsheet |
| `server/install.sh` | Puts all of it in the container that has the app |

The NixOS server takes new pictures every time it builds, of the app it is building (`infra/nixos/package.nix`), so the page follows the app without anyone doing anything. A build has no internet, which is why the map comes from `screens/tiles/`. If a change to the app moves the map somewhere those files do not cover, the build stops and says so, and the server keeps running the version before it. Then run `infra/splash/screens/update.sh`, which takes the pictures with the internet and saves the map files they need again, and put the files it changed in the same pull request.

The repository's README.md shows the pictures from openfumes.org, so it always has the ones of the version that is running there, with no pictures kept in the repository.

The Ubuntu package makes its own. `infra/deploy/package.sh` builds it for every package, with new pictures of that build, and installing the package updates the page wherever it is installed. If a change to the app breaks a picture, such as a button it can no longer find, the package is not made and the error says what is missing.

To look at it while working on either:

```sh
nix develop -c pnpm --filter @openfumes/web build
infra/splash/build.sh apps/web/dist dist/splash
python3 -m http.server -d dist/splash/site
```

The form needs `server/requests.mjs` and nginx, so here it says the request was not saved.

To put the page on a server the first time, run `splash/install.sh` from the unpacked package as root, after the app's own `install.sh`. It keeps the list of requests and does not touch the app. In the Cloudflare tunnel, `openfumes.org` goes to `http://localhost:8081` and the app's address to `http://localhost:8080`.
