/**
 * Reading the web: the reachable-host rule, redirects, and extraction.
 *
 * The rule (docs/adr/0013) is that only the public internet is reachable, and it
 * is enforced in the `lookup` handed to `node:https` — so this exercises the real
 * request path rather than a predicate in isolation, because the predicate being
 * right is not the claim. The claim is that *every connection* goes through it,
 * including the ones a redirect makes.
 *
 * That creates one problem worth naming: a test has to bind a server to an
 * address, and every address a test can bind to is one the rule refuses. So the
 * permissive cases pass `allow`, the `guardedLookup` seam's test hook, and the
 * refusing cases use the real default — including a redirect from an allowed
 * `127.0.0.1` to a refused `127.0.0.2`, which is how "a redirect is guarded too"
 * gets asserted without a re-check code path to test. Nothing is bound at the far
 * end of that redirect, because nothing may ever connect to it
 * (`test/support/addresses.js`).
 *
 * No test makes a network request or needs a credential.
 *
 * Copied from v1 with only the last describe changed: v1's `webTools()` read the
 * key from config, v2's is handed it (docs/issues/0003).
 *
 * Run: npm test
 */

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { after, before, describe, it } from "node:test";

import {
  extract,
  fetchReadableText,
  fetchThrough,
  guardedLookup,
  isPublicAddress,
  refuseAddress,
  searchWeb,
  webTools,
} from "../src/web.ts";
import { ALLOWED, REFUSED, REFUSED_REDIRECT, refusedUrl } from "./support/addresses.js";

/** Serve fixed responses from loopback. */
function serve(routes) {
  const server = createServer((request, response) => {
    const route = routes[request.url] ?? routes["/"];
    if (!route) {
      response.writeHead(404).end("no");
      return;
    }
    response.writeHead(route.status ?? 200, route.headers ?? { "content-type": "text/html" });
    response.end(route.body ?? "");
  });
  // A `listen` that fails has to reject: an unhandled `error` here leaves the promise
  // pending for ever, which is a `before` hook that hangs instead of a test that fails.
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port }));
  });
}

const allowLoopback = (address) => address === "127.0.0.1";

describe("the reachable-host rule", () => {
  it("refuses the ranges that are not the public internet", () => {
    // The cases are `test/support/addresses.js`'s, shared with the tests for a
    // Module's `api.fetch`: one list, so a second reader of this guard cannot be
    // asserted against a shorter one.
    for (const [address, why] of REFUSED) {
      assert.equal(isPublicAddress(address), false, `${address} should be refused`);
      assert.match(refuseAddress(address), why, `${address} refused for the wrong reason`);
    }
  });

  it("allows public addresses, including ones near a refused range", () => {
    for (const address of ALLOWED) {
      assert.equal(isPublicAddress(address), true, `${address} should be allowed`);
      assert.equal(refuseAddress(address), null);
    }
  });

  it("refuses a name when any one of its addresses is not public", () => {
    // The shape that defeats checking only the address that would be used: one
    // public record, one inward. Which one `net` picks is not Minerva's call.
    const resolver = (_hostname, _options, callback) =>
      callback(null, [
        { address: "93.184.216.34", family: 4 },
        { address: "100.64.1.1", family: 4 },
      ]);
    return new Promise((resolve) => {
      guardedLookup(undefined, resolver)("split.example", { all: true }, (error) => {
        assert.match(error.message, /100\.64\.1\.1/);
        assert.match(error.message, /Tailscale/);
        resolve();
      });
    });
  });

  it("passes a public name through with the family node asked for", () => {
    const resolver = (_hostname, _options, callback) =>
      callback(null, [{ address: "93.184.216.34", family: 4 }]);
    return new Promise((resolve) => {
      guardedLookup(undefined, resolver)("example.com", {}, (error, address, family) => {
        assert.equal(error, null);
        assert.equal(address, "93.184.216.34");
        assert.equal(family, 4);
        resolve();
      });
    });
  });
});

