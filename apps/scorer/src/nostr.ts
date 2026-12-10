import { SimplePool, useWebSocketImplementation as usePoolWebSocket } from 'nostr-tools/pool';
import { Relay, useWebSocketImplementation as useRelayWebSocket } from 'nostr-tools/relay';
import { WebSocket } from 'ws';

// With Node's own WebSocket, a refused connection sends nostr-tools into endless recursion and crashes the process.
usePoolWebSocket(WebSocket);
useRelayWebSocket(WebSocket);

export { Relay, SimplePool };
