# The app and everything it needs, in the layout infra/release.sh makes: the scorer with its production dependencies, the
# built web app, the relay's write policy, the splash page, the station and charger lists, and the tool that updates the
# station list.
{ lib, stdenvNoCC, nodejs_22, pnpm, fetchPnpmDeps, pnpmConfigHook, python3, xz, chromium, fontconfig, noto-fonts, liberation_ttf
, publicUrl
, sourceUrl ? "https://github.com/ww4/openfumes"
}:

let
  root = ../..;
in
stdenvNoCC.mkDerivation (finalAttrs: {
  pname = "openfumes";
  version = "0";

  # Only what goes into it, so that a change to the docs does not build it again.
  src = lib.fileset.toSource {
    inherit root;
    fileset = lib.fileset.unions [
      (lib.fileset.difference ../../apps (lib.fileset.fileFilter (f: lib.hasInfix ".test." f.name) ../../apps))
      ../../packages
      ../../tools
      ../../examples
      ../../infra/write-policy.mjs
      ../../infra/splash
      ../../infra/beta
      (lib.fileset.fileFilter (f: f.hasExt "xz" || lib.hasSuffix ".seed.json" f.name) ../../data)
      ../../package.json
      ../../pnpm-lock.yaml
      ../../pnpm-workspace.yaml
      ../../tsconfig.base.json
      ../../README.md
      ../../docs/spec
      ../../LICENSE
      ../../DATA_LICENSE
    ];
  };

  # After a change to pnpm-lock.yaml, `nix build` says which hash belongs here.
  pnpmDeps = fetchPnpmDeps {
    inherit (finalAttrs) pname version src;
    inherit pnpm;
    fetcherVersion = 5;
    hash = "sha256-Cyml1MK6k89n2tWwAZYNC48F6vmGTDLG651D3eIZ1i4=";
  };

  nativeBuildInputs = [ nodejs_22 pnpm pnpmConfigHook python3 xz ];

  env = {
    CI = "true";
    VITE_PUBLIC_URL = publicUrl;
    VITE_SOURCE_URL = sourceUrl;
    VITE_FEEDBACK = "yes";
    VITE_SCAN_PHOTOS = "yes";
  };

  buildPhase = ''
    runHook preBuild
    pnpm --filter @openfumes/web build
    # What the account that answers questions on Nostr knows about OpenFumes
    mkdir apps/answers/knowledge
    (cd apps/web && node faq-text.mjs > ../answers/knowledge/faq.md)
    cp README.md docs/spec/openfumes-v1.md apps/answers/knowledge/
    # Start again with only what the scorer needs to run.
    rm -rf node_modules apps/*/node_modules packages/*/node_modules tools/*/node_modules
    pnpm install --offline --frozen-lockfile --ignore-scripts --prod --filter '@openfumes/scorer...' --filter '@openfumes/answers...' --filter '@openfumes/import-stations...'
    # The splash page has pictures of this very build of the app, taken now. The map in them comes from
    # infra/splash/screens/tiles, since a build has no internet. Other text is in the fonts, and with fontconfig's
    # usual rules, of a Linux desktop. The pictures in infra/splash/pictures are for README.md.
    cat > $TMPDIR/fonts.conf <<FONTS
    <fontconfig><include>${fontconfig.out}/etc/fonts/conf.d</include><dir>${noto-fonts}</dir><dir>${liberation_ttf}</dir><cachedir>$TMPDIR/fontconfig</cachedir></fontconfig>
    FONTS
    HOME=$TMPDIR FONTCONFIG_FILE=$TMPDIR/fonts.conf CHROMIUM=${lib.getExe chromium} node infra/splash/screens/take.mjs apps/web/dist $TMPDIR/pictures
    bash infra/splash/page.sh $TMPDIR/pictures splash
    unxz data/*.xz
    runHook postBuild
  '';

  installPhase = ''
    runHook preInstall
    mkdir -p $out/infra
    mv apps packages tools node_modules package.json pnpm-workspace.yaml tsconfig.base.json LICENSE DATA_LICENSE data splash $out/
    cp infra/write-policy.mjs $out/infra/
    cp -r infra/beta $out/infra/
    # The database driver comes with builds for other systems.
    find $out/node_modules -path '*better-sqlite3/prebuilds/*' -name '*.node' ! -name 'linux-x64.node' -delete
    runHook postInstall
  '';

  # The scorer runs from here as it is, so nothing is to be changed in it.
  dontFixup = true;
  passthru.nodejs = nodejs_22;
  meta.license = lib.licenses.agpl3Plus;
})
