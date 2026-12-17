# Deploying the public copy in a Proxmox container

One unprivileged Ubuntu 24.04 container runs everything: the relay, the scorer, nginx for the app, and cloudflared. Nothing listens on the network. Visitors come in through a Cloudflare tunnel that the container opens outwards.

It needs 1 CPU, 1 GB of memory and 10 GB of disk. Idle, it uses about 320 MB of memory.

## The package

`infra/deploy/package.sh` builds one file that has everything except Ubuntu's own packages and cloudflared, which the installer gets from their repositories. It holds no keys.

The splash page for a private beta goes along, with pictures of that very build of the app. `SPLASH=no` leaves it out, and so does not installing it: [infra/splash/README.md](../infra/splash/README.md) says how to.

```sh
PUBLIC_URL=https://openfumes.org nix develop -c infra/deploy/package.sh
```

This writes `dist/openfumes-<commit>.tar.gz` and its checksum, about 90 MB. `PUBLIC_URL` is built into the app, for links in people's Nostr posts. Another address needs another package.

## What the network must allow

Nothing inbound. Outbound:

| To | Port | For |
| --- | --- | --- |
| A DNS server | 53 | Names |
| The internet | 443 TCP | Cloudflare, the route planner, regional prices, Nostr profiles, Lightning addresses, updates |
| The internet | 80 TCP | Ubuntu's package servers |
| The internet | 7844 UDP and TCP | The tunnel |

Nothing private. The scorer looks up Lightning addresses on servers that strangers choose. It refuses private addresses itself, and a fenced VLAN makes sure of it.

## 1. Create the container

On the Proxmox node, as root, in a folder with the package and its `.sha256` file. Set `STORAGE`, `BRIDGE` and `VLAN` to what this cluster uses. `pvesm status --content rootdir` lists the storage. The container uses Cloudflare's public DNS, unless `NAMESERVER` says otherwise.

```sh
sha256sum -c openfumes-*.tar.gz.sha256 && tar -xzf openfumes-*.tar.gz && cd openfumes-*/ && ./release/infra/deploy/create-lxc.sh
```

It fetches the Ubuntu template if the node does not have it, and creates one container with the next free number. It ends with `OK container <number>`. Anything else means stop.

## 2. Install

Still on the node, with that number in `CT`:

```sh
pct push "$CT" ../openfumes-*.tar.gz /root/openfumes.tar.gz && pct exec "$CT" -- bash -c 'cd /root && tar -xzf openfumes.tar.gz && rm openfumes.tar.gz && cd openfumes-*/ && ./install.sh'
```

It takes about a minute and ends with a line that starts with `OK`, then the secrets still to be placed. `NOT INSTALLED` says what went wrong, and running it again is safe.

The installer makes the scorer's key, in `/etc/openfumes/scorer.env`. Keep a copy of that key in a password manager. Points and claims are signed with it, and it cannot be recreated.

## 3. Place the secrets

These belong to the owner of the project, and go straight from the browser into the container. `pct enter <number>` on the node opens a shell in it. Each command asks for the value with input hidden, and prints `OK` or `NOT WRITTEN`.

```sh
openfumes-secret ORS_API_KEY
```

The route planner's key, free from [account.heigit.org](https://account.heigit.org). Until it is there, everything works except routes.

```sh
openfumes-secret EIA_API_KEY
```

The key for regional average prices, free from [eia.gov](https://www.eia.gov/opendata/register.php). Without it, the limits for believable prices stay at those of one week in 2026.

## 4. Open it to the public

In the Cloudflare account that has the domain, checked against [Cloudflare's guide](https://developers.cloudflare.com/tunnel/get-started/) on 2026-12-09:

1. Go to **Networking**, then **Tunnels**, and choose **Create Tunnel**. Name it `openfumes`.
2. Under **Install and Run**, copy only the long token that starts with `eyJ` from the command shown. Do not run the command.
3. In the container, run `openfumes-secret TUNNEL_TOKEN` and paste it.
4. Back in Cloudflare, wait for the tunnel to say **Healthy**.
5. Under **Routes**, choose **Add route**, then **Published application**. Give the domain, with `http://localhost:8080` as the service URL.

Then switch off Rocket Loader and Email Address Obfuscation for this domain, because they change pages and scripts. Web Analytics can stay on: it counts visits to the splash page without cookies. It does not run inside the app. The app's security policy blocks scripts that are not its own, because people's keys and wallet connections are in that page.

### Behind a login

To let only some people in, protect the address with a [Cloudflare Access](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/) application for the whole host, with no path left out but one: `/.well-known/assetlinks.json` needs a Bypass policy if there is an Android app (`apps/android/README.md`). The app notices when someone's login ends, and offers to log in again.

People's keys are in their browser and belong to the exact address they opened. Pick an address the app can keep: after a move, only those with a backup of their key still have it.

Other Nostr apps cannot read the relay while it is behind a login.

## 5. Check

From outside, open `https://<domain>/v1/health`, then the app on a phone with Wi-Fi off. Plan a route. Report only a real price: reports are public and permanent.

## Updating

Build a package from the new commit, copy it over, and run step 2 again. Keys, data and the tunnel stay as they are. The three newest versions are kept in `/opt/openfumes/releases`. To go back, run `install.sh` from the older package again.

## Backups

The container copies its data every night to `/var/lib/openfumes-backup`. It keeps two weeks, or fewer if they pass 2 GB. That covers mistakes, not the loss of the container, so a second copy should be kept elsewhere. No login is needed for one, because the reports are public. With strfry on another machine:

```sh
strfry --config=strfry.conf sync wss://app.openfumes.org/relay --dir down
```

Its write policy must be ours, with this copy's `SCORER_PUBKEY` from `/etc/openfumes/relay.env`. [The runbook](runbook.md#backups) says how to restore. In the container, the settings are in `/etc/openfumes/strfry.conf` and the services are `openfumes-relay` and `openfumes-scorer`.

## Running out of disk

A flood of junk reports cannot fill the container. The relay holds at most 1 GB and then refuses new events, and the backups take at most 2 GB between them. `/v1/health` answers with status 503 and `"ok": false` when less than 15% of the disk is free. Point whatever watches your other sites at `https://<domain>/v1/health`.

## When something is wrong

| Look at | With |
| --- | --- |
| All of it | `systemctl status 'openfumes-*' nginx` |
| The scorer and the API | `journalctl -u openfumes-scorer -n 50` |
| The relay | `journalctl -u openfumes-relay -n 50` |
| The tunnel | `journalctl -u openfumes-tunnel -n 50` |

The web server keeps no log of visitors, since their addresses together with what they looked at would say where they were.

Limits for one address: 10 API requests a second, 10 new routes a minute, 20 open connections to the relay, and 300 events in 10 minutes.
