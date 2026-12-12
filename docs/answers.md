# Answering questions on Nostr

People ask about OpenFumes in replies on Nostr. The server finds those questions and drafts an answer to each, and a person reads every draft on the admin page before anything is posted. The answers come from a separate project account, so nobody's personal account speaks for the project.

## How it works

Every 15 minutes, `openfumes-answers` asks public relays for:

- replies and mentions of the project account,
- replies and mentions of the accounts on the watch list, and
- replies to and quotes of the posts on the watch list, such as someone else's post that links to OpenFumes.

It leaves out anything posted by those accounts, and anything one of them has already answered, here or in a Nostr app.

Claude then drafts a reply from the help page, the README and the [specification](spec/openfumes-v1.md), and sorts each post into a list:

- **Drafts**: questions the project account can answer from those pages.
- **For you**: criticism, privacy or security worries, money someone says they are owed, press, well-known accounts, and questions the pages don't answer. There is a draft to start from, but these are meant for a person, from their own account or from the project's.
- **Not about OpenFumes**: spam, chatter, thanks. No draft.

Posts from the people on the "answer yourself" list always go to **For you**.

On the admin page under **Replies on Nostr**, each question shows who asked, what they were replying to, and the draft. **Post as OpenFumes** signs the reply with the project account and sends it to public relays. **Copy** takes the text to paste into your own Nostr app. **Skip** puts it away, and it can be brought back. Nothing is posted without that tap.

Only the public posts and the pages above are sent to the Claude API. The finder holds no Nostr key and cannot post. The key is read only by the admin page.

Drafts cost a few cents each, mostly for reading the pages above. Each run drafts at most 40 posts, and a draft that fails three times is left alone. Set `ANSWERS_MODEL` on the `openfumes-answers` service to use another model.

## Setting it up

You need:

- **The project's Nostr account.** Make a new one in a Nostr app, for example by creating an account in [Primal](https://primal.net) or [Amethyst](https://github.com/vitorpamplona/amethyst) and copying its secret key (it starts with `nsec1`) into a password manager. If it has no profile, setup gives it one: name OpenFumes, the logo, the address `openfumes@` and the domain of the public page, and a line saying a person reads every reply.
- **A Claude API key**, from [the Claude Console](https://console.anthropic.com/settings/keys). It starts with `sk-ant-`.

On the server, as root, run `openfumes-answers-setup`. It asks for both, with the input hidden. The Nostr key goes to `/var/lib/openfumes-secrets/answers.env` and the API key to `answers-draft.env` beside it, which only root can read. It also publishes the account's name at `/.well-known/nostr.json` on the public page.

Then open **Replies on Nostr** on the admin page, and under **What to watch**, add the personal accounts whose replies the project should help answer.
