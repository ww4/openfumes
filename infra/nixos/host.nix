# The server behind openfumes.org: a NixOS container on Proxmox that updates itself. comin looks at the public copy of
# this repository every minute, and what is on its main branch is what runs here. It needs no token for that, and holds
# nothing of the network it is in: Proxmox gives it its address.
{ lib, modulesPath, pkgs, ... }:
{
  imports = [ (modulesPath + "/virtualisation/proxmox-lxc.nix") ];

  services.openfumes = {
    enable = true;
    publicUrl = "https://openfumes.org";
    appUrl = "https://app.openfumes.org";
    # So that the prices outlive this server. The first two were seen to keep kinds like ours for months.
    mirrorRelays = [ "wss://nostr.mom" "wss://relay.nostr.net" "wss://nos.lol" "wss://offchain.pub" ];
    admin.url = "https://admin.openfumes.org";
    # The Android app's signing certificate (apps/android). Public: it is in every copy of the app.
    android.certFingerprints = [ "4D:5B:7C:ED:AF:72:FF:26:47:2A:7C:DB:BA:38:A9:2A:E4:8B:4F:F9:1E:03:DA:98:E0:1C:D5:FF:42:BC:28:87" ];
  };

  services.comin = {
    enable = true;
    exporter.listen_address = "127.0.0.1";
    remotes = [{
      name = "origin";
      url = "https://github.com/ww4/openfumes.git";
      branches.main.name = "main";
      branches.testing.name = ""; # off: only what is merged runs here
    }];
  };
  # comin picks the configuration by this name.
  proxmoxLXC.manageHostName = true;
  networking.hostName = "openfumes";

  # "pct enter" on the node opens a shell, so no login over the network is needed.
  services.openssh.enable = false;
  networking.firewall.enable = true;
  # Proxmox sets the address, but not the DNS server.
  services.resolved = {
    enable = true;
    settings.Resolve = { DNS = [ "1.1.1.1" "1.0.0.1" ]; LLMNR = false; MulticastDNS = false; };
  };

  nix.settings = {
    experimental-features = [ "nix-command" "flakes" ];
    max-jobs = 1;
  };
  nix.gc = { automatic = true; dates = "weekly"; options = "--delete-older-than 14d"; };
  services.journald.settings.Journal = { SystemMaxUse = "200M"; MaxRetentionSec = "14day"; };
  environment.systemPackages = [ pkgs.curl pkgs.jq ];
  documentation.enable = false;
  time.timeZone = "America/New_York";
  system.stateVersion = "26.11";
}
