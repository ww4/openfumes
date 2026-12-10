{
  description = "OpenFumes: the app, its server and the development shell";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-26.11";
    # Applies what is merged here to the server. infra/nixos/host.nix
    comin.url = "github:nlewo/comin";
    comin.inputs.nixpkgs.follows = "nixpkgs";
  };

  outputs = { self, nixpkgs, comin }:
    let
      systems = [ "x86_64-linux" "aarch64-linux" ];
      forAll = f: nixpkgs.lib.genAttrs systems (s: f nixpkgs.legacyPackages.${s});
      pkgs = nixpkgs.legacyPackages.x86_64-linux;
    in
    {
      devShells = forAll (pkgs: {
        default = pkgs.mkShell {
          packages = [ pkgs.nodejs_22 pkgs.pnpm pkgs.sqlite pkgs.osmium-tool pkgs.curl pkgs.strfry pkgs.librsvg ];
        };
        # A browser to take the splash page's pictures of the app with. Large, so it is fetched only for that.
        screens = pkgs.mkShell {
          packages = [ pkgs.nodejs_22 ];
          CHROMIUM = "${pkgs.chromium}/bin/chromium";
        };
      });

      nixosModules.default = import ./infra/nixos/module.nix { inherit self; };

      nixosConfigurations.openfumes = nixpkgs.lib.nixosSystem {
        system = "x86_64-linux";
        modules = [ comin.nixosModules.comin self.nixosModules.default ./infra/nixos/host.nix ];
      };

      packages.x86_64-linux = {
        default = self.nixosConfigurations.openfumes.config.services.openfumes.package;
        # A container template for Proxmox, with the server in it
        container = self.nixosConfigurations.openfumes.config.system.build.tarball;
      };

      checks.x86_64-linux.server = import ./infra/nixos/test.nix { inherit self pkgs; };
    };
}