describe("fetching a page", () => {
  let main;

  before(async () => {
    main = await serve({
      "/page": {
        headers: { "content-type": "text/html; charset=utf-8" },
        body:
          "<html><head><title>Tuesday</title><script>var x = 1;</script></head>" +
          "<body><nav>Home About</nav><main><h1>Training</h1><p>Ran 8km &amp; felt fine.</p>" +
          "<ul><li>Tuesday</li><li>Thursday</li></ul></main><footer>&copy; 2026</footer></body></html>",
      },
      "/text": { headers: { "content-type": "text/plain" }, body: "  just words  " },
      "/pdf": { headers: { "content-type": "application/pdf" }, body: "%PDF-1.4" },
      "/missing": { status: 404, body: "gone" },
      "/hop": { status: 302, headers: { location: "/page" }, body: "" },
      "/loop": { status: 302, headers: { location: "/loop" }, body: "" },
      "/big": { headers: { "content-type": "text/plain" }, body: "x".repeat(5000) },
      // Allowed host, refused destination: the redirect that has to be caught.
      "/away": { status: 302, headers: { location: REFUSED_REDIRECT } },
    });
  });

  after(() => {
    main.server.close();
  });

  const get = (path, options = {}) =>
    fetchReadableText(`http://127.0.0.1:${main.port}${path}`, { allow: allowLoopback, ...options });

  it("returns readable text, not markup", async () => {
    const page = await get("/page");
    assert.equal(page.title, "Tuesday");
    assert.match(page.text, /Training/);
    assert.match(page.text, /Ran 8km & felt fine\./);
    // A list item keeps its bullet; script, nav and footer are gone entirely.
    assert.match(page.text, /- Tuesday/);
    assert.doesNotMatch(page.text, /var x = 1/);
    assert.doesNotMatch(page.text, /Home About/);
    assert.doesNotMatch(page.text, /2026/);
    assert.doesNotMatch(page.text, /</);
  });

  it("passes plain text through, trimmed", async () => {
    assert.equal((await get("/text")).text, "just words");
  });

  it("follows a redirect and reports where it landed", async () => {
    const page = await get("/hop");
    assert.match(page.url, /\/page$/);
    assert.match(page.text, /Training/);
  });

  it("refuses a redirect to an address the rule refuses", async () => {
    // The whole point of guarding at connect time: the first hop is fine, the
    // second is inward, and nothing re-checks anything — the second socket just
    // goes through the same lookup.
    await assert.rejects(
      fetchReadableText(`http://127.0.0.1:${main.port}/away`, {
        allow: (address) => address === "127.0.0.1",
      }),
      /127\.0\.0\.2.*loopback/s,
    );
  });

  it("refuses an IP literal, which never reaches the lookup at all", async () => {
    // Node does not resolve a literal, so the `lookup` guard never sees it. This
    // is the case that passed unguarded until it was tested — and it is the
    // spelling a Model reaches inward with when it already knows the address.
    await assert.rejects(fetchReadableText("http://100.64.1.1/"), /Tailscale/);
    await assert.rejects(fetchReadableText("http://[fd00::1]/"), /unique-local/);
    await assert.rejects(fetchReadableText("https://192.168.1.1/admin"), /private/);
  });

  it("refuses loopback under the real rule, naming the address", async () => {
    await assert.rejects(fetchReadableText(`http://127.0.0.1:${main.port}/page`), (error) => {
      assert.match(error.message, /127\.0\.0\.1/);
      assert.match(error.message, /loopback/);
      assert.match(error.message, /public internet/);
      return true;
    });
  });

  it("refuses a scheme that is not http or https", async () => {
    await assert.rejects(fetchReadableText("file:///etc/passwd"), /not http or https/);
    await assert.rejects(fetchReadableText("not a url"), /not a URL/);
  });

  it("refuses a type it cannot read as text", async () => {
    await assert.rejects(get("/pdf"), /cannot read as text/);
  });

  it("reports an HTTP error as something the agent can act on", async () => {
    await assert.rejects(get("/missing"), /returned HTTP 404/);
  });

  it("gives up on a redirect loop", async () => {
    await assert.rejects(get("/loop"), /Gave up after 5 redirects/);
  });

  it("truncates at the size cap instead of reading a whole large page", async () => {
    const page = await get("/big", { maxBytes: 1000 });
    assert.equal(page.truncated, true);
    assert.ok(page.text.length <= 1000, `${page.text.length} bytes came back`);
  });
});

