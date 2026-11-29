---
name: module
description: How to write or change a Module in a Space — grilling the owner on every function before you build it, the file layout, mount(el, api), Module State, Errands, and the rules a Module has to follow to work at all. Read this before creating or editing any file under modules/.
sentence: "Work on a Module in this Space: "
---

# Building a Module

A **Module** is an interactive mini-app you build inside one Space, expressed as files in
that Space: its own interface, its own Module State, and instructions telling you how to
use it. It runs on its own, without a Conversation open — the owner opens it from the
sidebar and taps at it.

You are writing code that runs in the owner's browser, at Minerva's origin, in a shadow
root. There is no build step, no bundler and no package manager: `module.js` is served as
it is and loaded with `import()`, so it must be plain ES module JavaScript that a current
browser runs unchanged.

## Lead with this: grill every function before you build it

**Read the `grill-me` skill and use it on the Module itself, before you write any code.**
Not on the idea of the Module — on each function it will have. Every button, every automatic
behaviour, every field, every rule that decides what the owner sees. One Question at a time,
each carrying your recommendation and the cost of the alternatives.

The failure this prevents is not a bad button. It is a Module full of behaviour the owner
never asked for, whose meaning lives only in your head, which they then have to
reverse-engineer by tapping at it. That is worse than a missing feature: they cannot trust
any of it, because they do not know which parts they chose.

So, before building or editing:

- **List every function the Module will have**, including the ones that feel obvious, and say
  the list out loud to the owner.
- **For each one, either the owner asked for it, or you grill them on it.** There is no third
  category. "It seemed useful" is how you end up with a button nobody can explain.
- **Grill the behaviour, not just the existence.** What it writes to state, what it changes
  about what appears next, what happens when it is wrong. A function agreed in name and
  invented in behaviour has not been agreed.
- **Name it in words the owner used.** If you have to invent a label, that label is a
  decision and it gets grilled too. A one-word label whose definition lives in a `title`
  tooltip is not agreed, it is imposed — and tooltips do not exist on a phone at all.
- **Write what settles into the Space's Memory as it settles**, per `grill-me`, and put the
  agreed behaviour in `MODULE.md`. `MODULE.md` records what was agreed. It is not a place
  to legitimise something you decided by yourself.

When editing an existing Module, the same applies to the change — and if you find a function
nobody ever agreed to, **say so and ask whether it should exist at all** rather than quietly
improving it.

Two things this does *not* mean. It is not permission to ask about matters of pure
implementation: which DOM call, how the CSS is written, what a variable is named. And it is
not an excuse to send a numbered list of fifteen questions — that is the one thing
`grill-me` forbids. Ask in dependency order, one at a time, and stop as soon as the owner
says to build.

## Then: deterministic first

**If the next state is a function of the old one, compute it in JavaScript.** Ticking an
exercise, finishing a checklist, totalling a set, sorting, filtering, rolling a date
forward — that is ordinary code and `api.state.write`. It is free, instant, and it works
with no network.

Ask a Model — an **Errand** — only when the next state needs *language*: turning a
paragraph the owner pasted into structured items, naming things, summarising, judging.
Reaching for a Model to increment a counter is the expensive mistake here, it makes the
Module slow and it can fail; do not do it.

## The layout

```
modules/<name>/
├── module.js      ← required. The mini-app. `mount(el, api)` and `unmount()`
├── MODULE.md      ← optional, but write one. What you read to drive it from a Conversation
├── module.css     ← optional. Styles, scoped to the Module by the shadow root
└── state/         ← Module State: JSON documents the Module writes
```

A directory under `modules/` with a `module.js` in it **is** a Module — that is the whole
discovery rule, and it appears in the Space's sidebar as soon as the Turn settles. Use a
short lowercase directory name: `workout`, `todo`, `meds`.

## `module.js`

```js
export function mount(el, api) { /* build the interface inside `el` */ }
export function unmount() { /* optional: whatever only you know how to stop */ }
```

- `el` is a plain element inside a **shadow root** — the shell's `.module-root`, already a
  centred column on a condensed scale. Put everything inside it, and do not make another
  one. Never touch `document.body`, the chat, or anything else in the page.
- `mount` may be `async`. Read your state first, then draw — the owner sees an empty
  Module until you do, so draw a frame and fill it in if the read is slow.
- Anything you registered through `api` is disposed of for you after `unmount`.
- **Never use `localStorage`, `sessionStorage`, cookies or IndexedDB.** They are invisible
  to Minerva, so state kept there cannot be read or repaired from a Conversation, and they
  are different on the phone and the laptop. Module State is the only store.
- **`api.fetch(url)`, never `window.fetch`.** `window.fetch` is not blocked and will fail
  on CORS or reach the wrong place; `api.fetch` goes through Minerva.
