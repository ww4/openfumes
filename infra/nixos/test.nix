# A virtual machine with the server in it: it starts empty, takes over the data of another server, and approves a tester
# at a stand-in for Cloudflare.   nix flake check
{ self, pkgs }:

let
  team = "example-team";
  audience = "a" + pkgs.lib.fixedWidthString 63 "0" "";
  r2 = "${pkgs.lib.fixedWidthString 32 "a" ""}.r2.cloudflarestorage.com";
  cloudflare = pkgs.writeText "cloudflare.mjs" (builtins.readFile ./test-cloudflare.mjs);
in
pkgs.testers.runNixOSTest {
  name = "openfumes-server";
  nodes.machine = { config, pkgs, ... }: {
    imports = [ self.nixosModules.default ];
    virtualisation.memorySize = 2048;
    services.openfumes = { enable = true; publicUrl = "https://openfumes.example"; android.certFingerprints = [ "${pkgs.lib.concatStringsSep ":" (builtins.genList (_: "AB") 32)}" ]; };
    # There is no Cloudflare here, so the stand-in has its names.
    networking.hosts."127.0.0.1" = [ "${team}.cloudflareaccess.com" "api.cloudflare.com" "api.postmarkapp.com" r2 ];
    networking.firewall.allowedTCPPorts = [ 443 ];
    systemd.services = {
      cloudflare = {
        wantedBy = [ "multi-user.target" ];
        path = [ pkgs.openssl pkgs.nodejs_22 ];
        script = ''
          cd /run
          openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj /CN=test -addext "subjectAltName=DNS:${team}.cloudflareaccess.com,DNS:api.cloudflare.com,DNS:api.postmarkapp.com,DNS:${r2}" -keyout cf.key -out cf.crt
          chmod 644 cf.crt
          AUD=${audience} TEAM=${team} exec node ${cloudflare}
        '';
      };
      openfumes-admin.environment.NODE_EXTRA_CA_CERTS = "/run/cf.crt";
      # Stands in for the public relays where questions are asked and answered
      public-relay = {
        wantedBy = [ "multi-user.target" ];
        serviceConfig.ExecStart = "${pkgs.lib.getExe pkgs.nak} serve --hostname 127.0.0.1 --port 17777";
      };
      openfumes-admin.environment.ANSWER_RELAYS = "ws://127.0.0.1:17777";
      openfumes-answers.environment.ANSWER_RELAYS = "ws://127.0.0.1:17777";
      # Stands in for the tunnel, which needs the real Cloudflare.
      openfumes-tunnel.serviceConfig = { ExecStart = pkgs.lib.mkForce "${pkgs.bash}/bin/bash -c '[ \"$(<\${CREDENTIALS_DIRECTORY}/token)\" = eyJtest ] && ${config.systemd.package}/bin/systemd-notify --ready && sleep infinity'"; NotifyAccess = "all"; };
    };
  };
  # A new and empty server, to restore the copy onto
  nodes.spare = { nodes, ... }: {
    imports = [ self.nixosModules.default ];
    virtualisation.memorySize = 2048;
    services.openfumes = { enable = true; publicUrl = "https://openfumes.example"; };
    networking.hosts.${nodes.machine.networking.primaryIPAddress} = [ r2 ];
    systemd.services.openfumes-tunnel.serviceConfig.ExecStart = pkgs.lib.mkForce "${pkgs.bash}/bin/false";
  };
  testScript = ''
    start_all()
    import json

    def post(path, email):
        return json.loads(machine.succeed(
            f"curl -fsS -X POST -H 'content-type: application/json' -H \"cf-access-jwt-assertion: $(cat /run/login)\" -d '{{\"email\":\"{email}\"}}' http://127.0.0.1:4191/{path}"))

    emails = lambda people: [p["email"] for p in people]

    machine.wait_for_unit("multi-user.target")
    with subtest("an empty server shows the pages, and what needs a key waits"):
        machine.wait_for_open_port(8080)
        machine.succeed("curl -fsS http://127.0.0.1:8080/ | grep 'id=\"root\"'")
        machine.succeed("curl -fsS http://127.0.0.1:8081/ | grep openfumes")
        machine.succeed("curl -fsS http://127.0.0.1:8081/map.webp -o /dev/null")
        machine.succeed("curl -fsS http://127.0.0.1:8081/version | grep -E '^[0-9a-f]{7}|unknown'")
        # The preview of the app in the page, and the prices it reads, but nothing that sends or installs anything
        machine.succeed("curl -fsS http://127.0.0.1:8081/ | grep 'src=\"/preview\"'")
        machine.succeed("curl -fsSI http://127.0.0.1:8081/ | grep -i 'content-security-policy' | grep \"frame-src 'self'\"")
        machine.succeed("curl -fsS http://127.0.0.1:8081/preview | grep data-preview")
        machine.succeed("curl -sSI http://127.0.0.1:8081/open | grep -i '^location: https://'")
        machine.succeed("curl -fsSI http://127.0.0.1:8081/preview | grep -i 'content-security-policy' | grep \"frame-ancestors 'self'\"")
        script = machine.succeed("curl -fsS http://127.0.0.1:8081/preview | grep -o '/assets/[^\"]*\\.js' | head -1").strip()
        machine.succeed(f"curl -fsS http://127.0.0.1:8081{script} -o /dev/null")
        machine.succeed("curl -fsS http://127.0.0.1:8081/theme.js -o /dev/null")
        machine.fail("curl -fsS http://127.0.0.1:8081/registerSW.js")
        machine.succeed("curl -fsSI http://127.0.0.1:8080/ | grep -i content-security-policy")
        machine.fail("systemctl is-active openfumes-scorer openfumes-relay openfumes-tunnel openfumes-admin")
        machine.succeed("curl -fsS -d '{\"email\":\"early@example.com\"}' http://127.0.0.1:8081/request")

    with subtest("the site says the Android app belongs to it"):
        links = json.loads(machine.succeed("curl -fsS http://127.0.0.1:8080/.well-known/assetlinks.json"))
        assert links[0]["target"]["package_name"] == "org.openfumes.app", links
        assert links[0]["target"]["sha256_cert_fingerprints"] == [":".join(["AB"] * 32)], links
        machine.succeed("curl -fsSI http://127.0.0.1:8080/.well-known/assetlinks.json | grep -i 'content-type: application/json'")
        spare.wait_for_open_port(8080)
        spare.succeed("curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8080/.well-known/assetlinks.json | grep 404")

    with subtest("an archive that is not whole is refused, and changes nothing"):
        machine.fail("tar -C / -c etc/hostname | openfumes-import")
        machine.fail("test -e /var/lib/openfumes-secrets/scorer.env")

    with subtest("it takes over another server's data"):
        # A server as the Ubuntu package leaves it
        machine.succeed("""
          set -e
          mkdir -p /old/etc/openfumes /old/var/lib/private/openfumes-beta /old/var/lib/openfumes-relay /old/var/lib/openfumes-scorer /old/var/lib/openfumes-backup/2026-12-10
          ln -s private/openfumes-beta /old/var/lib/openfumes-beta
          cd ${self.nixosConfigurations.openfumes.config.services.openfumes.package}/apps/scorer
          ${pkgs.lib.getExe pkgs.nodejs_22} --import tsx src/keygen.ts > /key
          cd /
          printf '%s\\nORS_API_KEY=ors-test-key-0123456789\\nEIA_API_KEY=\\nSTATIONS_PATH=/opt/openfumes/stations.ndjson\\n' "$(grep ^SCORER_SECRET_KEY= /key)" > /old/etc/openfumes/scorer.env
          sed -n 's/^# Public key: /SCORER_PUBKEY=/p' /key > /old/etc/openfumes/relay.env
          printf eyJtest > /old/etc/openfumes/tunnel-token
          printf '{"at":"2026-12-10T20:00:00.000Z","email":"asked@example.com","area":"Springfield"}\\n' > /old/var/lib/private/openfumes-beta/requests.jsonl
          ${pkgs.lib.getExe pkgs.sqlite} /old/var/lib/openfumes-scorer/scorer.sqlite 'create table moved(x); insert into moved values (42)'
          sed 's|/var/lib/openfumes-relay/|/old/var/lib/openfumes-relay/|' ${../deploy/files/strfry.conf} > /old.conf
          echo -n | ${pkgs.lib.getExe pkgs.strfry} --config=/old.conf import --no-verify
          test -s /old/var/lib/openfumes-relay/data.mdb
          chown -R 900:900 /old/var/lib
        """)
        print(machine.succeed("tar -C /old -c etc/openfumes var/lib/openfumes-relay var/lib/openfumes-scorer var/lib/openfumes-backup var/lib/private/openfumes-beta | openfumes-import 2>&1"))
        machine.succeed("systemctl is-active openfumes-scorer openfumes-relay openfumes-beta openfumes-tunnel")
        machine.succeed("${pkgs.lib.getExe pkgs.sqlite} /var/lib/openfumes-scorer/scorer.sqlite 'select x from moved' | grep 42")
        machine.succeed("stat -c '%a %U' /var/lib/openfumes-secrets /var/lib/openfumes-secrets/scorer.env | tr '\\n' ' ' | grep '700 root 600 root'")
        machine.succeed("! grep -q STATIONS_PATH /var/lib/openfumes-secrets/scorer.env")
        machine.succeed("curl -fsS 'http://127.0.0.1:8080/v1/stations?bbox=-85.8,38.2,-85.7,38.3' | grep osm:")
        machine.fail("tar -C /old -c etc | openfumes-import")

    with subtest("the preview on the splash page reads prices, and nothing else"):
        machine.wait_until_succeeds("curl -fsS 'http://127.0.0.1:8081/v1/stations?bbox=-90,38,-89,39' | grep '^\\['", timeout=120)
        machine.succeed("curl -fsS http://127.0.0.1:8081/v1/activity | grep cells")
        machine.succeed("curl -fsS http://127.0.0.1:8081/v1/bounties | grep '^\\['")
        machine.fail("curl -fsS -X POST -H 'content-type: application/json' -d '{}' http://127.0.0.1:8081/v1/stations")
        machine.fail("curl -fsS http://127.0.0.1:8081/v1/leaderboard")
        machine.fail("curl -fsS http://127.0.0.1:8081/v1/export/reports.ndjson")

    with subtest("the relay runs its write policy"):
        machine.succeed("(${pkgs.lib.getExe pkgs.nak} event -k 1 -c hi ws://127.0.0.1:7777 2>&1 || true) | grep 'only takes fuel price events'")

    with subtest("no visitor's address is logged, not even when something goes wrong"):
        visit = "curl -s -o /dev/null -m 2 -H 'CF-Connecting-IP: 203.0.113.7'"
        upgrade = "-H 'Connection: Upgrade' -H 'Upgrade: websocket' -H 'Sec-WebSocket-Version: 13' -H 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ=='"
        machine.succeed(f"{visit} {upgrade} http://127.0.0.1:8080/relay || true")
        machine.succeed(f"for i in $(seq 80); do {visit} 'http://127.0.0.1:8080/v1/stations?bbox=-85.8,38.2,-85.7,38.3'; done")
        machine.succeed(f"for i in $(seq 20); do {visit} http://127.0.0.1:8081/request; done")
        machine.succeed("systemctl stop openfumes-scorer")
        machine.succeed(f"{visit} 'http://127.0.0.1:8080/v1/stations?bbox=-85.8,38.2,-85.7,38.3'")
        machine.succeed("systemctl start openfumes-scorer && journalctl --sync")
        machine.succeed("journalctl -u openfumes-relay | grep 'Started websocket server'")
        machine.fail("journalctl | grep -F 203.0.113.7 | grep -v curl")
        machine.wait_until_succeeds("curl -fsS http://127.0.0.1:8080/v1/health", timeout=90)

    with subtest("a person can be blocked and unblocked"):
        nak = "${pkgs.lib.getExe pkgs.nak}"
        machine.succeed(f"{nak} key generate > /person")
        person = machine.succeed(f"{nak} key public < /person").strip()
        npub = machine.succeed(f"{nak} encode npub {person}").strip()
        send = f"{nak} event --sec $(cat /person) -k 0 -c '{{}}' ws://127.0.0.1:7777 2>&1 || true"
        stored = f"{nak} req -k 0 -a {person} ws://127.0.0.1:7777 2> /dev/null | grep -c {person} || true"
        machine.succeed(send)
        assert machine.succeed(stored).strip() == "1"
        print(machine.succeed(f"openfumes-block {npub} made-up prices"))
        machine.wait_for_open_port(7777)
        assert machine.succeed(stored).strip() == "0"
        assert "does not take events from this account" in machine.succeed(send)
        assert "made-up prices" in machine.succeed("openfumes-block")
        machine.fail(f"openfumes-block {person}")
        machine.fail("openfumes-block npub1oops")
        machine.fail("openfumes-block $(sed -n 's/^SCORER_PUBKEY=//p' /var/lib/openfumes-secrets/relay.env)")
        machine.succeed("openfumes-block osm:node/1")
        # Someone who moved to another key is blocked under both.
        old, new = "c" * 64, "d" * 64
        machine.succeed(f"${pkgs.lib.getExe pkgs.sqlite} /var/lib/openfumes-scorer/scorer.sqlite \"insert into moves (from_key, to_key, after_report) values ('{old}', '{new}', 0)\"")
        machine.succeed(f"openfumes-block {new}")
        assert old in machine.succeed("openfumes-block")
        machine.succeed(f"openfumes-block --undo {old}")
        both = machine.succeed("openfumes-block")
        assert old not in both and new not in both and person in both, both
        machine.succeed(f"openfumes-block --undo {npub}")
        machine.wait_for_open_port(7777)
        machine.succeed(send)
        assert machine.succeed(stored).strip() == "1"
        machine.wait_until_succeeds("curl -fsS http://127.0.0.1:8080/v1/health", timeout=90)

    with subtest("testers are approved and removed in Cloudflare"):
        machine.wait_for_file("/run/login")
        machine.succeed("printf '%s\\n' ${pkgs.lib.fixedWidthString 32 "b" ""} ${team} ${audience} owner@example.com ${pkgs.lib.fixedWidthString 40 "t" ""} > /answers")
        machine.succeed("NODE_EXTRA_CA_CERTS=/run/cf.crt openfumes-admin-setup < /answers")
        machine.wait_for_open_port(4191)
        machine.fail("curl -fsS http://127.0.0.1:4191/list")
        machine.fail("curl -fsS -H 'cf-access-jwt-assertion: a.b.c' http://127.0.0.1:4191/list")
        machine.fail("curl -fsS -H \"cf-access-jwt-assertion: $(cat /run/login-elsewhere)\" http://127.0.0.1:4191/list")
        before = json.loads(machine.succeed("curl -fsS -H \"cf-access-jwt-assertion: $(cat /run/login)\" http://127.0.0.1:4191/list"))
        assert emails(before["waiting"]) == ["asked@example.com"], before
        assert emails(before["approved"]) == ["owner@example.com"], before
        after = post("approve", "asked@example.com")
        assert after["waiting"] == [] and emails(after["approved"]) == ["owner@example.com", "asked@example.com"], after
        assert "asked@example.com" in machine.succeed("cat /run/group.json")
        gone = post("remove", "asked@example.com")
        assert emails(gone["approved"]) == ["owner@example.com"] and emails(gone["declined"]) == ["asked@example.com"], gone
        assert gone["message"]["subject"] == "Your OpenFumes beta access", gone
        save = "curl -fsS -X POST -H 'content-type: application/json' -H \"cf-access-jwt-assertion: $(cat /run/login)\" http://127.0.0.1:4191/message -d "
        machine.fail(save + "'{\"subject\":\"Hi\",\"body\":\"{nobody}\"}'")
        machine.succeed(save + "'{\"subject\":\"Hi\",\"body\":\"You are early, {email}\"}'")
        machine.succeed("systemctl restart openfumes-admin")
        machine.wait_for_open_port(4191)
        kept = json.loads(machine.succeed("curl -fsS -H \"cf-access-jwt-assertion: $(cat /run/login)\" http://127.0.0.1:4191/list"))
        assert kept["message"] == {"subject": "Hi", "body": "You are early, {email}"}, kept
        machine.succeed("echo '{broken' > /var/lib/openfumes-admin/message.json")
        damaged = json.loads(machine.succeed("curl -fsS -H \"cf-access-jwt-assertion: $(cat /run/login)\" http://127.0.0.1:4191/list"))
        assert damaged["message"]["subject"] == "Your OpenFumes beta access" and damaged["approved"] == kept["approved"], damaged
        # A new request shows up
        machine.succeed("curl -fsS -d '{\"email\":\"new@example.com\"}' http://127.0.0.1:8081/request")
        assert emails(post("restore", "asked@example.com")["waiting"]) == ["asked@example.com", "new@example.com"]

    with subtest("feedback from the app arrives on the page and by email, once"):
        machine.succeed("curl -fsS -d '{\"message\":\"The map is slow\",\"contact\":\"npub1x\",\"device\":\"Phone\"}' http://127.0.0.1:8080/feedback")
        machine.wait_until_succeeds("grep 'The map is slow' /run/mail.jsonl", timeout=90)
        machine.succeed("grep new@example.com /run/mail.jsonl")
        mail = [json.loads(l) for l in machine.succeed("cat /run/mail.jsonl").splitlines()]
        assert all(m["to"] == "owner@example.com" for m in mail), mail
        assert sum("The map is slow" in m["text"] for m in mail) == 1, mail
        seen = json.loads(machine.succeed("curl -fsS -H \"cf-access-jwt-assertion: $(cat /run/login)\" http://127.0.0.1:4191/list"))
        assert seen["emailProblem"] is None and [f["message"] for f in seen["feedback"]] == ["The map is slow"], seen
        machine.succeed("stat -c %a /var/lib/openfumes-beta/feedback.jsonl | grep 640")

    with subtest("with a Postmark token, testers are emailed from the page, and only testers"):
        machine.fail("curl -fsS -X POST -H 'content-type: application/json' -H \"cf-access-jwt-assertion: $(cat /run/login)\" -d '{\"email\":\"owner@example.com\"}' http://127.0.0.1:4191/send")
        machine.fail("echo not-a-token | openfumes-secret POSTMARK_TOKEN")
        machine.succeed("echo 0123abcd-0000-4000-8000-00000000abcd | openfumes-secret POSTMARK_TOKEN")
        machine.succeed("stat -c '%a %U' /var/lib/openfumes-secrets/postmark.env | grep '600 root'")
        machine.wait_for_open_port(4191)
        ready = json.loads(machine.succeed("curl -fsS -H \"cf-access-jwt-assertion: $(cat /run/login)\" http://127.0.0.1:4191/list"))
        assert ready["sender"] == "OpenFumes <hello@openfumes.example>", ready
        machine.fail("curl -fsS -X POST -H 'content-type: application/json' -H \"cf-access-jwt-assertion: $(cat /run/login)\" -d '{\"email\":\"stranger@example.com\"}' http://127.0.0.1:4191/send")
        sent = post("send", "owner@example.com")
        assert [p["emailed"] is not None for p in sent["approved"]] == [True], sent
        mail = [json.loads(l) for l in machine.succeed("cat /run/postmark.jsonl").splitlines()]
        assert len(mail) == 1 and mail[0]["To"] == "owner@example.com" and mail[0]["ReplyTo"] == mail[0]["From"] == "OpenFumes <hello@openfumes.example>", mail
        assert mail[0]["TrackOpens"] is False and mail[0]["TrackLinks"] == "None" and "<a " in mail[0]["HtmlBody"] and "https://" in mail[0]["TextBody"], mail
        # The emails to the owner go through Postmark now too
        machine.succeed("curl -fsS -d '{\"message\":\"Prices look right\",\"contact\":\"\",\"device\":\"\"}' http://127.0.0.1:8080/feedback")
        machine.wait_until_succeeds("grep 'Prices look right' /run/postmark.jsonl", timeout=90)
        machine.fail("grep 'Prices look right' /run/mail.jsonl")

    with subtest("feedback is answered from the page, only at the address the tester gave"):
        machine.succeed("curl -fsS -d '{\"message\":\"Diesel is missing\",\"contact\":\"tester@example.com\",\"device\":\"\"}' http://127.0.0.1:8080/feedback")
        login = "-H 'content-type: application/json' -H \"cf-access-jwt-assertion: $(cat /run/login)\""
        listed = json.loads(machine.succeed(f"curl -fsS {login} http://127.0.0.1:4191/list"))
        mine = next(f for f in listed["feedback"] if f["message"] == "Diesel is missing")
        quiet = next(f for f in listed["feedback"] if f["message"] == "Prices look right")
        machine.fail(f"curl -fsS -X POST {login} -d '{{\"id\":\"{quiet['id']}\",\"text\":\"Hi\"}}' http://127.0.0.1:4191/reply")
        machine.fail(f"curl -fsS -X POST {login} -d '{{\"id\":\"{mine['id']}\",\"text\":\"  \"}}' http://127.0.0.1:4191/reply")
        answered = json.loads(machine.succeed(f"curl -fsS -X POST {login} -d '{{\"id\":\"{mine['id']}\",\"text\":\"Added, **thanks**\",\"done\":true}}' http://127.0.0.1:4191/reply"))
        item = next(f for f in answered["feedback"] if f["id"] == mine["id"])
        assert item["done"] and [(a["to"], a["text"]) for a in item["answers"]] == [("tester@example.com", "Added, **thanks**")], item
        reply = [json.loads(l) for l in machine.succeed("cat /run/postmark.jsonl").splitlines() if "tester@example.com" in l]
        assert len(reply) == 1 and reply[0]["Subject"] == "Re: your OpenFumes feedback" and reply[0]["ReplyTo"] == "OpenFumes <hello@openfumes.example>", reply
        assert "<strong>thanks</strong>" in reply[0]["HtmlBody"] and "> Diesel is missing" in reply[0]["TextBody"], reply
        machine.succeed("stat -c %a /var/lib/openfumes-admin/answered.jsonl | grep 600")

    with subtest("only approved keys send; a key asks in the app, or brings its invitation"):
        nak = "${pkgs.lib.getExe pkgs.nak}"
        import hashlib
        login = "-H 'content-type: application/json' -H \"cf-access-jwt-assertion: $(cat /run/login)\""
        machine.wait_until_succeeds("test -f /var/lib/openfumes-access/approved.txt", timeout=60)
        machine.succeed("stat -c '%a %U' /var/lib/openfumes-access/approved.txt | grep '644 openfumes-admin'")
        machine.succeed("stat -c %a /var/lib/openfumes-admin/keys.jsonl | grep 600")
        machine.succeed(f"{nak} key generate > /tester; {nak} key generate > /invited")
        tester = machine.succeed(f"{nak} key public < /tester").strip()
        invited = machine.succeed(f"{nak} key public < /invited").strip()
        report = lambda key: f"({nak} event --sec $(cat {key}) -k 3660 -c x ws://127.0.0.1:7777 2>&1 || true)"
        machine.succeed(f"{report('/tester')} | grep 'restricted: OpenFumes is in beta'")
        assert json.loads(machine.succeed(f"curl -fsS http://127.0.0.1:8080/v1/access/{tester}")) == {"open": False, "approved": False, "asked": False}

        def ask(key, contact, invite):
            body = [contact, "", invite]
            payload = hashlib.sha256(json.dumps(body, separators=(",", ":")).encode()).hexdigest()
            auth = machine.succeed(f"{nak} event --sec $(cat {key}) -k 27235 -t u=https://app.example/v1/access -t method=POST -t payload={payload} 2> /dev/null").strip()
            sent = json.dumps({"auth": json.loads(auth), "contact": contact, "area": "", "invite": invite})
            machine.succeed(f"cat > /ask.json << 'EOF'\n{sent}\nEOF")
            return json.loads(machine.succeed("curl -fsS -H 'content-type: application/json' --data @/ask.json http://127.0.0.1:8080/v1/access"))

        assert ask("/tester", "trucker@example.com", None) == {"open": False, "approved": False, "asked": True}
        machine.succeed("stat -c '%a %G' /var/lib/openfumes-access-requests/requests.jsonl | grep '640 openfumes-admin'")
        listed = json.loads(machine.succeed(f"curl -fsS {login} http://127.0.0.1:4191/list"))
        assert [(k["pubkey"], k["contact"]) for k in listed["keys"]["waiting"]] == [(tester, "trucker@example.com")], listed["keys"]
        machine.succeed(f"curl -fsS -X POST {login} -d '{{\"pubkey\":\"{tester}\"}}' http://127.0.0.1:4191/keys/approve")
        machine.succeed(f"grep {tester} /var/lib/openfumes-access/approved.txt")
        machine.wait_until_succeeds(f"{report('/tester')} | grep -v restricted | grep -q .", timeout=30)
        assert json.loads(machine.succeed(f"curl -fsS http://127.0.0.1:8080/v1/access/{tester}"))["approved"]

        # Someone approved by email opens the link in their invitation, and their key is let in without anyone looking
        invitee = next(p for p in listed["approved"] if p["email"] == "owner@example.com")
        code = invitee["invite"].split("#invite=")[1]
        assert invitee["invite"].startswith("http") and invitee["keys"] == 0, invitee
        assert not ask("/invited", "", code)["approved"]
        machine.wait_until_succeeds(f"curl -fsS http://127.0.0.1:8080/v1/access/{invited} | grep '\"approved\":true'", timeout=30)
        listed = json.loads(machine.succeed(f"curl -fsS {login} http://127.0.0.1:4191/list"))
        assert next(p for p in listed["approved"] if p["email"] == "owner@example.com")["keys"] == 1
        # The invitation email carries that link
        machine.succeed(f"curl -fsS -X POST {login} -d '{{\"email\":\"owner@example.com\"}}' http://127.0.0.1:4191/send")
        machine.succeed(f"grep -F '#invite={code}' /run/postmark.jsonl")
        # Someone emailed by hand is marked as emailed
        machine.succeed(f"curl -fsS -X POST {login} -d '{{\"email\":\"owner@example.com\"}}' http://127.0.0.1:4191/emailed")

        # Removed, a key can no longer send
        machine.succeed(f"curl -fsS -X POST {login} -d '{{\"pubkey\":\"{tester}\"}}' http://127.0.0.1:4191/keys/remove")
        machine.wait_until_succeeds(f"{report('/tester')} | grep restricted", timeout=30)

    with subtest("a photo a tester chose to send arrives on the page"):
        machine.succeed("printf '\\377\\330\\377\\340photo' > /tmp/photo.jpg")
        machine.succeed("curl -fsS -H 'content-type: image/jpeg' -H 'x-scan: {\"kind\":\"pump\",\"why\":\"changed\",\"read\":[{\"fuel\":\"diesel\",\"mills\":9799}],\"typed\":[]}' --data-binary @/tmp/photo.jpg http://127.0.0.1:8080/scan-photo")
        login = "-H \"cf-access-jwt-assertion: $(cat /run/login)\""
        photos = json.loads(machine.succeed(f"curl -fsS {login} http://127.0.0.1:4191/list"))["photos"]
        assert [(p["kind"], p["read"]) for p in photos] == [("pump", [{"fuel": "diesel", "mills": 9799}])], photos
        machine.succeed(f"curl -fsS {login} http://127.0.0.1:4191/photos/{photos[0]['id']}.jpg | grep -a photo")
        machine.succeed("stat -c %a /var/lib/openfumes-photos | grep 750")
        # Downloading for review gives a zip of what waits, and marks it reviewed
        review = f"curl -fsS {login} -H 'content-type: application/json' -d '{{}}' http://127.0.0.1:4191/photos/review"
        machine.succeed(f"{review} -o /tmp/review.zip && head -c 2 /tmp/review.zip | grep -q PK")
        machine.fail(review)
        assert json.loads(machine.succeed(f"curl -fsS {login} http://127.0.0.1:4191/list"))["review"] == {"count": 0, "due": False}

    with subtest("questions on Nostr are answered by the project account, after a person approved"):
        nak = "${pkgs.lib.getExe pkgs.nak}"
        login = "-H \"cf-access-jwt-assertion: $(cat /run/login)\""
        machine.wait_for_open_port(17777)
        machine.succeed(f"{nak} key generate > /project; {nak} key generate > /asker")
        project = machine.succeed(f"{nak} key public < /project").strip()
        nsec = machine.succeed(f"{nak} encode nsec $(cat /project)").strip()
        api = "sk-ant-" + "x" * 40
        machine.fail(f"printf 'nsec1nope\\n{api}\\n' | openfumes-answers-setup")
        machine.fail("test -e /var/lib/openfumes-secrets/answers.env")
        machine.succeed(f"printf '{nsec}\\n{api}\\n' | ANSWER_RELAYS=ws://127.0.0.1:17777 openfumes-answers-setup")
        machine.succeed("stat -c '%a %U' /var/lib/openfumes-secrets/answers.env /var/lib/openfumes-secrets/answers-draft.env | grep -c '600 root' | grep 2")
        assert json.loads(machine.succeed("curl -fsS http://127.0.0.1:8081/.well-known/nostr.json"))["names"]["openfumes"] == project
        machine.succeed("curl -fsS http://127.0.0.1:8081/logo.png -o /dev/null")
        assert "OpenFumes" in machine.succeed(f"{nak} req -k 0 -a {project} ws://127.0.0.1:17777")
        machine.wait_for_open_port(4191)
        empty = json.loads(machine.succeed(f"curl -fsS {login} http://127.0.0.1:4191/replies/list"))
        assert empty["account"] == machine.succeed(f"{nak} encode npub {project}").strip() and empty["waiting"] == [], empty
        assert json.loads(machine.succeed(f"curl -fsS {login} http://127.0.0.1:4191/list"))["replies"] == 0

        # Someone asks. The finder sees it; drafting fails here, as there is no Claude, and that is kept for later.
        question = json.loads(machine.succeed(f"{nak} event --sec $(cat /asker) -k 1 -c 'Is it on iOS?' -p {project} ws://127.0.0.1:17777 2> /dev/null"))
        machine.wait_until_succeeds("systemctl start openfumes-answers && journalctl -u openfumes-answers | grep 'found 1, drafted 0'", timeout=300)
        # What a draft leaves behind
        qid = question["id"]
        drafted = json.dumps({"type": "drafted", "id": qid, "route": "waiting", "reason": "Help page", "reply": "Yes"})
        machine.succeed(f"echo '{drafted}' >> /var/lib/openfumes-admin/answers.jsonl")
        body = lambda text: "'" + json.dumps({"id": qid, "text": text}) + "'"
        waiting = json.loads(machine.succeed(f"curl -fsS {login} http://127.0.0.1:4191/replies/list"))["waiting"]
        assert [(w["text"], w["draft"]) for w in waiting] == [("Is it on iOS?", "Yes")], waiting
        reply = "curl -fsS -X POST -H 'content-type: application/json' " + login + " http://127.0.0.1:4191/replies/post -d "
        machine.fail(reply + body("  "))
        machine.fail("curl -fsS -X POST -H 'content-type: application/json' http://127.0.0.1:4191/replies/post -d " + body("Hi"))
        done = json.loads(machine.succeed(reply + body("It runs in Safari.")))
        assert done["waiting"] == [] and done["posted"][0]["posted"] == "It runs in Safari.", done
        answer = json.loads(machine.succeed(f"{nak} req -k 1 -a {project} ws://127.0.0.1:17777"))
        assert answer["content"] == "It runs in Safari." and ["e", qid, "", "root"] in answer["tags"], answer
        machine.fail(reply + body("Again"))

    with subtest("an encrypted copy goes out, and a new server can be made from it"):
        bucket = "https://${r2}\\ncopies\\n" + "1" * 32 + "\\n" + "2" * 64 + "\\n"
        with_ca = "CURL_CA_BUNDLE=/run/cf.crt"
        machine.fail("openfumes-offsite now")
        # What a person does: read the key from the screen, and paste it back
        machine.succeed(f"""
          mkfifo /in; ({with_ca} openfumes-offsite setup < /in && echo "exit 0" || echo "exit 1") > /out 2>&1 &
          exec 3> /in
          printf '{bucket}' >&3
          until grep -q AGE-SECRET-KEY /out; do sleep 0.2; done
          grep -o 'AGE-SECRET-KEY-[0-9A-Z-]*' /out > /key-saved
          cat /key-saved >&3
          exec 3>&-
          until grep -q '^exit' /out; do sleep 0.2; done
        """, timeout=120)
        out = machine.succeed("grep -v AGE-SECRET /out")
        assert "exit 0" in out and "OK fetched it again" in out, out
        machine.fail("grep -r AGE-SECRET-KEY /var/lib")
        machine.succeed("stat -c '%a %U' /var/lib/openfumes-secrets/offsite.env | grep '600 root'")
        # What openfumes-osm-setup leaves behind, and what was decided about a change for OpenStreetMap
        machine.succeed("umask 077; echo OSM_TOKEN=test > /var/lib/openfumes-secrets/osm.env; echo '{\"id\":\"osm:node/1 atm=yes\",\"outcome\":\"declined\"}' > /var/lib/openfumes-admin/osm.jsonl; chown openfumes-admin: /var/lib/openfumes-admin/osm.jsonl; systemctl restart openfumes-admin")
        machine.wait_for_open_port(4191)
        machine.succeed(f"{with_ca} openfumes-offsite now")
        machine.fail("ls -d /var/lib/.openfumes-offsite-*")
        listed = json.loads(machine.succeed("curl -fsS -H \"cf-access-jwt-assertion: $(cat /run/login)\" http://127.0.0.1:4191/list"))
        assert listed["copy"]["old"] is False, listed["copy"]
        assert listed["osm"] is True, listed
        changes = json.loads(machine.succeed("curl -fsS -H \"cf-access-jwt-assertion: $(cat /run/login)\" http://127.0.0.1:4191/osm/list"))
        assert changes["changes"] == [] and len(changes["declined"]) == 1, changes
        machine.fail("curl -fsS http://127.0.0.1:4191/osm/list")

        ca, key = machine.succeed("cat /run/cf.crt"), machine.succeed("cat /key-saved").strip()
        spare.wait_for_unit("multi-user.target")
        spare.succeed(f"cat > /run/cf.crt <<'END'\n{ca}\nEND")
        wrong = key[:-1] + ("Q" if key[-1] != "Q" else "P")
        spare.fail(f"printf '{bucket}{wrong}\\n\\n' | {with_ca} openfumes-offsite restore")
        spare.fail("test -e /var/lib/openfumes-secrets/scorer.env")
        # The tunnel cannot start here, so the import says so at its end.
        print(spare.execute(f"printf '{bucket}{key}\\n\\n' | {with_ca} openfumes-offsite restore 2>&1"))
        spare.wait_until_succeeds("curl -fsS http://127.0.0.1:8080/v1/health", timeout=90)
        for command in ["cat /var/lib/openfumes-secrets/scorer.env", "cat /var/lib/openfumes-beta/requests.jsonl", "cat /var/lib/openfumes-secrets/admin.env",
                        "cat /var/lib/openfumes-secrets/osm.env", "cat /var/lib/openfumes-admin/osm.jsonl", "cat /var/lib/openfumes-secrets/postmark.env", "cat /var/lib/openfumes-admin/emailed.jsonl",
                        "cat /var/lib/openfumes-admin/keys.jsonl", "cat /var/lib/openfumes-access-requests/requests.jsonl",
                        "${pkgs.lib.getExe pkgs.sqlite} /var/lib/openfumes-scorer/scorer.sqlite 'select x from moved'"]:
            assert machine.succeed(command) == spare.succeed(command), command
        events = f"{nak} req -k 0 ws://127.0.0.1:7777 2> /dev/null | sort"
        assert person in machine.succeed(events) and machine.succeed(events) == spare.succeed(events)
        spare.succeed("systemctl is-active openfumes-relay openfumes-scorer openfumes-beta openfumes-admin")

    with subtest("it makes its nightly copy, and all of it comes back after a restart"):
        machine.succeed("systemctl start openfumes-backup && ls /var/lib/openfumes-backup/*/events.jsonl.gz")
        machine.shutdown()
        machine.start()
        machine.wait_for_unit("multi-user.target")
        machine.wait_until_succeeds("curl -fsS http://127.0.0.1:8080/v1/health", timeout=90)
        machine.succeed("systemctl is-active openfumes-scorer openfumes-relay openfumes-beta openfumes-tunnel openfumes-admin nginx")
  '';
}
