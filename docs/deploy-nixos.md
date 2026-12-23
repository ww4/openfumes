# The server on NixOS

This is one way to run OpenFumes, and how openfumes.org does it. The app does not need NixOS: [deploy-proxmox.md](deploy-proxmox.md) installs the same on Ubuntu or Debian, and [the runbook](runbook.md) explains the parts for anything else. Only the page for approving beta testers is set up here and not there.

One container runs everything: the relay, the scorer, nginx for the app and the splash page, the page for approving beta testers, and cloudflared. Nothing listens on the network. Visitors come in through a Cloudflare tunnel that the container opens outwards.

Its whole setup is in this repository, in [`infra/nixos`](../infra/nixos). [comin](https://github.com/nlewo/comin) in the container looks at the main branch on GitHub every minute, and builds and starts what it finds. **Merging a pull request is the deployment.** A version that does not build changes nothing, and the old one keeps running. To go back, revert the pull request.

`https://openfumes.org/version` says which commit is running.

## Who can change it

Whoever can push to `main` on GitHub controls the server, because comin runs as root. Protect that branch and the accounts that can write to it. The repository is public, so the container needs no token to read it.

## Changing dependencies

After a change to `pnpm-lock.yaml`, `nix build` fails and says the new hash for `pnpmDeps` in `infra/nixos/package.nix`. Put it in the same pull request, or the server stays on the version before.

`nix flake check` tests the server in a virtual machine, with a stand-in for Cloudflare. Run it before merging a change to `infra`.

The station and charger lists are `data/*.ndjson.xz`. After importing new ones: `xz -9ek data/stations.ndjson`. The server updates its station list every night from OpenStreetMap by itself, Canada once a week, and needs about 25 GB free in `/var/lib` for it. The list in the repository is only where it starts.

The splash page's pictures of the app are taken again at every build, of the app being built. [infra/splash/README.md](../infra/splash/README.md) says what to do when that build stops for a map file.

## A new server

It needs 2 CPUs, 4 GB of memory and 32 GB of disk, because it builds the app itself. Outbound, it needs what [deploy-proxmox.md](deploy-proxmox.md#what-the-network-must-allow) lists, and nothing inbound.

1. `nix build .#container` makes a Proxmox container template in `result/tarball`. It holds no keys.
2. Create an unprivileged container from it with `--ostype nixos --features nesting=1 --cmode console`.
3. Give it keys, in one of two ways:
   - **From another server.** Stop the services there first, so that nothing is lost and only one tunnel runs. Then send its data: `tar -C / -c etc/openfumes var/lib/openfumes-relay var/lib/openfumes-scorer var/lib/openfumes-backup var/lib/private/openfumes-beta | openfumes-import`. It checks everything before it changes anything, and ends with `OK imported`.
   - **From nothing.** `pnpm --filter @openfumes/scorer exec tsx src/keygen.ts` prints a key. Put `SCORER_SECRET_KEY=` in `/var/lib/openfumes-secrets/scorer.env` and `SCORER_PUBKEY=` in `relay.env` beside it, both for root only. Then `openfumes-secret` asks for `ORS_API_KEY`, `EIA_API_KEY` and `TUNNEL_TOKEN`.

Keep a copy of `SCORER_SECRET_KEY` in a password manager. Points and claims are signed with it, and it cannot be recreated.

In the Cloudflare tunnel, the splash page's address goes to `http://localhost:8081`, the app's to `http://localhost:8080` and the admin page's to `http://localhost:4191`.

## Approving beta testers

The admin page lists who asked on the splash page. Approving someone adds them to an Access group in Cloudflare, and the app's Access policy lets that group in. Cloudflare holds the list, so changes made there show on the page too.

**Email them** shows the message as the tester will get it, and sends it from the server through [Postmark](#sending-email-through-postmark). Without Postmark it opens the message in your own mail app instead, as plain text. The page notes when each tester was emailed. Edit the message on the page under **Edit the email**. It can use a little Markdown (`**bold**`, `*slanted*`, `[words](https://link)`, lists), and it can hold `{email}`, `{area}`, `{asked}` and `{app}`, and `{area|your area}` says what to write for someone who gave no area.

To set it up:

1. In Cloudflare, make an Access application for the admin page's address, with a policy that allows only you. Do this before giving the tunnel that address. Copy its Application Audience (AUD) tag.
2. Make an API token with only the account permission **Access: Groups Edit**, and **Email Sending: Edit** for [emails](#feedback-from-testers).
3. In the container, run `openfumes-admin-setup`. It asks for the account ID, the team name, the AUD tag, your own email and the token, checks them with Cloudflare, and makes the group `OpenFumes testers`.
4. In the app's Access policy, include that group.

The page checks Cloudflare's signature on every request, so it cannot be reached around the login. The token can change every Access group in the account, so use an account where that is acceptable.

## Changes for OpenStreetMap

The admin page can also send what drivers agree on to OpenStreetMap, once it has an account there. [osm.md](osm.md) says how.

## Feedback from testers

The app has a form under **You**. What people write is kept in `/var/lib/openfumes-beta/feedback.jsonl` and shows on the admin page. Nothing in the app says who wrote it, unless they give a way to reach them.

New feedback and new requests for access also come by email, at most one a minute. Emails go through Cloudflare to your own address, which is free:

1. In Cloudflare, switch on Email Routing for the domain, and add and confirm your own address as a destination address.
2. Give the admin page's API token a second account permission, **Email Sending: Edit**.

If emails do not go out, the admin page says why. Nothing is lost, and they are tried again every minute.

## Sending email through Postmark

With a Postmark server token, the admin page sends every email through [Postmark](https://postmarkapp.com): the emails to testers, and the ones to you about requests, feedback and backups. Each goes out as HTML and as plain text. Opens and clicks are not tracked.

1. In Postmark, add the domain under **Sender Signatures** and add the DKIM and Return-Path records it shows to DNS. Postmark also says to publish DMARC.
2. Until Postmark approves the account, it only sends to addresses on the sender's own domain. Ask for approval in Postmark before emailing testers.
3. Make sure replies to the sender reach you. Testers get `services.openfumes.admin.sender` (`hello@` and your domain unless you change it) as both From and Reply-To. Cloudflare Email Routing can forward it.
4. In Postmark, open the server, then **API Tokens**, and copy the server token. In the container, run `openfumes-secret POSTMARK_TOKEN` and paste it. It restarts the admin page.

The page then says who the emails come from. To go back to Cloudflare, delete `/var/lib/openfumes-secrets/postmark.env` and restart `openfumes-admin`.

## A copy outside the server

Every night the server can send a copy of everything that is needed to start again to a bucket in Cloudflare R2: reports, pledges, points, beta requests, feedback and keys. It encrypts the copy first, with [age](https://github.com/FiloSottile/age), and does not have the key that opens it.

1. In Cloudflare, under R2, make a bucket. Leave public access off.
2. In the bucket's settings, add an [object lifecycle rule](https://developers.cloudflare.com/r2/buckets/object-lifecycles/) that deletes objects after 90 days, and a [bucket lock rule](https://developers.cloudflare.com/r2/buckets/bucket-locks/) that keeps them for 30. With the lock, someone who breaks into the server cannot delete the copies.
3. Make an [R2 API token](https://developers.cloudflare.com/r2/api/tokens/) with **Object Read & Write** for that bucket only.
4. In the container, run `openfumes-offsite setup` and answer its questions. It shows the key once, to save in a password manager. Then it sends a copy, fetches it again and opens it with the key you saved.

The admin page shows when the last copy went out. When a night was missed, it says so and sends an email.

**Restoring.** Install a new container, stop before the import, and run `openfumes-offsite restore` in it. It asks for the bucket and the key, and takes over the copy you pick. Stop the old server first if it still runs, so that only one tunnel does.

## When something is wrong

In the container, which `pct enter` on the node opens:

| Look at | With |
| --- | --- |
| All of it | `systemctl status 'openfumes-*' nginx comin` |
| Why an update did not arrive | `journalctl -u comin -n 50` |
| One service | `journalctl -u openfumes-scorer -n 50` |

Every night the container copies its data to `/var/lib/openfumes-backup`. [deploy-proxmox.md](deploy-proxmox.md#backups) says what that covers.