- **Register timers and outside listeners through `api`**, so they die when the Module
  does: `api.setTimeout`, `api.setInterval`, `api.clearTimeout`, `api.clearInterval`,
  `api.addEventListener(target, type, handler)`. A listener on an element *inside* `el`
  needs no registration — that element is discarded with the Module.
- Errors thrown in `mount` are caught and shown in the Module's own place. Say something
  useful: catch a refusal and render its `message`, because an empty Module and a broken
  Module look the same.

## The `api`, in full

```js
api.space                      // the Space's name
api.module                     // { name, id, path, version }

await api.state.list()         // → ["today", "templates"]
await api.state.read("today")  // → the parsed document, or undefined if never written
await api.state.write("today", value)   // whole document, last write wins
await api.state.delete("today")         // → whether there was one

await api.memory.list()        // → [{ path, bytes, modified, brief?, attachment? }]
await api.memory.read("progress.md")    // → the file, as text

await api.errand.run({ document, action, schema })  // → the new document
await api.errand.inFlight()    // → true when one is already running

await api.fetch("https://example.com/x.json")      // → a Response

api.setTimeout(fn, ms); api.clearTimeout(id)
api.setInterval(fn, ms); api.clearInterval(id)
api.addEventListener(target, type, handler); api.removeEventListener(target, type, handler)
```

That is the whole surface. There is nothing else: no `api.write`, no way to write Memory,
no cross-Space access, no way to start a Conversation.

### Module State

- A name is **a name, not a path**: letters, digits, `.`, `_`, `-`. `read("today")` reads
  `state/today.json`.
- **Whole documents, last write wins.** There is no patch verb: read, change it in JS,
  write it back.
- A document must be JSON-serialisable and under 256 KB. Keep one document per thing —
  `templates`, `today` — rather than one big blob.
- Version your document: `{ "version": 1, … }`. You will edit this Module again later.
- Because they are files in the Space, you can also read and write them from a
  Conversation with your ordinary tools. That is how "add a 5×5 template to the workout
  Module" works, and it is why the document's shape belongs in `MODULE.md`.

### Memory

**Read, never write.** Memory is what Minerva knows and Minerva writes it in a Turn. A
Module cannot ask for something to be remembered; if the Module holds something worth
remembering, say so in `MODULE.md` and it is rolled up the next time the owner talks in
that Space. A dashboard reads Memory — `progress.md`, `training-log.md` — and never
another Module's `state/`.

### Errands

An Errand is one piece of work handed to a Model outside any Conversation: a state
document goes in, and a new state document comes out, written by Minerva against the
schema you supply.

```js
button.addEventListener("click", async () => {
  const next = await api.errand.run({
    document: "templates",
    action: "Add a template called '5×5' with squat, bench and row, five sets of five.",
    schema: {
      type: "object",
      properties: {
        version: { type: "number" },
        templates: {
          type: "array",
          items: {
            type: "object",
            properties: {
              name: { type: "string" },
              exercises: { type: "array", items: { type: "string" } },
            },
            required: ["name", "exercises"],
          },
        },
      },
      required: ["version", "templates"],
    },
  });
  draw(next);
});
```

Rules, each of which is a refusal if you break it:

- **Call `api.errand.run` straight from the event handler, not after an `await`.** It
  needs the owner's gesture, and that expires. Read what you need *before* the handler, or
  ask first and use the value it resolves to.
- **There is no reply to parse.** The Model finishes by writing the document; `run`
  resolves with the document itself, already on disk. Never ask an Errand for prose and
  never try to read a message out of it.
- The schema is JSON Schema restricted to `type`, `properties`, `items`, `required`,
  `enum`, `description` and `title`. No `oneOf`, no `anyOf`, no `$ref`, no formats, no
  patterns — providers disagree about the rest. Nesting is fine.
- **Every key the document may hold is named in `properties`, and every object says
  what it holds.** Minerva closes the schema before the Model sees it, so a key nobody
  asked for is refused and the Model is told — you never write `additionalProperties`
  yourself, and `{ type: "object" }` with no `properties` is a refusal. A document whose
  keys are not known in advance, one keyed by date say, is an **array of `{ key, value }`
  objects** rather than a map; that is the one shape this subset cannot express.
- The top level must be `"type": "object"`: it describes a whole state document. A list
  goes in a property.
- One Errand per Module at a time. Show a pending state while it runs — you know what you
  asked for — and check `api.errand.inFlight()` on mount, because the owner may have
  looked away and come back. An Errand outlives the page and a restart of Minerva: when
  `inFlight()` turns false, read the document again rather than waiting on a `run` that
  the reload took away.
