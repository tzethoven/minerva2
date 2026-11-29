/*
 * v1's `src/module-fetch.ts`, copied unchanged but for its imports (docs/issues/0015): a
 * Module's `api.fetch`, proxied through the server, public internet only. v1's notes follow.
 */
/**
 * `api.fetch`: a Module's route to data that lives outside the machine.
 *
 * A dashboard is **deterministic** — `api.state`, `api.memory` and ordinary JS are
 * the whole of it, and it needs no Model at all (docs/adr/0019) — so this is the
 * only way one reaches fresh outside data. That is what makes it more than a
 * convenience: without it, "a dashboard needs no Model" is a promise three
 * documents make and nothing keeps.
 *
 * **It is a proxy, and both reasons matter** (docs/issues/0033):
 *
 *  - **CORS.** A browser will not let a page read most APIs it does not own, so the
 *    obvious `window.fetch` fails on the majority of useful URLs — and a Module
 *    hitting a wall it cannot diagnose reads as a bad Model rather than as a rule.
 *  - **The tailnet rule.** A Module's `window.fetch` runs in the owner's browser,
 *    which is *on* the tailnet and the LAN, so `window.fetch` bypasses
 *    docs/adr/0013 entirely. Going through the server means every address is
 *    checked where the socket is opened, per redirect hop, by the same
 *    `guardedLookup` and the same IP-literal check the Conversation's `web_fetch`
 *    goes through (`src/web.ts`). There is one of each, and this file forks
 *    neither.
 *
 * **`window.fetch` is not blocked, and cannot be.** The CSP that made egress
 * impossible belonged to the frame ADR 0016 dropped. `api.fetch` is the
 * *supported and documented* route — a convention, like the frozen `api` itself,
 * stated in the authoring skill (docs/issues/0034) rather than enforced here. This
 * is said out loud so nobody later "hardens" it into a boundary it is not.
 *
 * **Authenticated APIs are out of scope, deliberately.** A key in a Space is
 * readable by every Model in it and lands in the owner's git history, so there is
 * no way to pass a header or a credential: `api.fetch` takes a URL and nothing
 * else. When a key is genuinely needed it becomes Minerva's own configuration
 * through `src/config.ts`, the way `SERPER_API_KEY` is.
 *
 * What this file owns is **the answer**, headers and all — not just the body — and
 * that is deliberate: the refusal and the response are written by one function, so
 * the refusal marker that tells them apart cannot be set on one path and forgotten
 * on the other. `src/server.ts` writes what it is handed.
 *
 * **And it owns how often a Module may fetch** (docs/issues/0046): one fetch at a time
 * per Module, the rest queued behind it, bounded in depth and in patience. The
 * reasoning, and what it knowingly does not stop, is on `lanes` below.
 */

import { join } from "node:path";

import { moduleById } from "./modules.ts";
import type { Space, SpaceFileRefusal } from "./spaces.ts";
import { fetchThrough, type FetchOptions, MAX_BYTES, TIMEOUT_MS } from "../web.ts";

/**
 * The header that says a response is **Minerva's** refusal, not the site's.
 *
 * The status cannot say it: `api.fetch` passes the upstream status through so that
 * `response.ok` and `response.status` are the site's own — the whole point of
 * handing a Module a real `Response` — and a site is perfectly entitled to answer
 * 403 itself. Without a marker, "the API said no" and "Minerva would not go there"
 * would be the same answer, and only one of them is worth showing the owner as a
 * refusal. `static/js/api.js` reads this name; it is hard-coded there, the way
 * `x-filename` is on both sides of the Attachment route.
 */
export const MODULE_FETCH_REFUSED = "x-minerva-refused";

/** Where the body actually came from, after redirects. See `answer` below. */
export const MODULE_FETCH_URL = "x-minerva-fetched-url";

/** An HTTP answer, ready to be written: what this file hands `src/server.ts`. */
export interface ModuleFetchAnswer {
  status: number;
  headers: Record<string, string>;
  body: Buffer;
}

/**
 * `src/web.ts`'s options, plus how long a fetch may wait for this Module's turn.
 *
 * `waitMs` is a test seam of the same kind as `allow` and `maxBytes`, and like them it
 * is not reachable from the route (docs/issues/0046): production always gets the one
 * clock everything Minerva fetches shares, and a test that had to wait twenty seconds
 * to prove the queue is bounded would not be written.
 */
export interface ModuleFetchOptions extends FetchOptions {
  waitMs?: number;
}

/**
 * How many fetches may be **waiting** for one Module, on top of the one running.
 *
 * A multiple of the largest plausible mount rather than a rate: docs/issues/0033's
 * worked example of normal is a dashboard fetching twelve URLs the moment it opens, and
 * sixteen clears that with room for a Module that grew a few tiles. It is small enough
 * that `for (const u of thousands) api.fetch(u)` — no `await`, so every call arrives at
 * once — is refused immediately instead of growing a queue without bound.
 *
 * Nobody can pick this number correctly, which is exactly why it bounds a **queue
 * depth** and not a rate (docs/issues/0046): over it a Module is told a sentence, and
 * under it a Module doing the thing `api.fetch` exists for never learns it is there.
 */
