/**
 * Reading the web: `web_fetch`, `web_search`, and the guarded fetch under both.
 *
 * Copied from v1 (docs/issues/0003) with only the tool definitions moved onto Pi
 * Durable. In v1 two readers sit on `fetchThrough` — `web_fetch`, and a Module's
 * `api.fetch` — and the rule binds both because it is enforced in the one place
 * either can open a socket. v2 has the first so far; Modules bring the second.
 *
 * Minerva makes outbound requests of its own volition, and the machine it runs
 * on is on a tailnet (`MINERVA_HOST` is meant to be set to the tailnet IP), so **these tools reach only the public
 * internet** (docs/adr/0013). Loopback, link-local, `100.64/10` — which is the
 * tailnet — RFC1918, unique-local, multicast and the reserved ranges are refused
 * in both address families, always, with nothing to configure.
 *
 * **The rule is enforced where the socket is opened, not where the URL is
 * parsed.** `node:https` accepts a `lookup`, and it is called with every A and
 * AAAA record at the moment the connection is about to be made. Three holes
 * close at once, and each of them defeats the obvious implementation:
 *
 *  - a name that resolves inward — checking the hostname string is useless
 *    against MagicDNS, where `laptop.tail1234.ts.net` is an ordinary name;
 *  - a name that resolves differently between the check and the connection;
 *  - a redirect to an internal address — each hop opens its own socket, so each
 *    hop re-enters `lookup`. There is no re-check to remember.
 *
 * This is src/fence.ts's reasoning applied to a socket instead of a file: the
 * check belongs on the value the syscall gets, not on the value the Model
 * spelled. `undici` is not reachable — not a dependency, not exported by Node —
 * so the seam is `node:https` and redirects are followed by hand.
 *
 * **A `lookup` alone is not enough, and a test failing is how that was found.**
 * Node skips resolution entirely when the host is already an IP literal, so
 * `http://100.64.1.1/` never reaches `lookup` and sailed through the first
 * version of this. Literals are checked in `hop`, beside the guard rather than
 * before it — per hop, so a redirect to a literal is refused too.
 *
 * **It is not network isolation.** `bash` can still `curl` the tailnet, and a
 * `subagent` or MCP gateway in the agent directory is outside this as it is
 * outside the fence (docs/adr/0012). What the rule buys is that the honest path
 * cannot be pointed inward, and says so when it is tried.
 *
 * **Extraction is deliberately plain**: no `readability`, no `linkedom`, no
 * `turndown`. The server has three runtime dependencies and the frontend already
 * refuses that trade for markdown. A Space that needs better extraction is the
 * trigger to revisit, not a reason to add four packages now.
 */

import { lookup as dnsLookup } from "node:dns";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP, isIPv4, isIPv6 } from "node:net";

import { defineExtension, defineTool } from "@earendil-works/pi-durable";
import { num, obj, opt, str } from "@earendil-works/pi-schema";

/**
 * How much of a page is worth reading. Beyond this the response is cut short.
 *
 * Exported because its two callers *say different things about it*: `web_fetch`
 * truncates and tells the Model so, since a prefix of prose is still worth reading,
 * and a Module's `api.fetch` refuses outright (`src/module-fetch.ts`), since half a
 * JSON document is a parse error the Module cannot diagnose. Both name the number,
 * so the number lives here rather than twice.
 */
export const MAX_BYTES = 2 * 1024 * 1024;
/**
 * One request, including the time spent reading the body.
 *
 * Exported for the same reason `MAX_BYTES` is, and to the same one caller: a Module's
 * fetch waits its turn behind that Module's other fetches, and it may wait **this**
 * long before being refused (docs/issues/0046). One clock for everything Minerva
 * fetches, and "how long a Module may wait for a fetch" is not a second kind of
 * patience worth a second number.
 */
export const TIMEOUT_MS = 20_000;
/** Redirect hops followed. Each one is guarded again. */
const MAX_REDIRECTS = 5;
const SEARCH_ENDPOINT = "https://google.serper.dev/search";
const USER_AGENT = "Minerva/0.1 (self-hosted personal assistant)";

// ---------------------------------------------------------------------------
// The reachable-host rule
// ---------------------------------------------------------------------------