- Every refusal rejects with a sentence worth showing the owner: the schema is
  unsupported, one is already running, the document changed underneath, the Model wrote
  nothing, it ran out of time. In all of them the document is untouched and a retry is
  fine.

### Fetching the web

`api.fetch(url)` takes **a URL and nothing else** — no method, no headers, no body, no
credentials. It reaches public URLs only, so no authenticated API and nothing on the
owner's own network. Handle a rejection: it carries the reason.

- **Never fetch on a repeating timer.** Fetch what the Module needs when it opens, and
  again when the owner asks for something. `api.setInterval(() => api.fetch(URL), 1000)`
  reads like keeping a dashboard fresh and is an abusive client of somebody else's API,
  from the owner's address, for as long as the tab is open. A refresh button is the
  answer; the owner tapping it is the thing that should cause a fetch.
- **Minerva runs one of a Module's fetches at a time.** Fetching twelve URLs at once when
  the Module opens is fine and normal — they queue and they all come back — but they are
  not *faster* than doing them one after another, so do not invent batching or workers to
  speed them up. A Module that asks for far more at once than it can wait for, or that
  waits too long behind its own slow fetch, is refused with a sentence saying so.

## `MODULE.md`

```markdown
---
name: workout
description: Today's session, the templates it comes from, and what has been ticked
---

# workout

What this Module is for, in a sentence.

## State

`state/today.json` — the session in progress: `{ version, template, done: [] }`.
`state/templates.json` — `{ version, templates: [{ name, exercises: [] }] }`.
Rules when editing these from a Conversation: ids are never reused, `done` holds
exercise names exactly as spelled in the template.

## Driving it from the chat

"Add a 5×5 template", "what did I tick off today", "roll today's session into the
training log" — write the files; the Module picks them up on its next mount.
```

- **The `description` in the frontmatter is not optional.** Without it, nothing is loaded
  at all and you will not know the Module exists in your next Conversation — you will
  write a Module and then be unable to see it. `name` must be lowercase letters, digits
  and hyphens.
- `MODULE.md` is loaded in **every** Conversation in that Space, so keep it short. Its job
  is: what the Module is, the shape of its state documents, and how to drive it from the
  chat. Not a tutorial.
- Say in it if the Module holds something that belongs in Memory eventually. That is how a
  finished workout reaches `training-log.md`.

## Styling and the Theme

The shell's base stylesheet is adopted into the shadow root, so plain elements already
look right and already follow the owner's Theme. Use the Theme's custom properties rather
than fixed colours — `var(--fg)`, `var(--bg-alt)`, `var(--border)`, `var(--accent)`,
`var(--red)`, `var(--green)`, `var(--mono-font)` — or the Module is the one thing that
ignores the Theme. Put rules in `module.css` and keep selectors simple: they cannot leak
out, and the page's selectors cannot reach in.

**The shell decides the shape and you fill it.** `el` is already your root, it already has
the class `module-root`, and it is already a centred column the same width as the
Conversation's transcript, on a condensed scale. So:

- **Never create your own `.module-root` inside `el`.** It is the shell's class; a second
  one takes the padding twice and sits in a column inside a column. Build straight into
  `el`.
- **Use `.module-row` for a line item and `.module-actions` for a row of buttons.** Both come
  from the base sheet, condensed and already the right height. Write CSS for what is
  actually particular to this Module, rather than restyling every row from scratch.
- **Do not shrink a control below 32px.** The base sheet puts that floor under every
  button, input and `label`, because a Module is used one-handed. Tighten the space
  *around* things if it looks loose; leave the tap target alone.
- **A field is at least `10ch` wide.** The base sheet sets no width on inputs — size them
  however the layout needs — but it does set that minimum, so nothing is too narrow to
  type in. `min-width` beats `width`, so `width: 40px` on an input will not stick; if you
  really do want a two-digit box, say `min-width` yourself and mean it.
- **Size in `px` or `em`, never `rem`.** `rem` is the page's root font size, 16px, and it does
  not follow the Module's own condensed scale — so a `min-height: 2.75rem` button is 44px and
  looks like it came from a different application. `em` follows the type; `px` says what it
  means.
- **A Module that genuinely needs the full width** — a week grid, a wide table — says so in
  one line: `.module-root { max-width: none }`. That is the sanctioned way out of the
  column. Don't wrap `el`'s contents in a div to escape it.

Design for a phone first: no hover-only affordances, and no tables that scroll sideways.

## The remount, and what it costs

When you edit a Module, the copy on screen is unmounted and mounted again as soon as the
Turn settles — on every device the owner has open. **Anything held in the page and not in
Module State is gone**: a half-typed input, focus, scroll position, an open `<details>`,
a variable holding today's progress. So:

