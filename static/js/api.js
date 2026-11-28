/**
 * REST calls. Everything here reads the filesystem on the server side; none of
 * it starts an agent.
 */

async function json(url, options) {
  const response = await fetch(url, options);
  if (!response.ok) throw new Error(`${options?.method ?? "GET"} ${url}: ${response.status}`);
  return response.json();
}

export async function fetchSpaces() {
  const { spaces, hint } = await json("/api/spaces");
  // `hint` is only present when the list is empty, and explains why.
  if (hint) spaces.hint = hint;
  return spaces;
}

export async function fetchConversations(space) {
  const { conversations } = await json(`/api/spaces/${encodeURIComponent(space)}/conversations`);
  return conversations;
}

export async function fetchHistory(space, sessionFile) {
  const query = new URLSearchParams({ conversation: sessionFile });
  const { entries } = await json(`/api/spaces/${encodeURIComponent(space)}/history?${query}`);
  return entries;
}

/**
 * Where a Space's Memory is served: the list, and one file.
 *
 * One place, because three callers want it — the sidebar's list, the owner's
 * Memory view, and a Module's `api.memory`.
 */
const memoryUrl = (space, path) =>
  path === undefined
    ? `/api/spaces/${encodeURIComponent(space)}/memory`
    : `/api/spaces/${encodeURIComponent(space)}/memory/file?${new URLSearchParams({ path })}`;

/**
 * A Space's Memory: the durable files Minerva wrote (docs/adr/0002).
 *
 * Read-only by design, and there is no companion call that writes one. Memory is
 * agent-curated; this is the owner's way to check what it says, which is the
 * safeguard ADR 0005 leaves them (docs/issues/0019).
 */
export async function fetchMemory(space) {
  const { memory } = await json(memoryUrl(space));
  return memory;
}

/**
 * A call whose refusal is an answer.
 *
 * Shared by every call whose reader is a *sentence*'s reader rather than a status
 * code's: the owner looking at a Memory file they are not allowed to open, and a
 * Module's own `catch` reporting that a tick did not save. `json()` throws on a
 * non-2xx and loses the body, which is exactly the body that matters here.
 *
 * The whole envelope comes back, not one field of it, because the state verbs
 * read `found`, `documents` and `bytes` out of theirs.
 */
async function answered(url, options) {
  const response = await fetch(url, options);
  let body;
  try {
    body = await response.json();
  } catch {
    return { error: `${options?.method ?? "GET"} ${url}: ${response.status}` };
  }
  if (!response.ok) return { error: body?.error ?? `${url}: ${response.status}` };
  return body;
}

/**
 * One Memory file, as text.
 *
 * Which files may be read, and why a refusal names where to look instead, is
 * `readMemoryFile` in `src/memory.ts`. Read by two callers: the owner's Memory
 * view, and a Module through `api.memory.read` — the same route and the same
 * refusal, because there is one rule for what a path in a Space means.
 */
export function readMemoryFile(space, path) {
  return answered(memoryUrl(space, path));
}

/**
 * The Memory transport the real shell hands to a Module (docs/issues/0031).
 *
 * Two verbs and no third: **Memory is read by a Module and written by Minerva**
 * (docs/adr/0002). A Module that wants something remembered asks for it in a turn.
 *
 * One object for the same reason `moduleState` is one: `/?demo=1` swaps the whole
 * thing for a canned Space, and the Module calls the same two verbs either way.
 */
export const moduleMemory = {
  list: (space) => answered(memoryUrl(space)),
  read: (space, path) => readMemoryFile(space, path),
};

/**
 * A Space's Modules: the mini-apps Minerva has built in it (docs/adr/0016).
 *
 * Read-only, like Memory, and for the same reason: a Module is written by Minerva
 * in a turn or by the owner with an editor, never through a route from the shell.
 */
export async function fetchModules(space) {
  const { modules } = await json(`/api/spaces/${encodeURIComponent(space)}/modules`);
  return modules;
}

/**
 * Where one of a Module's files is served.
 *
 * A real URL, so `await import()` loads a real file and DevTools shows the source
 * Minerva wrote with real line numbers. The `v` query is the Module's content
 * version: the browser caches a module URL for the life of the page, so without it
 * an edited Module would keep mounting the copy already in the module map
 * (docs/adr/0018).
 */