/** An address family's worth of refused ranges, as `[bytes, prefixLength, why]`. */
type Range = [readonly number[], number, string];

const V4_RANGES: readonly Range[] = [
  [[0, 0, 0, 0], 8, "the unspecified range"],
  [[10, 0, 0, 0], 8, "a private network"],
  [[100, 64, 0, 0], 10, "carrier-grade NAT, which is the range Tailscale uses"],
  [[127, 0, 0, 0], 8, "loopback"],
  [[169, 254, 0, 0], 16, "link-local"],
  [[172, 16, 0, 0], 12, "a private network"],
  [[192, 0, 0, 0], 24, "reserved for IETF protocol assignments"],
  [[192, 168, 0, 0], 16, "a private network"],
  [[198, 18, 0, 0], 15, "reserved for benchmarking"],
  [[224, 0, 0, 0], 4, "multicast"],
  [[240, 0, 0, 0], 4, "reserved"],
];

const V6_RANGES: readonly Range[] = [
  [[0, 0, 0, 0, 0, 0, 0, 0], 128, "the unspecified address"],
  [[0, 0, 0, 0, 0, 0, 0, 1], 128, "loopback"],
  [[0x0100, 0, 0, 0], 64, "the discard-only range"],
  [[0x2001, 0x0db8], 32, "reserved for documentation"],
  [[0xfc00], 7, "a unique-local address"],
  [[0xfe80], 10, "link-local"],
  [[0xff00], 8, "multicast"],
];

/** IPv4 dotted quad to its four bytes. */
function v4Bytes(address: string): number[] | null {
  if (!isIPv4(address)) return null;
  return address.split(".").map(Number);
}

/**
 * IPv6 text to its eight 16-bit words, `::` expanded.
 *
 * A trailing dotted quad (`::ffff:127.0.0.1`, and the NAT64 form) becomes the
 * last two words, which is what lets the IPv4 rules apply to an address that
 * only looks like IPv6.
 */
function v6Words(address: string): number[] | null {
  if (!isIPv6(address)) return null;
  let text = address.split("%")[0] ?? address;
  let tail: number[] = [];
  const dotted = text.match(/(\d+\.\d+\.\d+\.\d+)$/)?.[1];
  if (dotted) {
    const bytes = v4Bytes(dotted);
    if (!bytes) return null;
    tail = [((bytes[0] ?? 0) << 8) | (bytes[1] ?? 0), ((bytes[2] ?? 0) << 8) | (bytes[3] ?? 0)];
    text = text.slice(0, -dotted.length);
    if (text.endsWith(":") && !text.endsWith("::")) text = text.slice(0, -1);
  }

  const [head, rest, extra] = text.split("::");
  if (extra !== undefined) return null;
  const parse = (part: string) => (part === "" ? [] : part.split(":").map((w) => parseInt(w, 16)));
  const left = parse(head ?? "");
  const right = rest === undefined ? [] : parse(rest);
  const words = [...left, ...right, ...tail];
  if (rest === undefined) return words.length === 8 ? words : null;
  const gap = 8 - words.length;
  if (gap < 0) return null;
  return [...left, ...Array(gap).fill(0), ...right, ...tail];
}

function inRange(parts: readonly number[], [prefix, bits, _why]: Range, unit: number): boolean {
  for (let i = 0; i < prefix.length; i += 1) {
    const remaining = bits - i * unit;
    if (remaining <= 0) return true;
    const mask = remaining >= unit ? (1 << unit) - 1 : ((1 << unit) - 1) ^ ((1 << (unit - remaining)) - 1);
    if (((parts[i] ?? 0) & mask) !== ((prefix[i] ?? 0) & mask)) return false;
  }
  return true;
}

/**
 * Why an address may not be reached, or `null` when it may.
 *
 * Anything unparseable is refused: an address neither `net` module recognises is
 * not an address this has reasoned about.
 */
