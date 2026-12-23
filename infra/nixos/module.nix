# OpenFumes on NixOS: the relay, the scorer, the web server, the splash page, the page for approving beta testers, the
# Cloudflare tunnel and the nightly copy. Nothing listens on the network. docs/deploy-nixos.md says how to use it.
{ self }:
{ config, lib, pkgs, ... }:

let
  cfg = config.services.openfumes;
  node = lib.getExe cfg.package.nodejs;
  secrets = cfg.secretsDir;
  state = "/var/lib";
  public = "${cfg.package}/apps/web/dist";

  # The same settings the Ubuntu package uses, with this system's paths.
  adapt = file: lib.replaceStrings
    [ "/opt/openfumes/current/apps/web/dist" "/opt/openfumes/current" "/opt/openfumes-splash/site" "/etc/nginx/openfumes-proxy.conf" "exec node" "OPENFUMES_VERSION" "OPENFUMES_APP_URL" ]
    [ public "${cfg.package}" "${cfg.package}/splash" "${../deploy/files/nginx-proxy.conf}" "exec ${node}" cfg.version cfg.appUrl ]
    (builtins.readFile file);
  strfryConf = pkgs.writeText "strfry.conf" (adapt ../deploy/files/strfry.conf);

  # strfry logs the address of every visitor with the time, and has no setting for it. Beside the public reports that
  # would say who sent the anonymous ones, so those lines never reach the journal.
  relay = pkgs.writeShellScript "openfumes-relay" ''
    exec ${lib.getExe pkgs.strfry} --config=${strfryConf} relay 2> >(exec ${lib.getExe pkgs.gnugrep} --line-buffered -vE '(Connect|Disconnect) from ')
  '';

  hardened = {
    Restart = "on-failure";
    RestartSec = 10;
    NoNewPrivileges = true;
    ProtectSystem = "strict";
    ProtectHome = true;
    PrivateTmp = true;
    RestrictAddressFamilies = [ "AF_INET" "AF_INET6" "AF_UNIX" ];
    CapabilityBoundingSet = "";
  };

  tool = name: runtimeInputs: text: pkgs.writeShellApplication { inherit name text; runtimeInputs = [ pkgs.coreutils pkgs.gnugrep pkgs.gnused config.systemd.package ] ++ runtimeInputs; };
  settings = ''
    secrets=${secrets}
    state=${state}
    node=${node}
    package=${cfg.package}
    group=${lib.escapeShellArg cfg.admin.group}
    public_url=${cfg.publicUrl}
    export secrets state node package group public_url
  '';
  backup = tool "openfumes-backup" [ pkgs.sqlite pkgs.strfry pkgs.gzip pkgs.findutils ] ''
    export STRFRY=strfry STRFRY_CONFIG=${strfryConf}
    ${builtins.readFile ../deploy/backup.sh}
  '';
  import' = tool "openfumes-import" [ pkgs.gnutar pkgs.sqlite pkgs.curl pkgs.strfry pkgs.gzip ] (settings + "strfry_config=${strfryConf}\n" + builtins.readFile ./import.sh);
  offsite = tool "openfumes-offsite" [ backup import' pkgs.age pkgs.curl pkgs.findutils pkgs.gnutar pkgs.gzip pkgs.ncurses pkgs.sqlite ] (settings + builtins.readFile ./offsite.sh);
  secret = tool "openfumes-secret" [ ] (settings + builtins.readFile ./secret.sh);
  block = tool "openfumes-block" [ pkgs.sqlite pkgs.strfry pkgs.util-linux ] (settings + "strfry_config=${strfryConf}\n" + builtins.readFile ./block.sh);
  osmSetup = tool "openfumes-osm-setup" [ ] (settings + builtins.readFile ./osm-setup.sh);
  adminSetup = tool "openfumes-admin-setup" [ ] (settings + builtins.readFile ./admin-setup.sh);
  answersSetup = tool "openfumes-answers-setup" [ ] (settings + builtins.readFile ./answers-setup.sh);
  answers = "${cfg.package}/apps/answers";
  answersEnv = {
    ANSWERS_FILE = "${state}/openfumes-admin/answers.jsonl";
    ANSWERS_SETTINGS = "${state}/openfumes-admin/answers-settings.json";
    ANSWERS_LAST_RUN = "${state}/openfumes-admin/answers-last-run";
    # Private messages to pledgers when someone earned their pledge, sent by the project account
    CLAIM_NOTICES_FILE = "${state}/openfumes-admin/claim-notices.jsonl";
    MESSAGE_TO_FILE = "${state}/openfumes-access-requests/message-to.jsonl";
  };
in
{
  options.services.openfumes = {
    enable = lib.mkEnableOption "OpenFumes";
    publicUrl = lib.mkOption {
      type = lib.types.strMatching "https://[a-z0-9.-]+";
      example = "https://example.org";
      description = "The address in people's posts. It is built into the app.";
    };
    appUrl = lib.mkOption {
      type = lib.types.strMatching "https://[a-z0-9.-]+";
      default = cfg.publicUrl;
      defaultText = lib.literalExpression "config.services.openfumes.publicUrl";
      description = "The address people open the app at.";
    };
    package = lib.mkOption {
      type = lib.types.package;
      default = pkgs.callPackage ./package.nix { inherit (cfg) publicUrl; };
      defaultText = lib.literalMD "this repository, built for `publicUrl`";
      description = "The built app.";
    };
    version = lib.mkOption {
      type = lib.types.str;
      default = self.shortRev or self.dirtyShortRev or "unknown";
      defaultText = lib.literalMD "the commit";
      description = "Shown at `/version` beside the splash page, to see what is running.";
    };
    secretsDir = lib.mkOption {
      type = lib.types.str;
      default = "/var/lib/openfumes-secrets";
      description = "Where the keys are. Only root can read it, and they are never in the Nix store.";
    };
    mirrorRelays = lib.mkOption {
      type = lib.types.listOf (lib.types.strMatching "wss://[a-z0-9./-]+");
      default = [ ];
      example = [ "wss://relay.example" ];
      description = "Public relays that get a copy of every accepted report, name and pledge soon after it arrived. A copy cannot be taken back.";
    };
    approvedOnly = lib.mkOption {
      type = lib.types.bool;
      default = true;
      description = ''
        Whether only keys approved on the admin page may send reports, pledges and the like. People ask from the app, or
        open the link in the invitation emailed to them. Everyone may look at the map either way.
      '';
    };
    admin.group = lib.mkOption {
      type = lib.types.str;
      default = "OpenFumes testers";
      description = "The Cloudflare Access group of the people who may open the app.";
    };
    admin.url = lib.mkOption {
      type = lib.types.nullOr (lib.types.strMatching "https://[a-z0-9.-]+");
      default = null;
      example = "https://admin.example.org";
      description = "The address of the admin page, for the link in emails.";
    };
    admin.from = lib.mkOption {
      type = lib.types.str;
      default = "notify@${lib.removePrefix "https://" cfg.publicUrl}";
      defaultText = lib.literalMD "`notify@` and the host of `publicUrl`";
      description = "The sender of the emails about new requests and feedback. Its domain must be verified in Postmark, or, without Postmark, be in the Cloudflare account with Email Routing on.";
    };
    admin.sender = lib.mkOption {
      type = lib.types.strMatching "[^[:space:]@<>\"]+@[^[:space:]@<>\"]+";
      default = "hello@${lib.removePrefix "https://" cfg.publicUrl}";
      defaultText = lib.literalMD "`hello@` and the host of `publicUrl`";
      description = "The sender of the emails to testers, sent through Postmark. Replies go to this address too, so it must reach someone. Its domain must be verified in Postmark.";
    };
    admin.senderName = lib.mkOption {
      type = lib.types.strMatching "[^\n\"<>]{1,60}";
      default = "OpenFumes";
      description = "The name shown as the sender of the emails to testers.";
    };
    android.package = lib.mkOption {
      type = lib.types.strMatching "[a-z][a-z0-9_]*(\\.[a-z][a-z0-9_]*)+";
      default = "org.openfumes.app";
      description = "The Android app's package name, from apps/android/app/build.gradle.kts.";
    };
    android.certFingerprints = lib.mkOption {
      type = lib.types.listOf (lib.types.strMatching "([0-9A-F]{2}:){31}[0-9A-F]{2}");
      default = [ ];
      example = [ "AB:CD:...:EF" ];
      description = "SHA-256 fingerprints of the certificates the Android app is signed with, in capitals with colons as keytool prints them. They are public. Listed at /.well-known/assetlinks.json on the app's address, so phones open the app full screen and not with an address bar. apps/android/README.md says how to get one.";
    };
  };

  config = lib.mkIf cfg.enable {
    users.users = lib.genAttrs [ "openfumes-relay" "openfumes-scorer" "openfumes-beta" "openfumes-admin" "openfumes-stations" ] (name: { isSystemUser = true; group = name; });
    users.groups = lib.genAttrs [ "openfumes-relay" "openfumes-scorer" "openfumes-beta" "openfumes-admin" "openfumes-stations" ] (_: { });

    systemd.tmpfiles.settings.openfumes = {
      ${secrets}.d = { mode = "0700"; user = "root"; group = "root"; };
      "${state}/openfumes-offsite".d = { mode = "0755"; user = "root"; group = "root"; };
      "${state}/openfumes-blocked".d = { mode = "0755"; user = "root"; group = "root"; };
      "${state}/openfumes-nostr".d = { mode = "0755"; user = "root"; group = "root"; };
      # The approved keys, for the relay and the scorer; and the requests from the app, for the admin page.
      "${state}/openfumes-access".d = { mode = "0755"; user = "openfumes-admin"; group = "openfumes-admin"; };
      "${state}/openfumes-access-requests".d = { mode = "2750"; user = "openfumes-scorer"; group = "openfumes-admin"; };
    };
    # Says that the Android app belongs to this site. nginx.conf serves it.
    environment.etc."openfumes/assetlinks.json" = lib.mkIf (cfg.android.certFingerprints != [ ]) {
      text = builtins.toJSON [{
        relation = [ "delegate_permission/common.handle_all_urls" ];
        target = { namespace = "android_app"; package_name = cfg.android.package; sha256_cert_fingerprints = cfg.android.certFingerprints; };
      }];
    };
    environment.systemPackages = [ backup import' secret block offsite adminSetup osmSetup answersSetup ];

    services.nginx = {
      enable = true;
      appendHttpConfig = adapt ../deploy/files/nginx.conf + adapt ../splash/server/nginx.conf;
    };

    systemd.services = {
      openfumes-relay = {
        description = "OpenFumes relay (strfry)";
        wantedBy = [ "multi-user.target" ];
        after = [ "network.target" ];
        unitConfig.ConditionPathExists = "${secrets}/relay.env";
        path = [ pkgs.bash ]; # strfry starts its write policy with sh
        environment = {
          BLOCKED_PATH = "${state}/openfumes-blocked/blocked.txt";
          APPROVED_PATH = lib.mkIf cfg.approvedOnly "${state}/openfumes-access/approved.txt";
        };
        serviceConfig = hardened // {
          User = "openfumes-relay";
          ExecStart = relay;
          EnvironmentFile = "${secrets}/relay.env";
          StateDirectory = "openfumes-relay";
          StateDirectoryMode = "0750";
          LimitNOFILE = 65536;
          MemoryMax = "512M";
        };
      };

      openfumes-scorer = {
        description = "OpenFumes scorer and API";
        wantedBy = [ "multi-user.target" ];
        wants = [ "network-online.target" ];
        after = [ "network-online.target" "openfumes-relay.service" ];
        unitConfig.ConditionPathExists = "${secrets}/scorer.env";
        environment = {
          NODE_ENV = "production";
          RELAY_URLS = "ws://127.0.0.1:7777";
          MIRROR_RELAY_URLS = lib.concatStringsSep "," cfg.mirrorRelays;
          MIRROR_PAUSE_PATH = "${state}/openfumes-blocked/copies-paused";
          PROFILE_RELAY_URLS = "wss://purplepag.es,wss://relay.damus.io,wss://nos.lol";
          DB_PATH = "${state}/openfumes-scorer/scorer.sqlite";
          STATIONS_PATH = "${cfg.package}/data/stations.ndjson";
          UPDATED_STATIONS_PATH = "${state}/openfumes-stations/stations.ndjson";
          BLOCKED_PATH = "${state}/openfumes-blocked/blocked.txt";
          APPROVED_PATH = lib.mkIf cfg.approvedOnly "${state}/openfumes-access/approved.txt";
          ACCESS_REQUESTS_PATH = lib.mkIf cfg.approvedOnly "${state}/openfumes-access-requests/requests.jsonl";
          # Where people want messages about their pledges, for the admin service, which sends them
          MESSAGE_TO_PATH = "${state}/openfumes-access-requests/message-to.jsonl";
          CHARGERS_PATH = "${cfg.package}/data/chargers.ndjson";
          CHAIN_STOPS_PATH = "${cfg.package}/data/chain-stops.ndjson";
          # Stores that post their prices online, to link to (docs/price-pages.md)
          PRICE_PAGES_PATH = "${cfg.package}/data/price-pages.ndjson";
          # Stations that may be truck stops, to ask drivers about (docs/truck-stops.md)
          TRUCK_QUESTIONS_PATH = "${cfg.package}/data/truck-questions.ndjson";
          HOST = "127.0.0.1";
          PORT = "4180";
          # Used only until ORS_API_KEY is there. Nothing answers, so routes fail and everything else works.
          ROUTER_URL = "http://127.0.0.1:9";
        };
        serviceConfig = hardened // {
          User = "openfumes-scorer";
          WorkingDirectory = "${cfg.package}/apps/scorer";
          ExecStart = "${node} --import tsx src/main.ts";
          EnvironmentFile = "${secrets}/scorer.env";
          StateDirectory = "openfumes-scorer";
          StateDirectoryMode = "0750";
          ReadWritePaths = [ "${state}/openfumes-access-requests" ];
          MemoryMax = "768M";
        };
      };

      openfumes-beta = {
        description = "OpenFumes requests for beta access";
        wantedBy = [ "multi-user.target" ];
        environment = {
          NODE_ENV = "production"; PORT = "4190"; REQUESTS_FILE = "${state}/openfumes-beta/requests.jsonl"; FEEDBACK_FILE = "${state}/openfumes-beta/feedback.jsonl";
          # Photos the app read wrong, sent by testers who chose to. Kept 90 days, and never in the copies at Cloudflare.
          PHOTOS_DIR = "${state}/openfumes-photos";
        };
        serviceConfig = hardened // {
          User = "openfumes-beta";
          ExecStart = "${node} --max-old-space-size=48 ${../splash/server/requests.mjs}";
          StateDirectory = [ "openfumes-beta" "openfumes-photos" ];
          StateDirectoryMode = "0750";
          UMask = "0027";
          MemoryMax = "128M";
        };
      };

      openfumes-admin = {
        description = "OpenFumes page for approving beta testers";
        wantedBy = [ "multi-user.target" ];
        after = [ "openfumes-beta.service" ];
        unitConfig.ConditionPathExists = "${secrets}/admin.env";
        environment = {
          NODE_ENV = "production";
          PORT = "4191";
          REQUESTS_FILE = "${state}/openfumes-beta/requests.jsonl";
          FEEDBACK_FILE = "${state}/openfumes-beta/feedback.jsonl";
          PHOTOS_DIR = "${state}/openfumes-photos";
          DONE_FILE = "${state}/openfumes-admin/done.jsonl";
          MESSAGE_FILE = "${state}/openfumes-admin/message.json";
          OFFSITE_FILE = "${state}/openfumes-offsite/last.json";
          NOTIFIED_FILE = "${state}/openfumes-admin/notified.json";
          REVIEWED_FILE = "${state}/openfumes-admin/reviewed.jsonl";
          NOTIFY_FROM = cfg.admin.from;
          MAIL_FROM = cfg.admin.sender;
          MAIL_FROM_NAME = cfg.admin.senderName;
          EMAILED_FILE = "${state}/openfumes-admin/emailed.jsonl";
          ANSWERED_FILE = "${state}/openfumes-admin/answered.jsonl";
          ADMIN_URL = lib.mkIf (cfg.admin.url != null) cfg.admin.url;
          DECLINED_FILE = "${state}/openfumes-admin/declined.jsonl";
          APP_URL = cfg.appUrl;
          SCORER_URL = "http://127.0.0.1:4180";
          OSM_FILE = "${state}/openfumes-admin/osm.jsonl";
          OSM_ABOUT = "https://wiki.openstreetmap.org/wiki/Organised_Editing/Activities/OpenFumes";
          ACCESS_GROUP = cfg.admin.group;
          VERSION = cfg.version;
        } // answersEnv // lib.optionalAttrs cfg.approvedOnly {
          APPROVED_FILE = "${state}/openfumes-access/approved.txt";
          KEYS_FILE = "${state}/openfumes-admin/keys.jsonl";
          INVITES_FILE = "${state}/openfumes-admin/invites.json";
          ACCESS_REQUESTS_FILE = "${state}/openfumes-access-requests/requests.jsonl";
        };
        serviceConfig = hardened // {
          User = "openfumes-admin";
          SupplementaryGroups = [ "openfumes-beta" ];
          ExecStart = "${node} --max-old-space-size=64 ${cfg.package}/infra/beta/admin.mjs";
          EnvironmentFile = [ "${secrets}/admin.env" "-${secrets}/osm.env" "-${secrets}/postmark.env" "-${secrets}/answers.env" ];
          StateDirectory = "openfumes-admin";
          StateDirectoryMode = "0700";
          ReadWritePaths = [ "${state}/openfumes-access" ];
          MemoryMax = "128M";
        };
      };

      # Finds questions about OpenFumes on Nostr and drafts answers. Posting is left to the admin page, after a person
      # approved. Does nothing until openfumes-answers-setup has given it a Claude API key.
      openfumes-answers = {
        description = "Find questions about OpenFumes on Nostr and draft answers";
        wants = [ "network-online.target" ];
        after = [ "network-online.target" ];
        unitConfig.ConditionPathExists = "${secrets}/answers-draft.env";
        environment = answersEnv // {
          NODE_ENV = "production";
          ANSWERS_KNOWLEDGE = lib.concatMapStringsSep ":" (f: "${answers}/knowledge/${f}") [ "faq.md" "README.md" "openfumes-v1.md" ];
        };
        serviceConfig = hardened // {
          Type = "oneshot";
          Restart = "no";
          User = "openfumes-admin";
          ExecStart = "${node} --max-old-space-size=96 ${answers}/src/run.mjs";
          EnvironmentFile = "${secrets}/answers-draft.env";
          StateDirectory = "openfumes-admin";
          StateDirectoryMode = "0700";
          TimeoutStartSec = "10min";
          MemoryMax = "192M";
        };
      };

      openfumes-tunnel = {
        description = "OpenFumes tunnel to Cloudflare";
        wantedBy = [ "multi-user.target" ];
        wants = [ "network-online.target" ];
        after = [ "network-online.target" ];
        unitConfig.ConditionPathExists = "${secrets}/tunnel-token";
        serviceConfig = hardened // {
          Type = "notify";
          DynamicUser = true;
          LoadCredential = "token:${secrets}/tunnel-token";
          ExecStart = "${lib.getExe pkgs.cloudflared} --no-autoupdate tunnel --metrics 127.0.0.1:20241 run --token-file \${CREDENTIALS_DIRECTORY}/token";
          TimeoutStartSec = 60;
          RestrictAddressFamilies = hardened.RestrictAddressFamilies ++ [ "AF_NETLINK" ];
          MemoryMax = "256M";
        };
      };

      # Brings the station list up to date with OpenStreetMap, then restarts the scorer to read it. The first run downloads
      # the US extract, about 12 GB (several hours from Geofabrik, which throttles), which is kept and updated with each day's changes after that.
      # Canada's extract, 6.5 GB, is downloaded once a week and deleted again, which takes no more disk than updating the US one.
      openfumes-stations = {
        description = "Update the OpenFumes station list from OpenStreetMap";
        wants = [ "network-online.target" ];
        after = [ "network-online.target" ];
        path = [ pkgs.curl pkgs.coreutils pkgs.osmium-tool pkgs.python3Packages.osmium ];
        environment = {
          DATA_DIR = "${state}/openfumes-stations";
          KEEP_EXTRACT = "yes";
          OSM_EXTRACT_URL = "https://download.geofabrik.de/north-america/us/us-latest.osm.pbf";
          CANADA_EXTRACT_URL = "https://download.geofabrik.de/north-america/canada-latest.osm.pbf";
          PREVIOUS_LIST = "${cfg.package}/data/stations.ndjson";
        };
        serviceConfig = hardened // {
          Type = "oneshot";
          Restart = "no";
          User = "openfumes-stations";
          WorkingDirectory = "${cfg.package}/tools/import-stations";
          ExecStart = "${node} --import tsx src/main.ts";
          # The scorer reads the list only when it starts.
          ExecStartPost = "+${config.systemd.package}/bin/systemctl try-restart openfumes-scorer.service";
          StateDirectory = "openfumes-stations";
          StateDirectoryMode = "0755";
          UMask = "0022";
          Nice = 10;
          IOSchedulingClass = "idle";
          MemoryMax = "3G";
          TimeoutStartSec = "20h";
        };
      };

      openfumes-backup = {
        description = "Copy the OpenFumes databases";
        unitConfig.ConditionPathExists = "${state}/openfumes-scorer/scorer.sqlite";
        serviceConfig = {
          Type = "oneshot";
          ExecStart = lib.getExe backup;
          StateDirectory = "openfumes-backup";
          StateDirectoryMode = "0700";
          UMask = "0077";
        };
      };
    };
    # Does nothing until `openfumes-offsite setup` has connected it.
    systemd.services.openfumes-offsite = {
      description = "Send an encrypted copy of OpenFumes to Cloudflare R2";
      wants = [ "network-online.target" ];
      after = [ "network-online.target" ];
      unitConfig.ConditionPathExists = "${secrets}/offsite.env";
      serviceConfig = { Type = "oneshot"; ExecStart = "${lib.getExe offsite} now"; };
    };
    systemd.timers.openfumes-offsite = {
      wantedBy = [ "timers.target" ];
      timerConfig = { OnCalendar = "*-*-* 03:10"; RandomizedDelaySec = "20min"; Persistent = true; };
    };
    systemd.timers.openfumes-answers = {
      wantedBy = [ "timers.target" ];
      timerConfig = { OnCalendar = "*:0/15"; RandomizedDelaySec = "2min"; Persistent = true; };
    };
    systemd.timers.openfumes-stations = {
      wantedBy = [ "timers.target" ];
      # Once a day, after the nightly copies.
      timerConfig = { OnCalendar = "*-*-* 04:40"; RandomizedDelaySec = "20min"; Persistent = true; };
    };
    systemd.timers.openfumes-backup = {
      wantedBy = [ "timers.target" ];
      timerConfig = { OnCalendar = "*-*-* 02:10"; RandomizedDelaySec = "10min"; Persistent = true; };
    };
  };
}
