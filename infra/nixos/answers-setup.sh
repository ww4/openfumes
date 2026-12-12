# Connect the project's Nostr account, which answers questions about OpenFumes, and the Claude API key that drafts
# the answers. docs/answers.md says what to do first. Running it again replaces them.
refuse() { echo "NOT SET UP: $*" >&2; exit 1; }
[ "$(id -u)" = 0 ] || refuse "run this as root"
[ -f "$secrets/admin.env" ] || refuse "the admin page is not set up yet. Run openfumes-admin-setup"
umask 077
read -rsp "Secret key of the project's Nostr account, starts with nsec1 (hidden): " nsec; echo
nsec=${nsec//[[:space:]]/}
[[ $nsec =~ ^nsec1[02-9ac-hj-np-z]{58}$ ]] || refuse "that does not look like a Nostr secret key (${#nsec} characters)"
read -rsp "Claude API key, starts with sk-ant- (hidden): " api; echo
api=${api//[[:space:]]/}
[[ $api =~ ^sk-ant-[A-Za-z0-9_-]{20,300}$ ]] || refuse "that does not look like a Claude API key (${#api} characters)"
trap 'rm -f "$secrets/answers.env.tmp" "$secrets/answers-draft.env.tmp"' EXIT
ANSWER_NSEC=$nsec PROFILE=1 PUBLIC_URL=$public_url "$node" "$package/apps/answers/src/setup.mjs" > "$secrets/answers.env.tmp" || refuse "nothing was changed here"
pubkey=$(sed -n 's/^ANSWER_PUBKEY=//p' "$secrets/answers.env.tmp")
printf 'ANTHROPIC_API_KEY=%s\n' "$api" > "$secrets/answers-draft.env.tmp"
mv "$secrets/answers.env.tmp" "$secrets/answers.env"
mv "$secrets/answers-draft.env.tmp" "$secrets/answers-draft.env"
# The account's name, openfumes@ and the public address (NIP-05)
(umask 022; printf '{"names":{"openfumes":"%s"}}\n' "$pubkey" > "$state/openfumes-nostr/nostr.json")
systemctl restart openfumes-admin
sleep 2
systemctl is-active -q openfumes-admin || refuse "the admin page did not start. See: journalctl -u openfumes-admin -n 20"
systemctl start --no-block openfumes-answers
echo "OK the admin page has a link to the replies now. It looks for questions every 15 minutes, and nothing is posted until you approve it there"