export function moduleAssetUrl(space, module, file) {
  const query = new URLSearchParams({ v: module.version ?? "" });
  return (
    `/api/spaces/${encodeURIComponent(space)}/modules/${encodeURIComponent(module.id)}/` +
    `${encodeURIComponent(file)}?${query}`
  );
}

/**
 * Module State: the durable JSON documents a Module keeps for itself.
 *
 * These four are the only calls in this file a Module's own code reaches, and it
 * reaches them through the frozen `api.state` the mount hands it (`modules.js`) —
 * never directly, so the Module it is acting as is the Module the shell mounted.
 *
 * A refusal is an answer, so none of these go through `json()` — they go through
 * `answered()`: the sentence the server sent is what the Module displays when a
 * tick will not save.
 */
function stateUrl(space, module, name) {
  const base = `/api/spaces/${encodeURIComponent(space)}/modules/${encodeURIComponent(module.id)}/state`;
  return name === undefined ? base : `${base}/${encodeURIComponent(name)}`;
}

/**
 * The state transport the real shell hands to a Module.
 *
 * One object, because `/?demo=1` swaps the whole thing for a browser-local one:
 * the Module calls the same four verbs either way (`app.js`).
 */
export const moduleState = {
  list: (space, module) => answered(stateUrl(space, module)),
  read: (space, module, name) => answered(stateUrl(space, module, name)),
  write: (space, module, name, json) =>
    answered(stateUrl(space, module, name), {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: json,
    }),
  delete: (space, module, name) => answered(stateUrl(space, module, name), { method: "DELETE" }),
};

/**
 * Where a Module's Errands are run (docs/issues/0032).
 *
 * One route, two verbs: `POST` runs one, `GET` says whether one is already in
 * flight. `GET` exists because the promise dies with the page — tap convert, glance
 * at the Conversation behind, come back, and the Module remounts with no idea an
 * Errand is running (docs/adr/0019).
 */
const errandUrl = (space, module) =>
  `/api/spaces/${encodeURIComponent(space)}/modules/${encodeURIComponent(module.id)}/errand`;

/**
 * The Errand transport the real shell hands a Module.
 *
 * Through `answered()` like everything else whose reader is a sentence's reader:
 * an Errand refused for a schema outside the flat subset, for a document that
 * moved while the Model was thinking, or because one is already in flight, is a
 * refusal the Module has to be able to *show* — the owner is standing in front of
 * it having just tapped a button (docs/issues/0039).
 *
 * One object, for the reason `moduleState` is one: `/?demo=1` swaps the whole
 * thing, and the Module calls the same two verbs either way.
 */
export const moduleErrand = {
  run: (space, module, request) =>
    answered(errandUrl(space, module), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(request),
    }),
  inFlight: (space, module) => answered(errandUrl(space, module)),
};

/**
 * Where a Module fetches the web (docs/issues/0033).
 *
 * Through Minerva rather than from the page, for two reasons that are both the
 * point: CORS stops a browser reading most APIs it does not own, and the browser is
 * *on* the tailnet, so `window.fetch` would walk straight past the rule that only
 * the public internet is reachable (docs/adr/0013, `src/module-fetch.ts`).
 */
const fetchUrl = (space, module, url) =>
  `/api/spaces/${encodeURIComponent(space)}/modules/${encodeURIComponent(module.id)}/fetch?` +
  new URLSearchParams({ url });

/**
 * The header that marks Minerva's own refusal (`MODULE_FETCH_REFUSED`).
 *
 * Hard-coded here the way `x-filename` is, because this file cannot import from
 * `src/`. It is what tells "Minerva would not go there" from "the site answered
 * 403" — the status cannot, because the status is deliberately the site's.
 */
const REFUSED = "x-minerva-refused";
/** Where the bytes came from, after redirects (`MODULE_FETCH_URL`). */
const FETCHED_URL = "x-minerva-fetched-url";

