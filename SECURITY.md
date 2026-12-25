# Reporting a security problem

OpenFumes holds people's Nostr keys in their browser and pays rewards over Lightning, so a flaw here can cost someone money or their account. Please report one privately before saying anything in public.

## How to report

Use **Report a vulnerability** under the [Security tab](https://github.com/ww4/openfumes/security/advisories/new) of this repository. Only the maintainers see it. If you cannot use GitHub, write to <hello@openfumes.org>.

Say what you found, how to reproduce it, and what someone could do with it. A short description is enough to start with.

## What to expect

- An answer within three days.
- A fix, or a plan for one, within two weeks for anything that risks keys, payments or personal data.
- Credit in the commit that fixes it, if you want it.

What is merged to `main` is public within minutes and runs on [openfumes.org](https://openfumes.org) soon after. So a fix is not described in detail in public until it is live.

## What counts

Anything in this repository: the app, the scorer and its API, the relay's write policy, the admin page and the deploy files. The server behind openfumes.org counts too, but please do not test against other people's accounts or money, and do not send more traffic than one person would. A [local copy](README.md#development) behaves the same and is yours to break.

Made-up prices are not a security problem. The scoring rules expect them, and [the specification](docs/spec/openfumes-v1.md) says how they are handled. If you find a way to earn points or rewards that the rules do not intend, that is one, and it is welcome here.

## Past reviews

The code had a security audit in December 2026. What it found was fixed or limited in the changes merged on 2026-12-25.