export function refuseAddress(address: string): string | null {
  const bytes = v4Bytes(address);
  if (bytes) {
    for (const range of V4_RANGES) if (inRange(bytes, range, 8)) return range[2];
    return null;
  }
  const words = v6Words(address);
  if (words) {
    // ::ffff:a.b.c.d and 64:ff9b::/96 carry an IPv4 address; judge it as one.
    const mappedV4 =
      (words.slice(0, 5).every((w) => w === 0) && words[5] === 0xffff) ||
      (words[0] === 0x0064 && words[1] === 0xff9b && words.slice(2, 6).every((w) => w === 0));
    if (mappedV4) {
      const low = words[6] ?? 0;
      const high = words[7] ?? 0;
      const embedded = [low >> 8, low & 0xff, high >> 8, high & 0xff];
      for (const range of V4_RANGES) if (inRange(embedded, range, 8)) return range[2];
      return null;
    }
    for (const range of V6_RANGES) if (inRange(words, range, 16)) return range[2];
    return null;
  }
  return "not an address Minerva recognises";
}

/** Whether an address is on the public internet. The rule, as one predicate. */
export function isPublicAddress(address: string): boolean {
  return refuseAddress(address) === null;
}

/** A resolver, so the rule can be tested without asking the real DNS anything. */
export type Resolver = typeof dnsLookup;

/**
 * pi-free `lookup` that refuses a name resolving anywhere but the public
 * internet.
 *
 * **Every** resolved address has to pass, not just the one that would be used:
 * a name with one public and one private record is a name that reaches inward on
 * a retry, and which record `net` picks is not Minerva's decision.
 *
 * `allow` exists for `test/web.test.js`, which has to bind a server to
 * *something* and every address it can bind to is refused by the real rule. It
 * is not reachable from `webTools()` and it is not a setting — see docs/adr/0013,
 * where the absence of a setting is the decision.
 */
export function guardedLookup(
  allow: (address: string) => boolean = isPublicAddress,
  resolver: Resolver = dnsLookup,
) {
  return (hostname: string, options: any, callback: any): void => {
    resolver(hostname, { ...(options ?? {}), all: true }, (error, addresses) => {
      if (error) return callback(error);
      const found = addresses as unknown as Array<{ address: string; family: number }>;
      const first = found[0];
      if (!first) return callback(new Error(`No address found for ${hostname}`));
      const refused = found.find((entry) => !allow(entry.address));
      if (refused) return callback(new Error(refuseHost(hostname, refused.address)));
      if (options?.all) return callback(null, found);
      callback(null, first.address, first.family);
    });
  };
}

// ---------------------------------------------------------------------------
// Fetching
// ---------------------------------------------------------------------------

export interface FetchOptions {
  maxBytes?: number;
  timeoutMs?: number;
  maxRedirects?: number;
  /** Stop, from pi's agent loop. */
  signal?: AbortSignal;
  /** Test seam. See `guardedLookup`. */
  allow?: (address: string) => boolean;
}

export interface Fetched {
  /** Where the content came from, after redirects. */
  url: string;
  status: number;
  contentType: string;
  title?: string;
  text: string;
  truncated: boolean;
}

/** One response, as it arrived: no extraction, no decoding, no judgement. */
export interface FetchedResponse {
  /** Where the content came from, after redirects. */
  url: string;
  status: number;
  /** Lower-cased, as sent, or `""` when nothing was sent. */
  contentType: string;
  body: Buffer;
  /** Whether the body was cut short at `maxBytes`. */
  truncated: boolean;
}

/**
 * Why a host may not be connected to, in words the Model can act on.
 *
 * Names the address as well as the host, because "that name is internal" is the
 * thing a Model cannot know and can only be told.
 */
function refuseHost(hostname: string, address: string): string {
  const what =
    hostname === address ? `${hostname} is` : `${hostname} resolves to ${address}, which is`;
  return (
    `Refused: ${what} ${refuseAddress(address) ?? "not reachable"}. Minerva may only reach the ` +
    `public internet, so nothing on the machine or its tailnet can be fetched.`
  );
}