/**
 * The fetch transport the real shell hands a Module.
 *
 * **What comes back is the browser's own `Response`**, not an envelope: a Module is
 * written by a Model, and the code a Model already knows how to write is
 * `(await api.fetch(u)).json()`. So the route's bytes are handed over with the
 * site's status and the site's content type, and `.json()`, `.text()`, `.ok` and
 * `.status` are the platform's rather than something reimplemented here — which
 * also means a dashboard fetching JSON, XML or a blob is one case rather than three.
 *
 * Two things are repaired on the way past, and each of them is a lie the proxy would
 * otherwise tell:
 *
 *  - **A refusal is not an answer of the site's.** Minerva's own refusals carry the
 *    header above, and are turned into `{ error }` here so the mount rejects with the
 *    sentence — the same shape `api.state` and `api.errand` use, so a Module catches
 *    every refusal one way (docs/issues/0039). An HTTP error the *site* sent is left
 *    alone: a 404 from an API is the Module's business, not Minerva's.
 *  - **`response.url` would be this route.** The real URL, after redirects, comes
 *    back in a header, and is defined over the inherited getter so that a Module
 *    logging `response.url` sees where the bytes came from rather than a Minerva path
 *    that makes the fetch look as though it never happened.
 */
export const moduleFetch = {
  async get(space, module, url) {
    let response;
    try {
      response = await fetch(fetchUrl(space, module, url));
    } catch (error) {
      // The proxy itself, not the site: Minerva is unreachable or the page went
      // offline. Said as a sentence rather than left as a `TypeError: Failed to
      // fetch`, which reads as a bug in the Module.
      return { error: `${url} could not be fetched: ${error?.message ?? String(error)}` };
    }
    if (response.headers.get(REFUSED)) {
      let body;
      try {
        body = await response.json();
      } catch {
        body = undefined;
      }
      return { error: body?.error ?? `${url} was refused (${response.status})` };
    }
    const from = response.headers.get(FETCHED_URL);
    if (from) {
      try {
        Object.defineProperty(response, "url", { value: from, configurable: true });
      } catch {
        /* an own property that will not define leaves the route's URL, not a failure */
      }
    }
    return response;
  },
};

/**
 * Delete one Conversation. Irreversible: the session file is unlinked, with no
 * trash directory and no undo. Memory files it wrote are left alone.
 */
export async function deleteConversation(space, sessionFile) {
  const query = new URLSearchParams({ conversation: sessionFile });
  await json(`/api/spaces/${encodeURIComponent(space)}/conversations?${query}`, { method: "DELETE" });
}

/**
 * Rename one Conversation: replace its Title with the one the owner typed.
 *
 * The owner's half of a Title (docs/adr/0023): Minerva writes one once, from the
 * first message, and never again — so this is the only way it changes. `PATCH` on
 * the same route the `DELETE` above uses, because it is the same kind of call aimed
 * at the same row.
 *
 * Answers with the Title as **stored**, which is not always the Title sent: it is
 * capped on the server and truncated rather than refused, so the row is drawn from
 * what came back.
 */
export async function renameConversation(space, sessionFile, title) {
  const query = new URLSearchParams({ conversation: sessionFile });
  const body = await json(`/api/spaces/${encodeURIComponent(space)}/conversations?${query}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ title }),
  });
  return body.title;
}

/**
 * What the client cannot work out for itself.
 *
 * Today: whether the Model can see an image. That does not decide whether an
 * Attachment is allowed — nothing is refused for it (docs/adr/0014) — only what
 * the composer says about one.
 */
export async function fetchCapabilities() {
  return json("/api/capabilities");
}

/**
 * Upload one Attachment and get back where it landed in the Space.
 *
 * Raw body, name in a header: no multipart to parse on either side
 * (docs/adr/0014). Called on send rather than on selection, so a file the owner
 * removes from the composer never reaches the Space.
 */
export async function uploadAttachment(space, file) {
  const response = await fetch(`/api/spaces/${encodeURIComponent(space)}/attachments`, {
    method: "POST",
    headers: {
      "content-type": file.type || "application/octet-stream",
      // A filename can hold anything, including characters a header cannot; the
      // server sanitises it again regardless.
      "x-filename": encodeURIComponent(file.name),
    },
    body: file,
  });
  let body;
  try {
    body = await response.json();
  } catch {
    throw new Error(`upload failed: ${response.status}`);
  }
  if (!response.ok) throw new Error(body?.error ?? `upload failed: ${response.status}`);
  return body.attachment;
}
