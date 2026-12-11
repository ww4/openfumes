interface ImportMetaEnv {
  readonly VITE_API_URL?: string;
  readonly VITE_RELAY_URLS?: string;
  readonly VITE_PROFILE_RELAY_URLS?: string;
  readonly VITE_SIGNER_RELAY_URLS?: string;
  readonly VITE_MAP_STYLE_URL?: string;
  readonly VITE_MAP_STYLE_DARK_URL?: string;
  readonly VITE_GEOCODER_URL?: string;
  readonly VITE_PUBLIC_URL?: string;
  readonly VITE_FEEDBACK?: string;
  readonly VITE_SOURCE_URL?: string;
}

/** A NIP-07 browser extension */
interface Window {
  nostr?: {
    getPublicKey(): Promise<string>;
    signEvent(template: import('nostr-tools/pure').EventTemplate): Promise<import('nostr-tools/pure').Event>;
  };
}
