/**
 * The addresses the reachable-host rule refuses, and the ones it allows.
 *
 * One table, because three tests make the same claim about different entry points
 * and the claim is only worth anything if they are asserting it about the same
 * addresses (docs/adr/0013):
 *
 *  - `test/web.test.js` — the predicate, and `web_fetch`'s own fetch;
 *  - `test/module-fetch.test.js` — a Module's `api.fetch`, which is a second reader
 *    on the same guard and must not have grown a second answer;
 *  - `test/module-fetch-routes.test.js` — the route, through the real server.
 *
 * Two copies of this list would be a list one of them is missing an entry from, and
 * the missing entry is the range that reaches the tailnet. Every literal here is one
 * a test may put in a URL: refusal happens before any socket is opened, so nothing
 * that uses this table makes a network request.
 */

/** `[address, why]` — the reason is matched, because the wrong reason is a bug too. */
export const REFUSED = [
  ["127.0.0.1", /loopback/],
  ["10.1.2.3", /private/],
  ["172.16.0.1", /private/],
  ["172.31.255.255", /private/],
  ["192.168.1.10", /private/],
  ["169.254.0.1", /link-local/],
  ["100.101.102.103", /Tailscale/],
  ["100.64.0.0", /Tailscale/],
  ["0.0.0.0", /unspecified/],
  ["224.0.0.1", /multicast/],
  ["255.255.255.255", /reserved/],
  ["::1", /loopback/],
  ["::", /unspecified/],
  ["fe80::1", /link-local/],
  ["fd00::abcd", /unique-local/],
  ["ff02::1", /multicast/],
  // An IPv4 address wearing an IPv6 costume is still that address.
  ["::ffff:127.0.0.1", /loopback/],
  ["::ffff:100.64.9.9", /Tailscale/],
  ["64:ff9b::192.168.0.1", /private/],
  ["not-an-address", /recognises/],
];

/** Public addresses, including ones a prefix away from a refused range. */
export const ALLOWED = [
  "93.184.216.34",
  "8.8.8.8",
  "100.63.255.255", // just below the tailnet range
  "100.128.0.1", // just above it
  "172.32.0.1", // just above RFC1918
  "11.0.0.1",
  "2606:2800:220:1:248:1893:25c8:1946",
  "::ffff:93.184.216.34",
];

/**
 * A refused address as a URL, or `undefined` when it is not one to put in a URL.
 *
 * IPv6 needs brackets, and `not-an-address` is in the table because the predicate
 * refuses what it cannot parse — as a hostname it is a DNS failure rather than this
 * rule, so it is skipped by the callers that build URLs.
 */
export function refusedUrl(address) {
  if (address === "not-an-address") return undefined;
  return address.includes(":") ? `http://[${address}]/` : `http://${address}/`;
}

/**
 * Where a redirect out of the public internet goes, for the tests that follow one.
 *
 * Nothing listens here and nothing ever will: the guard refuses the address before a
 * socket is opened, so "a redirect is guarded too" is asserted by the refusal and by
 * nothing at the far end. A second server was bound on `127.0.0.2` for this once,
 * purely so the `location` header could name a real port. It was never fetched, it
 * implied a connection that must never happen, and `127.0.0.2` is not bindable on a
 * host that has not aliased it — macOS has not, so `listen` failed, the promise
 * wrapping it never settled, and the file hung in its own `before` for ever.
 */
export const REFUSED_REDIRECT = "http://127.0.0.2:9/inside";