/**
 * `fetchThrough`: the guarded fetch itself, with no reading on top.
 *
 * The function a Module's `api.fetch` is built on (docs/issues/0033,
 * `src/module-fetch.ts`), and the one `fetchReadableText` is built on too — so what
 * matters here is that it hands back the *response* rather than a judgement about it,
 * and that it is the same guard either way. A Module fetching JSON needs the bytes as
 * sent: extraction would strip exactly what it came for, and "HTTP 404 is an error"
 * is a decision only the caller can take.
 */
describe("fetching the response itself", () => {
  let main;

  before(async () => {
    main = await serve({
      "/json": {
        headers: { "content-type": "application/json; charset=utf-8" },
        body: '{"lifts":[{"kg":102.5}]}',
      },
      "/page": {
        headers: { "content-type": "text/html" },
        body: "<html><body><main><p>Kept</p></main><script>var x=1;</script></body></html>",
      },
      "/pdf": { headers: { "content-type": "application/pdf" }, body: "%PDF-1.4" },
      "/missing": { status: 404, headers: { "content-type": "application/json" }, body: '{"error":"gone"}' },
      "/hop": { status: 302, headers: { location: "/json" }, body: "" },
      "/loop": { status: 302, headers: { location: "/loop" }, body: "" },
      "/big": { headers: { "content-type": "application/json" }, body: "x".repeat(5000) },
      "/away": { status: 302, headers: { location: REFUSED_REDIRECT } },
    });
  });

  after(() => {
    main.server.close();
  });

  const get = (path, options = {}) =>
    fetchThrough(`http://127.0.0.1:${main.port}${path}`, { allow: allowLoopback, ...options });

  it("returns the body as sent, with the status and the content type", async () => {
    const response = await get("/json");
    assert.equal(response.status, 200);
    assert.equal(response.contentType, "application/json; charset=utf-8");
    assert.equal(response.truncated, false);
    // Verbatim: the bytes are what a Module parses, so nothing may touch them.
    assert.deepEqual(JSON.parse(response.body.toString("utf8")), { lifts: [{ kg: 102.5 }] });
  });

  it("does not extract, so HTML arrives as markup rather than as reading", async () => {
    // The difference from `web_fetch` in one assertion: a Module asked for the
    // response, and what it does with markup is its own business.
    const response = await get("/page");
    assert.match(response.body.toString("utf8"), /<main>/);
    assert.match(response.body.toString("utf8"), /var x=1/);
  });

  it("hands back an HTTP error rather than throwing, body and all", async () => {
    // `fetchReadableText` throws here, on purpose: a Model wants "that page is gone".
    // A Module wants the status and whatever the API said about it.
    const response = await get("/missing");
    assert.equal(response.status, 404);
    assert.deepEqual(JSON.parse(response.body.toString("utf8")), { error: "gone" });
    await assert.rejects(
      fetchReadableText(`http://127.0.0.1:${main.port}/missing`, { allow: allowLoopback }),
      /returned HTTP 404/,
    );
  });

  it("passes a type it cannot read as text straight through", async () => {
    const response = await get("/pdf");
    assert.equal(response.contentType, "application/pdf");
    assert.equal(response.body.toString("utf8"), "%PDF-1.4");
  });

  it("follows a redirect and says where the bytes came from", async () => {
    const response = await get("/hop");
    assert.match(response.url, /\/json$/);
    assert.equal(response.status, 200);
  });

  it("reports the cap rather than pretending a cut-short body is whole", async () => {
    const response = await get("/big", { maxBytes: 1000 });
    assert.equal(response.truncated, true);
    assert.ok(response.body.length <= 1000, `${response.body.length} bytes came back`);
  });

  it("refuses every address the rule refuses, as an IP literal", async () => {
    // The same cases the predicate is asserted against, through the fetch a Module
    // reaches: a literal never reaches `lookup`, so this is the spelling that passed
    // unguarded once already (docs/adr/0013).
    for (const [address, why] of REFUSED) {
      const url = refusedUrl(address);
      if (!url) continue;
      await assert.rejects(fetchThrough(url), why, `${url} was not refused`);
    }
  });

  it("refuses a redirect into the tailnet, on the hop that goes there", async () => {
    await assert.rejects(get("/away"), /127\.0\.0\.2.*loopback/s);
  });

  it("refuses a scheme that is not http or https, and a URL that is not one", async () => {
    await assert.rejects(fetchThrough("file:///etc/passwd"), /not http or https/);
    await assert.rejects(fetchThrough("not a url"), /not a URL/);
  });

  it("gives up on a redirect loop rather than following it forever", async () => {
    await assert.rejects(get("/loop"), /Gave up after 5 redirects/);
  });
});