/** One hop: no redirect following, no decoding, just bytes and headers. */
function hop(
  url: URL,
  options: Required<Pick<FetchOptions, "maxBytes" | "timeoutMs">> & FetchOptions,
): Promise<{ status: number; headers: Record<string, any>; body: Buffer; truncated: boolean }> {
  const send = url.protocol === "https:" ? httpsRequest : httpRequest;
  const allow = options.allow ?? isPublicAddress;
  // An IP literal never reaches `lookup` — Node has nothing to resolve — so the
  // guard would miss the one spelling that needs no DNS at all.
  const literal = url.hostname.replace(/^\[/, "").replace(/\]$/, "");
  if (isIP(literal) && !allow(literal)) {
    return Promise.reject(new Error(refuseHost(literal, literal)));
  }
  return new Promise((resolve, reject) => {
    const request = send(
      url,
      {
        // The whole point: every address this connection considers is checked
        // here, on this hop, including the ones a redirect brought us to.
        lookup: guardedLookup(allow) as any,
        headers: {
          "user-agent": USER_AGENT,
          accept: "text/html,application/xhtml+xml,text/plain,application/json;q=0.9,*/*;q=0.5",
          "accept-language": "en",
        },
        signal: options.signal
          ? AbortSignal.any([options.signal, AbortSignal.timeout(options.timeoutMs)])
          : AbortSignal.timeout(options.timeoutMs),
      },
      (response) => {
        const chunks: Buffer[] = [];
        let size = 0;
        let truncated = false;
        response.on("data", (chunk: Buffer) => {
          if (truncated) return;
          size += chunk.length;
          if (size >= options.maxBytes) {
            truncated = true;
            chunks.push(chunk.subarray(0, chunk.length - (size - options.maxBytes)));
            response.destroy();
            return;
          }
          chunks.push(chunk);
        });
        const done = () =>
          resolve({
            status: response.statusCode ?? 0,
            headers: response.headers,
            body: Buffer.concat(chunks),
            truncated,
          });
        response.on("end", done);
        // A body cut short by the size cap ends in `close`, not `end`.
        response.on("close", done);
        response.on("error", reject);
      },
    );
    request.on("error", reject);
    request.end();
  });
}

/**
 * Fetch a URL and answer with the response, whatever it turned out to be.
 *
 * The guarded fetch itself, and the **only** one: `fetchReadableText` below is a
 * reader built on top of this, and so is a Module's `api.fetch`
 * (`src/module-fetch.ts`, docs/issues/0033). One redirect loop and one per-hop
 * guard, for the reason there is one `confineToSpace` — a second copy is a second
 * thing to keep in step, and the copy that falls behind is the one that reaches the
 * tailnet (docs/issues/0037).
 *
 * Redirects are followed by hand because there is no `fetch` here to do it, and
 * that is load-bearing rather than a chore: `hop` builds a fresh guarded
 * connection for each one, so a redirect into the tailnet is refused by the same
 * code that refuses asking for it directly.
 *
 * **No judgement is passed on the answer**, because the two callers disagree about
 * what an answer means: a Model reading a page wants HTTP 404 as a tool error and a
 * PDF called unreadable, while a Module calling a JSON API wants the status and the
 * bytes, the way `window.fetch` would have given them. So only what is a refusal
 * whoever asked throws — a URL that is not one, a scheme that is not http(s), an
 * address off the public internet, a redirect loop.
 */
export async function fetchThrough(
  rawUrl: string,
  options: FetchOptions = {},
): Promise<FetchedResponse> {
  const settings = {
    maxBytes: options.maxBytes ?? MAX_BYTES,
    timeoutMs: options.timeoutMs ?? TIMEOUT_MS,
    maxRedirects: options.maxRedirects ?? MAX_REDIRECTS,
    signal: options.signal,
    allow: options.allow,
  };

  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error(`Refused: ${rawUrl} is not a URL.`);
  }

  for (let redirects = 0; ; redirects += 1) {
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      throw new Error(
        `Refused: ${url.href} is not http or https. Minerva fetches web pages, ` +
          `not ${url.protocol.replace(":", "")} resources.`,
      );
    }

    const { status, headers, body, truncated } = await hop(url, settings);
    const location = headers.location as string | undefined;
    if (status >= 300 && status < 400 && location) {
      if (redirects >= settings.maxRedirects) {
        throw new Error(`Gave up after ${settings.maxRedirects} redirects, last at ${url.href}.`);
      }
      url = new URL(location, url);
      continue;
    }

    return {
      url: url.href,
      status,
      contentType: String(headers["content-type"] ?? "").toLowerCase(),
      body,
      truncated,
    };
  }
}