export const MODULE_FETCH_WAITING = 16;

/**
 * A refusal, as the response a Module's own `catch` will read.
 *
 * 403 with a sentence, like every other Module-facing refusal (docs/issues/0039):
 * the status is nothing a Module acts on, and the sentence is what it shows the
 * owner standing in front of the button that did nothing. The marker header is what
 * lets the shell tell this from a 403 the site itself sent.
 */
function refuse(error: string): ModuleFetchAnswer {
  const body = Buffer.from(JSON.stringify({ error }), "utf8");
  return {
    status: 403,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "content-length": String(body.length),
      [MODULE_FETCH_REFUSED]: "1",
    },
    body,
  };
}

/**
 * The response, with the upstream status and only the headers that may cross.
 *
 * **An allowlist of one, and that is the interesting part.** Piping the site's
 * headers through would let a page the Module fetched set a cookie at *Minerva's*
 * origin, relax Minerva's own caching, or claim to be a Minerva refusal by sending
 * `x-minerva-refused` itself. `content-type` crosses because a Module cannot
 * usefully read a body without knowing what it is; everything else is dropped
 * without ceremony.
 *
 * The three that are added are Minerva's own:
 *
 *  - **`content-security-policy: sandbox` and `x-content-type-options: nosniff`**,
 *    because this route serves someone else's HTML *at Minerva's origin*. A Module
 *    reading it as text is harmless; the owner opening the URL from DevTools is
 *    not, and `sandbox` gives that navigation an opaque origin so a fetched page
 *    cannot script the shell.
 *  - **`x-minerva-fetched-url`**, the URL after redirects. A browser's own
 *    `Response.url` would be this route's URL, which is not where the bytes came
 *    from, and a Module logging it would see a Minerva path and conclude the fetch
 *    never happened.
 */
function answer(status: number, contentType: string, url: string, body: Buffer): ModuleFetchAnswer {
  return {
    status,
    headers: {
      "content-type": contentType || "application/octet-stream",
      "content-length": String(body.length),
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "content-security-policy": "sandbox",
      [MODULE_FETCH_URL]: url,
    },
    body,
  };
}

// ── One fetch at a time per Module ───────────────────────────────────────────

/**
 * The fetch each Module is running, and the ones queued behind it.
 *
 * **Why there is a bound at all** (docs/issues/0046): a Module is written by a Model and
 * mounted without review, and `api.setInterval(() => api.fetch(URL), 1000)` reads as
 * "keep the dashboard fresh" while being an abusive client of somebody else's API, from
 * Minerva's IP, for as long as the tab is open. An Errand is bounded three ways for this
 * reason (docs/adr/0019); a fetch had a cap and a clock and nothing about how often.
 *
 * **Why the bound is one at a time and not a rate.** A rate needs an N, and every N that
 * permits the twelve-URL mount also permits a slow timer forever, so the number would be
 * doing no work while looking like protection. Concurrency can be bounded without a
 * number anybody has to defend, and it is the bound an Errand already uses — so "a
 * Module does one thing at a time" is one rule in two places rather than two rules.
 *
 * **What this therefore does not stop, knowingly**: the one-a-second timer. Each fetch
 * finishes long before the next begins, so nothing overlaps and nothing is refused. That
 * is written into docs/adr/0016's amendment rather than left to be discovered here: like
 * every other Module boundary this is a convention that prevents accidents rather than a
 * control, and the accident it prevents is the loop that stacks up. The timer is the
 * authoring skill's half, and the skill says so.
 *
 * **Queued, not refused.** Twelve URLs at mount is the case docs/issues/0033 exists for,
 * and eleven refusals would break it — so a second fetch waits its turn and still comes
 * back as a real `Response`. The cost is that parallel fetches are not faster, which is
 * the one thing about this a Module's author has to know.
 *
 * Keyed by the Module's directory rather than by `Module.id`, for `errandInFlight`'s
 * reason: identity is the directory, and two Spaces may both have a `workout`. In memory,
 * so a restart releases every lane — the process holding the promises is gone, so there
 * is nothing left to be behind.
 */
const lanes = new Map<string, { waiting: Waiter[] }>();