describe("extraction", () => {
  it("prefers article when there is no main", () => {
    const { text } = extract("<body><nav>skip</nav><article><p>Kept</p></article></body>");
    assert.equal(text, "Kept");
  });

  it("falls back to the body, and drops an unclosed script", () => {
    const { text } = extract("<body><p>Kept</p><script>never(</body>");
    assert.equal(text, "Kept");
    assert.doesNotMatch(text, /never/);
  });

  it("decodes numeric and named entities, and leaves unknown ones alone", () => {
    const { text } = extract("<body><p>caf&#233; &amp; b&#xe1;r &mdash; &nosuchentity;</p></body>");
    assert.equal(text, "café & bár — &nosuchentity;");
  });

  it("keeps paragraphs apart and does not run words together", () => {
    const { text } = extract("<body><p>One</p><p>Two</p><h2>Three</h2></body>");
    assert.equal(text, "One\n\nTwo\n\nThree");
  });
});

describe("search", () => {
  it("shapes provider results into titles, URLs and snippets", async () => {
    const send = async (url, init) => {
      assert.equal(url, "https://google.serper.dev/search");
      assert.equal(init.headers["x-api-key"], "test-key");
      assert.deepEqual(JSON.parse(init.body), { q: "8km pace", num: 3 });
      return {
        ok: true,
        status: 200,
        json: async () => ({
          organic: [
            { title: "Pace calculator", link: "https://example.com/pace", snippet: "Work it out." },
            { title: "No link", snippet: "dropped" },
          ],
        }),
      };
    };
    const results = await searchWeb("8km pace", "test-key", { count: 3, send });
    assert.deepEqual(results, [
      { title: "Pace calculator", url: "https://example.com/pace", snippet: "Work it out." },
    ]);
  });

  it("says the key looks wrong when the provider rejects it", async () => {
    const send = async () => ({ ok: false, status: 403, json: async () => ({}) });
    await assert.rejects(searchWeb("anything", "bad", { send }), /SERPER_API_KEY looks wrong/);
  });
});

describe("the tools a Conversation gets", () => {
  it("registers under the names the Model knows", () => {
    assert.deepEqual(
      webTools("a-key").tools.map((tool) => tool.name),
      ["web_fetch", "web_search"],
    );
  });

  it("leaves search out when there is no credential", () => {
    // A Model told it can search cannot tell a missing key from a bad query, so
    // the tool is absent rather than broken.
    assert.deepEqual(webTools(undefined).tools.map((tool) => tool.name), ["web_fetch"]);
  });

  it("marks both safe to replay, because they only read", () => {
    assert.deepEqual(webTools("a-key").tools.map((tool) => tool.replay), ["safe", "safe"]);
  });
});
