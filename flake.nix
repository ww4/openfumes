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
      devShells = nixpkgs.lib.recursiveUpdate (forAll (pkgs: {
        default = pkgs.mkShell {
          packages = [ pkgs.nodejs_22 pkgs.pnpm pkgs.sqlite pkgs.osmium-tool pkgs.curl pkgs.strfry pkgs.librsvg ];
        };
        # A browser to take the splash page's pictures of the app with. Large, so it is fetched only for that.
        screens = pkgs.mkShell {
          packages = [ pkgs.nodejs_22 ];
          CHROMIUM = "${pkgs.chromium}/bin/chromium";
        };
      })) {
        # Builds the Android app in apps/android. Google ships the SDK for x86_64 only. Using it means accepting
        # the Android SDK license, which is why this shell is separate. apps/android/README.md says how to use it.
        x86_64-linux.android =
          let
            pkgs = import nixpkgs { system = "x86_64-linux"; config = { allowUnfree = true; android_sdk.accept_license = true; }; };
            sdk = (pkgs.androidenv.composeAndroidPackages {
              platformVersions = [ "36" ];
              buildToolsVersions = [ "36.0.0" ];
              includeEmulator = false;
              includeNDK = false;
            }).androidsdk;
          in
          pkgs.mkShell {
            packages = [ pkgs.jdk17 pkgs.gradle_9 sdk pkgs.librsvg pkgs.imagemagick ];
            ANDROID_HOME = "${sdk}/libexec/android-sdk";
            JAVA_HOME = pkgs.jdk17.home;
            # The aapt2 that Gradle downloads does not run on NixOS; this one does.
            GRADLE_OPTS = "-Dorg.gradle.project.android.aapt2FromMavenOverride=${sdk}/libexec/android-sdk/build-tools/36.0.0/aapt2";
          };
      };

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
