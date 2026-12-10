import { lookup as dnsLookup } from 'node:dns/promises';
import { request } from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';

const TIMEOUT_MS = 10_000;
const MAX_BYTES = 64 * 1024;

const reserved = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24],
  ['224.0.0.0', 3],
] as const) reserved.addSubnet(network, prefix, 'ipv4');

/** Whether an address is on the open internet. Of IPv6, only the global range 2000::/3 counts. */
export function isPublicAddress(address: string): boolean {
  if (isIP(address) === 4) return !reserved.check(address, 'ipv4');
  return isIP(address) === 6 && /^[23]/.test(address) && !/^2002:|^2001:0?0?0?0?:/i.test(address);
}

type Resolve = (host: string) => Promise<{ address: string; family: number }[]>;

/**
 * GET JSON from an address that a stranger chose, such as the domain of a Lightning address. Only HTTPS on a public
 * address is allowed, so nobody can use the scorer to reach this machine's own network. The address is checked as the
 * connection is made, so a name cannot change where it points in between, and redirects are not followed.
 */
export async function fetchPublicJson(
  url: string,
  { resolve = (host) => dnsLookup(host, { all: true }), port }: { resolve?: Resolve; port?: number } = {},
): Promise<unknown> {
  const { protocol, hostname, port: urlPort, username, password } = new URL(url);
  if (protocol !== 'https:' || urlPort || username || password || isIP(hostname.replace(/^\[|\]$/g, '')) || !hostname.includes('.')) {
    throw new Error(`Address not allowed: ${hostname}`);
  }
  const lookup: LookupFunction = (host, options, callback) => {
    resolve(host).then(
      (found) => {
        const bad = found.find(({ address }) => !isPublicAddress(address));
        if (bad || !found[0]) return callback(new Error(`${host} is not public`), '', 0);
        if (options.all) callback(null, found);
        else callback(null, found[0].address, found[0].family);
      },
      (error: Error) => callback(error as NodeJS.ErrnoException, '', 0),
    );
  };
  return new Promise((done, fail) => {
    const req = request(url, { lookup, port, headers: { accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT_MS) }, (res) => {
      if (res.statusCode !== 200) {
        res.destroy();
        return fail(new Error(`${hostname} answered ${res.statusCode}`));
      }
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => {
        body += chunk;
        if (body.length > MAX_BYTES) res.destroy(new Error(`${hostname} sent too much`));
      });
      res.on('error', fail);
      res.on('end', () => {
        try {
          done(JSON.parse(body));
        } catch (error) {
          fail(error as Error);
        }
      });
    });
    req.on('error', fail);
    req.end();
  });
}