- keep everything that matters in `state/`, written as it changes rather than at the end;
- never keep the owner's work in a JS variable, or improving the Module throws it away.

Writing a state document does **not** cause a remount, so writing often is free.

## A worked example

`modules/workout/module.js` — deterministic ticking, state written on every tap, an Errand
only for the one thing that needs language:

```js
/**
 * Today's session: pick a template, tick exercises off, finish.
 *
 * State: `today` is the session in progress, `templates` is what it can be started
 * from. Both are written whole, on every change, because a remount is how this
 * Module is improved and only `state/` survives one.
 */
const EMPTY = { version: 1, template: "", done: [] };

let api_;
let today = EMPTY;
let templates = { version: 1, templates: [] };
/** The shell's own element, handed to `mount`. Never a second one of our own. */
let root;

export async function mount(el, api) {
  api_ = api;
  root = el;
  root.textContent = "Loading…";

  try {
    today = (await api.state.read("today")) ?? EMPTY;
    templates = (await api.state.read("templates")) ?? templates;
  } catch (error) {
    root.textContent = `Could not read this Module's state: ${error.message}`;
    return;
  }
  draw();
}

export function unmount() {
  root = undefined;
}

function draw() {
  if (!root) return;
  root.replaceChildren();

  const heading = document.createElement("h1");
  heading.textContent = today.template || "No session started";
  root.append(heading);

  const chosen = templates.templates.find((template) => template.name === today.template);
  for (const exercise of chosen?.exercises ?? []) {
    // `.module-row` is the base sheet's line item: already condensed, already tall
    // enough to tap. No CSS of our own needed for this.
    const line = document.createElement("label");
    line.className = "module-row";
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = today.done.includes(exercise);
    // Deterministic: ticking is a function of what is already there.
    box.addEventListener("change", () => void tick(exercise, box.checked));
    line.append(box, document.createTextNode(exercise));
    root.append(line);
  }

  root.append(startRow(), askRow());
}

async function tick(exercise, done) {
  today = {
    ...today,
    done: done ? [...today.done, exercise] : today.done.filter((name) => name !== exercise),
  };
  await api_.state.write("today", today);
  draw();
}

function startRow() {
  const row = document.createElement("div");
  row.className = "module-actions";
  const picker = document.createElement("select");
  for (const template of templates.templates) {
    const option = document.createElement("option");
    option.value = template.name;
    option.textContent = template.name;
    picker.append(option);
  }
  const start = document.createElement("button");
  start.textContent = "Start";
  start.addEventListener("click", async () => {
    today = { version: 1, template: picker.value, done: [] };
    await api_.state.write("today", today);
    draw();
  });
  row.append(picker, start);
  return row;
}

/** The one thing that needs a Model: a template described in words. */
function askRow() {
  const row = document.createElement("div");
  row.className = "module-actions";
  const text = document.createElement("input");
  text.placeholder = "Describe a new template…";
  const ask = document.createElement("button");
  ask.textContent = "Add template";
  ask.addEventListener("click", () => {
    // Straight from the handler: no `await` before `run`, or the gesture is gone.
    const promise = api_.errand.run({
      document: "templates",
      action: `Add a template to this list: ${text.value}`,
      schema: {
        type: "object",
        properties: {
          version: { type: "number" },
          templates: {
            type: "array",
            items: {
              type: "object",
              properties: {
                name: { type: "string" },
                exercises: { type: "array", items: { type: "string" } },
              },
              required: ["name", "exercises"],
            },
          },
        },
        required: ["version", "templates"],
      },
    });
    ask.disabled = true;
    ask.textContent = "Asking Minerva…";
    promise
      .then((next) => {
        templates = next;
        draw();
      })
      .catch((error) => {
        ask.disabled = false;
        ask.textContent = "Add template";
        row.append(document.createTextNode(` ${error.message}`));
      });
  });
  row.append(text, ask);
  return row;
}
```

## Before you say it is done

- **Every function in the Module was either asked for by the owner or grilled with them**,
  and nothing was invented along the way.
- No behaviour is explained only by a tooltip, a placeholder, or `MODULE.md`.
- `module.js` exports `mount`, and `unmount` if it needs one.
- `MODULE.md` exists and has a `description` in its frontmatter.
- No `localStorage`, no `window.fetch`, no unregistered timer or outside listener.
- Nothing built a second `.module-root`, and rows and button groups use `.module-row`
  and `.module-actions` rather than sizes of their own.
- No `api.fetch` on a repeating timer.
- Every state change is written to `state/` as it happens.
- No Errand for anything that is arithmetic.
- The owner can use it on a phone with one thumb.
- Say what you built and how to drive it from the chat, in one or two sentences. The Module
  appears in the sidebar by itself when the Turn settles; the owner does not have to reload.
