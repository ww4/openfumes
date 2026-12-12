const env = import.meta.env;
const sameHost = (path: string) => `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${path}`;

/** Addresses of the services the app uses. See .env.example. By default the API and relay are on the app's own host. */
export const config = {
  apiUrl: env.VITE_API_URL || '',
  relayUrls: (env.VITE_RELAY_URLS || sameHost('/relay')).split(',').map((url) => url.trim()),
  /** Public relays where people's Nostr profiles are found, and where wallet services can publish receipts */
  profileRelayUrls: (env.VITE_PROFILE_RELAY_URLS || 'wss://purplepag.es,wss://relay.damus.io,wss://nos.lol').split(',').map((url) => url.trim()),
  /** Relays that carry messages between the app and a person's signer app, encrypted */
  signerRelayUrls: (env.VITE_SIGNER_RELAY_URLS || 'wss://relay.primal.net,wss://nos.lol').split(',').map((url) => url.trim()),
  mapStyleUrl: env.VITE_MAP_STYLE_URL || 'https://tiles.openfreemap.org/styles/positron',
  mapStyleDarkUrl: env.VITE_MAP_STYLE_DARK_URL || 'https://tiles.openfreemap.org/styles/dark',
  geocoderUrl: env.VITE_GEOCODER_URL || 'https://photon.komoot.io/api/',
  /** The app's public address, linked from posts. Left out of posts when the public cannot open it. */
  publicUrl: env.VITE_PUBLIC_URL || null,
  /** Whether the server takes feedback at /feedback */
  feedback: env.VITE_FEEDBACK === 'yes',
  /** Whether the server takes photos that the app read wrong, from testers who choose to send them, at /scan-photo */
  scanPhotos: env.VITE_SCAN_PHOTOS === 'yes',
  /** Where this deployment's source code can be downloaded. The AGPL requires offering it. */
  sourceUrl: env.VITE_SOURCE_URL || null,
};