/**
 * Fetch a URL and return readable text: what `web_fetch` hands a Model.
 *
 * The reading half only — the connection, the guard and the redirects are
 * `fetchThrough`'s. What is left is the two judgements a *Model* wants made for it:
 * an HTTP error is a tool error rather than a body to puzzle over, and a type that
 * is not text is said to be unreadable rather than handed over as mojibake.
 */
export async function fetchReadableText(rawUrl: string, options: FetchOptions = {}): Promise<Fetched> {
  const { url, status, contentType, body, truncated } = await fetchThrough(rawUrl, options);

  if (status >= 400) throw new Error(`${url} returned HTTP ${status}.`);

  const isHtml = contentType.includes("html") || (!contentType && looksLikeHtml(body));
  const isText =
    isHtml ||
    contentType.startsWith("text/") ||
    contentType.includes("json") ||
    contentType.includes("xml") ||
    contentType === "";
  if (!isText) {
    throw new Error(
      `${url} is ${contentType || "an unknown type"}, which Minerva cannot read as text. ` +
        `Only HTML, plain text, JSON and XML are readable.`,
    );
  }

  const raw = body.toString("utf8");
  return {
    url,
    status,
    contentType: contentType || "unknown",
    ...(isHtml ? extract(raw) : { text: raw.trim() }),
    truncated,
  };
}

function looksLikeHtml(body: Buffer): boolean {
  return /^\s*<(!doctype html|html|head|meta|body)/i.test(body.subarray(0, 512).toString("latin1"));
}

// ---------------------------------------------------------------------------
// Extraction
// ---------------------------------------------------------------------------

/** Tags whose *content* is not part of the page's text. */
const DROPPED = ["script", "style", "noscript", "template", "svg", "nav", "header", "footer", "aside", "form", "iframe"];

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  mdash: "—",
  ndash: "–",
  hellip: "…",
  rsquo: "’",
  lsquo: "‘",
  rdquo: "”",
  ldquo: "“",
};

function decodeEntities(text: string): string {
  return text.replace(/&(#x?[0-9a-f]+|[a-z][a-z0-9]*);/gi, (whole, body: string) => {
    if (body.startsWith("#")) {
      const code = body[1]?.toLowerCase() === "x" ? parseInt(body.slice(2), 16) : Number(body.slice(1));
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : whole;
    }
    return ENTITIES[body.toLowerCase()] ?? whole;
  });
}

/**
 * HTML to text, and the page's title.
 *
 * `<main>` or `<article>` when the page offers one, because that is the cheapest
 * large win over the whole `<body>`, and the chrome-bearing tags dropped either
 * way. Block tags become newlines so paragraphs survive; a list item keeps its
 * bullet, because a Model reading a flattened list cannot tell where an item
 * ends.
 */
