{
  description = "OpenFumes dev shell";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-26.11";

  outputs = { nixpkgs, ... }:
    let
      systems = [ "x86_64-linux" "aarch64-linux" ];
      forAll = f: nixpkgs.lib.genAttrs systems (s: f nixpkgs.legacyPackages.${s});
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
    };
}