/** A fetch holding a place in one Module's lane. */
interface Waiter {
  start: (turn: Turn) => void;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * What came of asking for a turn: it is this Module's, or one of two refusals.
 *
 * Two rather than one, because they are different mistakes — `full` is a Module asking
 * for more at once than it can wait for, `waited` is a Module stuck behind something
 * slow — and a single sentence covering both would name a wait to a fetch that never
 * waited (docs/issues/0039).
 */
type Turn = "go" | "full" | "waited";

/**
 * Take this Module's turn, waiting for it if another fetch has it.
 *
 * The turn is handed straight from one waiter to the next in `release`, rather than
 * released and re-contested, so a lane cannot be lost by a fetch that throws and cannot
 * be jumped by a fetch that arrived later.
 *
 * The timer is deliberately **not** `unref`ed: the awaited fetch is the only thing
 * keeping the process interested in this queue, and an unreferenced timer would let a
 * test — or a shutdown — exit with the answer still owed.
 */
function takeTurn(key: string, waitMs: number): Turn | Promise<Turn> {
  const lane = lanes.get(key);
  if (!lane) {
    lanes.set(key, { waiting: [] });
    return "go";
  }
  if (lane.waiting.length >= MODULE_FETCH_WAITING) return "full";
  return new Promise<Turn>((resolve) => {
    const waiter: Waiter = {
      start: resolve,
      timer: setTimeout(() => {
        const at = lane.waiting.indexOf(waiter);
        if (at >= 0) lane.waiting.splice(at, 1);
        resolve("waited");
      }, waitMs),
    };
    lane.waiting.push(waiter);
  });
}

/** Hand the turn to whoever is next, or close the lane. */
function release(key: string): void {
  const lane = lanes.get(key);
  if (!lane) return;
  const next = lane.waiting.shift();
  if (!next) {
    lanes.delete(key);
    return;
  }
  clearTimeout(next.timer);
  next.start("go");
}

/**
 * Fetch one URL for a Module, and answer with the response or the refusal.
 *
 * Every failure is a **sentence**: the reader is a Module's own `catch`, so "the
 * address is on the tailnet" and "the document is too big to hand over" have to be
 * things it can display. Nothing here is a bare status, and nothing hangs — the
 * timeout is `src/web.ts`'s own, one clock for everything Minerva fetches, because
 * "how long a web request may take" does not depend on who asked.
 *
 * The Module is looked up first, and not for the URL's sake: a request naming a
 * Module this Space does not have is the shell asking for something that is not
 * there, and answering it would make this the one Module-facing route that does not
 * care which Module it is acting for.
 *
 * **Past the cap is a refusal, where `web_fetch` truncates.** Half a JSON document
 * is a parse error in the Module's own code, and `JSON.parse` failing at column
 * 2097152 is the least diagnosable failure this route could produce. A Model reading
 * a truncated *page* still learns something; a Module parsing a truncated
 * *document* learns nothing, so it is told instead.
 *
 * `options` is the test seam `guardedLookup`'s `allow` exists for, and is not
 * reachable from the route: a test has to bind a server to an address the real rule
 * refuses (docs/adr/0013, `test/web.test.js`).
 */
export async function fetchForModule(
  space: Space,
  moduleId: string,
  rawUrl: string,
  options: ModuleFetchOptions = {},
): Promise<ModuleFetchAnswer> {
  const module = moduleById(space, moduleId);
  if ("error" in module) return refuse((module as SpaceFileRefusal).error);

  const asked = typeof rawUrl === "string" ? rawUrl.trim() : "";
  if (!asked) {
    return refuse(
      "A fetch needs a URL: api.fetch(url) takes one http or https URL and nothing else.",
    );
  }

  // The turn is taken *after* the refusals that cost nothing, so a Module asking for
  // a URL that was never going to be fetched does not spend a place in the queue —
  // and a loop of bad URLs is refused for what is wrong with it rather than for
  // being a loop.
  const lane = join(space.dir, module.path);
  const wait = options.waitMs ?? TIMEOUT_MS;
  const turn = await takeTurn(lane, wait);
  if (turn === "full") {
    return refuse(
      `Minerva runs one fetch at a time for each Module, and ${MODULE_FETCH_WAITING} were ` +
        `already waiting, so ${asked} was not fetched. This Module is asking for more at ` +
        `once than it can wait for — fetch what it needs when it opens and when the owner ` +
        `asks for something, rather than on a repeating timer.`,
    );
  }
  if (turn === "waited") {
    return refuse(
      `${asked} waited ${wait} ms for this Module's turn and never got it, so it was not ` +
        `fetched. Minerva runs one fetch at a time for each Module, and something this ` +
        `Module asked for earlier has not finished.`,
    );
  }

  let response;
  try {
    response = await fetchThrough(asked, options);
  } catch (error) {
    // Already a sentence, and the ones that matter most are `src/web.ts`'s own:
    // they name the address a host resolved to, which is the thing neither a Model
    // nor a Module can know and can only be told.
    return refuse(error instanceof Error ? error.message : String(error));
  } finally {
    // In a `finally`, because a lane a thrown fetch never released would be a Module
    // that fetches once and then refuses everything until the server restarts.
    release(lane);
  }

  if (response.truncated) {
    // The number said is the one actually applied, not the constant: a sentence that
    // named 2 MB while a caller had capped it lower would send a Module looking for
    // a limit it had not hit.
    const cap = options.maxBytes ?? MAX_BYTES;
    return refuse(
      `${response.url} is larger than ${cap} bytes, so none of it was returned. ` +
        `Minerva will not hand a Module half a document. Ask for a smaller resource — ` +
        `an API's own filters or paging, rather than everything it has.`,
    );
  }

  return answer(response.status, response.contentType, response.url, response.body);
}