export function extract(html: string): { title?: string; text: string } {
  const title = decodeEntities(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "")
    .replace(/\s+/g, " ")
    .trim();

  let body = html.replace(/<!--[\s\S]*?-->/g, "");
  for (const tag of DROPPED) {
    body = body.replace(new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?</${tag}\\s*>`, "gi"), " ");
    // An unclosed <script> would otherwise leak its source into the text.
    body = body.replace(new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*$`, "i"), " ");
  }

  const region =
    body.match(/<main\b[^>]*>([\s\S]*?)<\/main\s*>/i)?.[1] ??
    body.match(/<article\b[^>]*>([\s\S]*?)<\/article\s*>/i)?.[1] ??
    body.match(/<body\b[^>]*>([\s\S]*?)<\/body\s*>/i)?.[1] ??
    body;

  const text = decodeEntities(
    region
      .replace(/<li\b[^>]*>/gi, "\n- ")
      .replace(/<(br|hr)\b[^>]*\/?>/gi, "\n")
      .replace(/<\/?(p|div|section|tr|ul|ol|dl|dt|dd|h[1-6]|blockquote|pre|figure|table)\b[^>]*>/gi, "\n\n")
      .replace(/<[^>]+>/g, " "),
  )
    .split("\n")
    .map((line) => line.replace(/[^\S\n]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return { ...(title ? { title } : {}), text };
}

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------

export interface SearchResult {
  title: string;
  url: string;
  snippet?: string;
}

/**
 * Search, through Serper.
 *
 * One fixed HTTPS endpoint the Model cannot influence, so there is no host to
 * check and the reachable-host rule does not apply — the Model controls the
 * query, never the destination (docs/adr/0013). `send` is injected so the result
 * shaping is testable without a network request or a key.
 */
export async function searchWeb(
  query: string,
  apiKey: string,
  options: { count?: number; timeoutMs?: number; send?: typeof fetch } = {},
): Promise<SearchResult[]> {
  const send = options.send ?? fetch;
  const response = await send(SEARCH_ENDPOINT, {
    method: "POST",
    headers: { "x-api-key": apiKey, "content-type": "application/json" },
    body: JSON.stringify({ q: query, num: options.count ?? 5 }),
    signal: AbortSignal.timeout(options.timeoutMs ?? TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(
      `Search failed: the provider returned HTTP ${response.status}` +
        (response.status === 403 || response.status === 401 ? " — SERPER_API_KEY looks wrong." : "."),
    );
  }
  const payload = (await response.json()) as { organic?: Array<Record<string, unknown>> };
  return (payload.organic ?? [])
    .map((entry) => ({
      title: String(entry.title ?? "").trim(),
      url: String(entry.link ?? "").trim(),
      snippet: typeof entry.snippet === "string" ? entry.snippet.trim() : undefined,
    }))
    .filter((entry) => entry.url !== "");
}

// ---------------------------------------------------------------------------
// The tools
// ---------------------------------------------------------------------------

/**
 * `web_fetch` and `web_search`, as one extension (docs/issues/0003).
 *
 * v1's two tools, moved onto Pi Durable's `defineTool`: same names, same
 * descriptions, same output. Both are `replay: "safe"` — they only read, so a
 * call cut off by a restart is simply made again (docs/issues/0001).
 *
 * Search is absent when `serperApiKey` is unset, rather than present and
 * failing: a Model told it can search cannot tell a missing key from a bad
 * query. The startup log says which it is.
 */
export function webTools(serperApiKey: string | undefined) {
  const fetchTool = defineTool({
    name: "web_fetch",
    description:
      "Fetch a URL and return its readable text. Use this when the owner names a page, when a " +
      "search result is worth reading in full, or when something outside the machine has to be " +
      "checked. Only the public internet is reachable: loopback, private and tailnet addresses " +
      "are refused.",
    parameters: obj({ url: str({ description: "The http(s) URL to fetch." }) }),
    replay: "safe",
    async execute(params, _api, context) {
      const page = await fetchReadableText(params.url, { signal: context.abortSignal });
      const header = [
        page.title ? `# ${page.title}` : undefined,
        page.url === params.url ? undefined : `Redirected to ${page.url}`,
        page.truncated ? `(truncated at ${MAX_BYTES} bytes)` : undefined,
      ].filter((line) => line !== undefined);
      return {
        output: [{ type: "text" as const, text: [...header, page.text].join("\n\n") }],
        details: { url: page.url, status: page.status, contentType: page.contentType, truncated: page.truncated },
      };
    },
  });

  const searchTool = defineTool({
    name: "web_search",
    description:
      "Search the web and return titles, URLs and snippets. Use this to find pages worth " +
      "fetching; a snippet is a hint, not an answer, so read the page before relying on it.",
    parameters: obj({
      query: str({ description: "What to search for." }),
      count: opt(num({ description: "How many results to return. Default 5, maximum 10." })),
    }),
    replay: "safe",
    async execute(params) {
      const count = Math.min(Math.max(params.count ?? 5, 1), 10);
      const results = await searchWeb(params.query, serperApiKey!, { count });
      const text =
        results.length === 0
          ? `No results for ${params.query}.`
          : results
              .map((result, index) =>
                [`${index + 1}. ${result.title || result.url}`, `   ${result.url}`, result.snippet ? `   ${result.snippet}` : undefined]
                  .filter((line) => line !== undefined)
                  .join("\n"),
              )
              .join("\n\n");
      return { output: [{ type: "text" as const, text }], details: { query: params.query, results: results.map((r) => ({ ...r })) } };
    },
  });

  return defineExtension({
    name: "minerva.web",
    tools: serperApiKey ? [fetchTool, searchTool] : [fetchTool],
  });
}
