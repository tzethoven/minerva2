/**
 * Demo event source: `/?demo=1`.
 *
 * Replays a canned sequence of pi events into the renderer so the shell can be
 * looked at and adjusted without a provider, credentials, or an agent. The
 * event shapes here mirror pi's documented event types — if this looks right,
 * the renderer is wired correctly.
 */

const script = [
  [0, { type: "agent_start" }],
  [100, { type: "message_start" }],
  [100, { type: "message_update", assistantMessageEvent: { type: "thinking_start", contentIndex: 0 } }],
  ...chunks(
    "The training log already has Tuesday. Squats went 95kg last week, so 100kg is a PR — worth noting explicitly.",
    { type: "thinking_delta", contentIndex: 0 },
  ),
  [80, { type: "message_update", assistantMessageEvent: { type: "thinking_end", contentIndex: 0 } }],
  [80, { type: "message_update", assistantMessageEvent: { type: "text_start", contentIndex: 1 } }],
  ...chunks("Let me check what's already logged.", { type: "text_delta", contentIndex: 1 }),
  [
    60,
    {
      type: "message_update",
      assistantMessageEvent: { type: "text_end", contentIndex: 1, content: "Let me check what's already logged." },
    },
  ],
  [120, { type: "message_end" }],
  [
    150,
    {
      type: "tool_execution_start",
      toolCallId: "call_1",
      toolName: "read",
      args: { path: "training-log.md" },
    },
  ],
  [
    700,
    {
      type: "tool_execution_end",
      toolCallId: "call_1",
      toolName: "read",
      isError: false,
      result: {
        content: [
          {
            type: "text",
            text: "# Training log\n\n## 2026-03-02 (Mon) — easy run\n8.2km, 52:10, avg HR 141\n\n## 2026-02-25 (Tue) — lower body\nSquat 5x5 @ 95kg\nRomanian deadlift 3x8 @ 70kg\n",
          },
        ],
      },
    },
  ],
  [
    200,
    {
      type: "tool_execution_start",
      toolCallId: "call_2",
      toolName: "edit",
      args: { path: "training-log.md" },
    },
  ],
  [
    900,
    {
      type: "tool_execution_end",
      toolCallId: "call_2",
      toolName: "edit",
      isError: false,
      result: { content: [{ type: "text", text: "Added 6 lines to training-log.md" }] },
    },
  ],
  [
    200,
    {
      type: "tool_execution_start",
      toolCallId: "call_3",
      toolName: "bash",
      args: { command: "grep -c '^## ' training-log.md" },
    },
  ],
  [
    500,
    {
      type: "tool_execution_end",
      toolCallId: "call_3",
      toolName: "bash",
      isError: true,
      result: { content: [{ type: "text", text: "grep: training-log.md: No such file or directory\nexit code 2" }] },
    },
  ],
  [200, { type: "message_start" }],
  [100, { type: "message_update", assistantMessageEvent: { type: "text_start", contentIndex: 0 } }],
  ...chunks(
    "Logged Tuesday's session.\n\n**Squat 5x5 @ 100kg** — that's a 5kg PR over 2026-02-25.\n\nThings worth noting:\n\n- Third week running with squats in the 5x5 bracket\n- Romanian deadlift is unchanged at 70kg for four weeks",
    { type: "text_delta", contentIndex: 0 },
  ),
  [60, { type: "message_update", assistantMessageEvent: { type: "text_end", contentIndex: 0 } }],
  [100, { type: "message_end" }],
];

/** Replayed after the Question has been answered. */
const closing = [
  [200, { type: "message_start" }],
  [100, { type: "message_update", assistantMessageEvent: { type: "text_start", contentIndex: 0 } }],
  ...chunks(
    "Noted — written into `training-log.md` under next Tuesday so it is there when you open the Space.\n\n" +
      "| lift | last week | next Tuesday |\n" +
      "| --- | --- | --- |\n" +
      "| Squat 5x5 | 100kg | 102.5kg |\n" +
      "| Romanian deadlift 3x8 | 70kg | 70kg |",
    { type: "text_delta", contentIndex: 0 },
  ),
  [60, { type: "message_update", assistantMessageEvent: { type: "text_end", contentIndex: 0 } }],
  [100, { type: "message_end" }],
  [50, { type: "turn_end" }],
  [50, { type: "agent_settled" }],
];

/** Split text into delta events, roughly word by word. */
function chunks(text, template) {
  return text.split(/(?<=\s)/).map((piece) => [22, { type: "message_update", assistantMessageEvent: { ...template, delta: piece } }]);
}

/**
 * Accumulate the message the deltas are building, and stamp it on every frame.
 *
 * The renderer draws a live block from `partial` rather than from `delta`
 * (docs/adr/0017), so a demo that omitted it would exercise a path no real turn
 * takes — and would render nothing. Done here rather than in the script above so
 * the script stays a list of what happens, and so it cannot drift out of step
 * with itself: this *is* the accumulation, by construction.
 *
 * One accumulator per Model message, reset by `message_start`, exactly as a
 * provider's stream is scoped.
 */
function provider() {
  let content = [];
  const message = () => ({
    role: "assistant",
    content: content.map((block) => ({ ...block })),
    stopReason: "stop",
    usage: {},
    timestamp: Date.now(),
  });

  return function stamp(event) {
    if (event.type === "message_start") content = [];
    if (event.type !== "message_update") return event;
    const delta = event.assistantMessageEvent;
    const index = delta.contentIndex;
    if (delta.type === "text_start") content[index] = { type: "text", text: "" };
    if (delta.type === "thinking_start") content[index] = { type: "thinking", thinking: "" };
    if (delta.type === "text_delta") content[index].text += delta.delta;
    if (delta.type === "thinking_delta") content[index].thinking += delta.delta;
    return {
      ...event,
      message: message(),
      assistantMessageEvent: { ...delta, partial: message() },
    };
  };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The Question the demo asks.
 *
 * Mirrors what the server sends: a `question` message carrying a tool call id,
 * then pi's `tool_execution_end` with the result the answered card is drawn from.
 */
const DEMO_QUESTION = {
  toolCallId: "call_ask",
  question: "Bump the Romanian deadlift next session, or hold it while squats are climbing?",
  details: "It has been 70kg for four weeks. Squats have gone up three weeks running.",
  options: [
    {
      label: "Hold it (Recommended)",
      value: "hold",
      description: "One lift climbing at a time is easier to attribute when something starts hurting.",
    },
    { label: "Bump to 75kg", value: "bump", description: "Small step, same 3x8." },
  ],
};

/** The result pi would report for an answer to DEMO_QUESTION. */
function demoQuestionResult(answer) {
  const base = {
    question: DEMO_QUESTION.question,
    details: DEMO_QUESTION.details,
    options: DEMO_QUESTION.options,
  };
  if (answer.kind === "dismiss") {
    return {
      ...base,
      status: "cancelled",
      message: "The owner dismissed the question without answering it.",
    };
  }
  if (answer.kind === "option") {
    const option = DEMO_QUESTION.options[answer.index - 1];
    return {
      ...base,
      status: "answered",
      answer: { type: "option", label: option.label, value: option.value, index: answer.index },
    };
  }
  return {
    ...base,
    status: "answered",
    answer: { type: "text", label: answer.text, value: answer.text },
  };
}

/**
 * @param {{userBubble: (t: string) => void, handleEvent: (e: unknown) => void}} renderer
 * @param {(event: unknown) => void} onEvent forwarded so the shell updates its status
 * @param {(question: unknown, deliver: (answer: unknown) => void) => void} onQuestion
 */
export async function runDemo(renderer, onEvent, onQuestion) {
  const stamp = provider();
  renderer.userBubble("Log today's session: 5x5 squats at 100kg, felt strong on the last set");
  await sleep(400);
  for (const [delay, event] of script) {
    await sleep(delay);
    onEvent(stamp(event));
  }

  // The Question, answered locally: no provider, no socket, no agent. The card
  // and the status line are the real ones.
  await sleep(300);
  const answer = await new Promise((resolve) => onQuestion(DEMO_QUESTION, resolve));
  onEvent({
    type: "tool_execution_end",
    toolCallId: DEMO_QUESTION.toolCallId,
    toolName: "ask_user_question",
    isError: false,
    result: { content: [{ type: "text", text: "answered" }], details: demoQuestionResult(answer) },
  });

  for (const [delay, event] of closing) {
    await sleep(delay);
    onEvent(stamp(event));
  }
}

/**
 * What `/?demo=1` shows in the Modules section.
 *
 * One canned Module, shaped exactly as `listModules` reports one, so the sidebar
 * row and the mount are the real ones with no Space on disk. `version` stands in
 * for the content hash a real Module gets; nothing imports it here, because the
 * demo hands over an already-loaded namespace instead of a URL.
 *
 * `doc: true` because a `description` *is* `MODULE.md` frontmatter — a Module with
 * one and no doc cannot exist (`src/modules.ts`) — and it is the subtitle of the
 * sidebar row. The composer's completion no longer reads it: `/` names a Skill
 * (docs/adr/0024).
 */
export const DEMO_MODULES = [
  {
    name: "workout",
    id: "workout",
    path: "modules/workout",
    description: "Today's session, ticked off as you go",
    doc: true,
    version: "demo",
  },
];

/**
 * Minerva's own Skills, as `/api/capabilities` would report them.
 *
 * Canned because `/?demo=1` never reaches the server, and the `/` popup is worth
 * eyeballing with no Space on disk. Kept in step with `skills/` by hand: it is two
 * entries, and a stale description in a demo costs nothing — what a Model is actually
 * handed comes from `bundledSkills()` and never from here.
 */
export const DEMO_SKILLS = [
  {
    name: "module",
    description: "How to write or change a Module in a Space",
    sentence: "Work on a Module in this Space: ",
  },
  {
    name: "grill-me",
    description: "How to interrogate an idea, plan or argument until you both understand it",
    sentence: "Grill me on this: ",
  },
];

/**
 * A state transport for `/?demo=1`, kept in this browser.
 *
 * `/?demo=1` has no Space on disk, so there is no `state/` to write to — and the
 * thing worth eyeballing is that a tick **survives a reload**, which an in-memory
 * store would not show. So the shell swaps the transport, not the API: the canned
 * Module calls the same `api.state.read`/`write` a real one does, and would work
 * unchanged in a Space.
 *
 * This is the one place `localStorage` appears, and it is the *shell* bending the
 * rule for a demo. For a Module it stays a rule: it is invisible to Minerva, so a
 * Module storing there is one Minerva cannot read or repair from a Conversation
 * (docs/adr/0016).
 */
const DEMO_STATE_KEY = "minerva:demo:module-state";

export function demoModuleState() {
  const load = () => {
    try {
      return JSON.parse(window.localStorage.getItem(DEMO_STATE_KEY) ?? "{}");
    } catch {
      return {};
    }
  };
  const save = (documents) => {
    try {
      window.localStorage.setItem(DEMO_STATE_KEY, JSON.stringify(documents));
    } catch {
      // A browser refusing to store is the demo losing its ticks, not an error
      // the Module should render: the same shape as a full disk.
    }
  };
  // Keyed the way the routes are, so one Module's document is not another's.
  const key = (module, name) => `${module.id}/${name}`;

  return {
    async list(space, module) {
      const prefix = `${module.id}/`;
      return {
        documents: Object.keys(load())
          .filter((at) => at.startsWith(prefix))
          .map((at) => at.slice(prefix.length))
          .sort(),
      };
    },
    async read(space, module, name) {
      const documents = load();
      const at = key(module, name);
      return at in documents ? { name, value: documents[at], found: true } : { name, found: false };
    },
    async write(space, module, name, json) {
      const documents = load();
      documents[key(module, name)] = JSON.parse(json);
      save(documents);
      // The server's envelope, bytes and all: the demo stands in for the routes,
      // so a Module that reads `bytes` must not work only in a Space
      // (docs/issues/0040).
      return { name, bytes: json.length };
    },
    async delete(space, module, name) {
      const documents = load();
      const at = key(module, name);
      const deleted = at in documents;
      delete documents[at];
      save(documents);
      return { name, deleted };
    },
  };
}

/**
 * The canned Module `/?demo=1` mounts.
 *
 * This is a stand-in for a `module.js` Minerva wrote into a Space, and it is
 * written the way one should be: it sets no colours, because custom properties
 * cross the shadow boundary and the shell's base sheet is already adopted, so it
 * follows the Theme; it registers its one listener through `api`, so the shell can
 * dispose of it; and it keeps the ticks in **Module State** through `api.state`,
 * because that is the only store a Module has that Minerva can read and repair.
 *
 * The state is read on mount and written on every change — whole document, last
 * write wins — so the ticks survive leaving the Module and survive a reload. In a
 * real Space they would be `modules/workout/state/today.json`, a file the owner can
 * `cat`; here the shell keeps them in this browser, because there is no Space.
 *
 * It also **reads Memory**, which is the other half of what a dashboard is for: the
 * last session comes out of `training-log.md`, the file Minerva appended to when the
 * workout finished (docs/issues/0031). Read and never written — a Module that wants
 * something remembered gets it remembered by the owner talking — and read as *text*,
 * because a Module imports nothing from `static/js/`, so the shell's Markdown renderer
 * is not its to use.
 *
 * And it **runs an Errand** (docs/issues/0032): one button, which asks Minerva for
 * the next version of a *second* state document. Written the way the authoring
 * skill has to lead with — the ticks above need no Model, because the next state is
 * a deterministic function of the old one, and the Errand is for the one thing that
 * needs language. `api.errand.run` is called **straight from the click handler**,
 * before any `await`, because transient activation expires and a Module that reads
 * its state first is refused (docs/adr/0019).
 *
 * Last, it **fetches the web** through `api.fetch` (docs/issues/0033), which is the
 * other half of what makes a dashboard deterministic: Module State, Memory, fetched
 * JSON and ordinary arithmetic, with no Model involved at all. Fetched on mount and
 * with no gesture, deliberately — a dashboard refreshing itself when the owner opens
 * it is the case that capability exists for.
 */
export function demoModule() {
  /** The one document this Module keeps. Named, like every state document. */
  const DOCUMENT = "today";
  /** The document the Errand writes. A second one, so a tick and a plan cannot collide. */
  const PLAN = "plan";
  /** The Memory file the last session comes out of. A path, relative to the Space. */
  const LOG = "training-log.md";
  /** The public API the forecast comes from. A URL, fetched through Minerva. */
  const FORECAST = DEMO_FETCH_URL;

  /**
   * The shape the Errand must come back in: the flat JSON Schema subset.
   *
   * It becomes the `result` tool's parameter schema on the server, so the provider
   * enforces it and there is no reply for this Module to parse. Flat means the
   * *keywords* are the supported ones — nesting is free, which is why an array of
   * objects is fine here.
   */
  const PLAN_SCHEMA = {
    type: "object",
    properties: {
      plan: {
        type: "array",
        description: "One entry per lift, in the order they should be done.",
        items: {
          type: "object",
          properties: {
            lift: { type: "string" },
            sets: { type: "number" },
            reps: { type: "number" },
            kg: { type: "number" },
          },
          required: ["lift", "sets", "reps", "kg"],
        },
      },
    },
    required: ["plan"],
  };

  return {
    async mount(el, api) {
      const heading = document.createElement("h1");
      heading.textContent = api.module.name;
      const where = document.createElement("p");
      where.textContent = `${api.module.path} in ${api.space}`;
      where.style.opacity = "0.6";

      // Read before drawing: a Module's first job on mount is to find out what it
      // already knows, which is what makes a remount look like nothing happened
      // (docs/adr/0018).
      const saved = (await api.state.read(DOCUMENT)) ?? {};
      const done = new Set(Array.isArray(saved.done) ? saved.done : []);

      const list = document.createElement("div");
      const count = document.createElement("p");
      const paintCount = () => {
        count.textContent = `${done.size} of 3 done`;
      };
      for (const exercise of ["Squat 5×5 @ 100kg", "Romanian deadlift 3×8 @ 70kg", "Easy 6km"]) {
        const label = document.createElement("label");
        label.style.cssText = "display:flex;gap:8px;align-items:center;padding:4px 0";
        const box = document.createElement("input");
        box.type = "checkbox";
        box.checked = done.has(exercise);
        box.addEventListener("change", () => {
          if (box.checked) done.add(exercise);
          else done.delete(exercise);
          paintCount();
          // Read-modify-write in ordinary JS, because there is no patch verb and
          // this is why: the whole document, every time (docs/adr/0016). A
          // refusal is displayed rather than swallowed — a tick that did not save
          // has to look different from one that did.
          api.state
            .write(DOCUMENT, { done: [...done] })
            .catch((error) => (count.textContent = `${done.size} of 3 done — not saved: ${error.message}`));
        });
        label.append(box, document.createTextNode(exercise));
        list.append(label);
      }
      paintCount();

      // Registered through `api` because it is on `window`: a listener outside the
      // Module's own element outlives the element, and the shell is what stops it.
      const size = document.createElement("p");
      size.style.opacity = "0.6";
      const paintSize = () => {
        size.textContent = `viewport ${window.innerWidth}px`;
      };
      paintSize();
      api.addEventListener(window, "resize", paintSize);

      const note = document.createElement("p");
      note.style.opacity = "0.6";
      note.textContent =
        "Ticks are Module State: they survive leaving this Module and a full reload. " +
        "In a Space they would be modules/workout/state/today.json; /?demo=1 has no Space " +
        "on disk, so the shell keeps them in this browser instead.";

      el.append(heading, where, list, count, size, document.createElement("hr"), note);

      // Memory, after the first paint rather than before it: the ticks are what the
      // owner came for, and a Module should not wait on a file to draw itself. A
      // refusal is displayed in the Module's own words for the same reason a failed
      // write is — "last session" showing nothing has to look different from there
      // being no last session.
      const last = document.createElement("div");
      const lastTitle = document.createElement("h2");
      lastTitle.textContent = "Last session";
      const lastBody = document.createElement("pre");
      lastBody.style.cssText = "white-space:pre-wrap;margin:0;font-size:12px;opacity:0.85";
      lastBody.textContent = `reading ${LOG}…`;
      const lastNote = document.createElement("p");
      lastNote.style.opacity = "0.6";
      lastNote.textContent =
        `From ${LOG}: Memory, which Minerva wrote. A Module reads Memory and never ` +
        "writes it — to have something remembered it asks Minerva, in a turn.";
      last.append(lastTitle, lastBody, lastNote);
      el.append(document.createElement("hr"), last);

      api.memory
        .read(LOG)
        .then((text) => {
          // The first `## ` block: the newest entry, because the standing
          // instruction in this Space's Brief is to append newest first.
          const entry = text.split(/\n(?=## )/)[1] ?? text;
          lastBody.textContent = entry.trim();
        })
        .catch((error) => (lastBody.textContent = `${LOG} could not be read: ${error.message}`));

      // ── The Errand ──────────────────────────────────────────────────────────
      //
      // The one thing here that needs a Model: a sentence in, a structured plan
      // out. Everything above is ordinary JS over Module State and Memory, and
      // that is the rule rather than an accident (docs/issues/0032).
      const errand = document.createElement("div");
      const errandTitle = document.createElement("h2");
      errandTitle.textContent = "Next session";
      const asked = document.createElement("textarea");
      asked.rows = 2;
      asked.style.cssText = "width:100%;resize:vertical";
      asked.value = "Squats felt easy at 100kg. Plan next Tuesday's lower body session.";
      const run = document.createElement("button");
      run.textContent = "Ask Minerva";
      const planBody = document.createElement("pre");
      planBody.style.cssText = "white-space:pre-wrap;margin:8px 0 0;font-size:12px;opacity:0.85";
      const errandNote = document.createElement("p");
      errandNote.style.opacity = "0.6";
      errandNote.textContent =
        "An Errand: Minerva writes the next version of this Module's plan document, " +
        "outside any Conversation, one at a time, only after a tap. The ticks above " +
        "need no Model — that is ordinary JS.";
      errand.append(errandTitle, asked, run, planBody, errandNote);
      el.append(document.createElement("hr"), errand);

      /** Draw whatever the plan document says, or that there is none yet. */
      const paintPlan = (value) => {
        planBody.textContent = value?.plan
          ? value.plan.map((entry) => `${entry.lift} ${entry.sets}×${entry.reps} @ ${entry.kg}kg`).join("\n")
          : "No plan yet — ask Minerva for one.";
      };

      run.addEventListener("click", () => {
        // **No `await` before this call.** Transient activation expires, so reading
        // the document first and then asking is refused — and the failure looks
        // like a bug in Minerva rather than in the Module (docs/adr/0019).
        const running = api.errand.run({
          document: PLAN,
          action: asked.value,
          schema: PLAN_SCHEMA,
        });
        run.disabled = true;
        planBody.textContent = "asking Minerva…";
        running
          .then(paintPlan)
          // A refusal is displayed rather than swallowed, for the same reason a
          // failed write is: the owner tapped a button and is owed a sentence.
          .catch((error) => (planBody.textContent = error.message))
          .finally(() => (run.disabled = false));
      });

      // What the last Errand wrote, and whether one is running right now: the
      // promise died with the previous page, so the server is the only place that
      // knows. Without this a remount mid-Errand shows an unchanged document, no
      // spinner, and refuses the next tap in a way that reads as a bug.
      api.state
        .read(PLAN)
        .then(paintPlan)
        .catch((error) => (planBody.textContent = error.message));
      api.errand
        .inFlight()
        .then((busy) => {
          if (!busy) return;
          run.disabled = true;
          planBody.textContent = "an Errand is already running…";
        })
        .catch(() => {
          /* not knowing is the same as not running: the next tap says so */
        });

      // ── The fetch ───────────────────────────────────────────────────────────
      //
      // A public JSON API, through Minerva rather than from this page: CORS would
      // stop most of them being read here, and this browser is on the tailnet, so
      // `window.fetch` would bypass the rule that only the public internet is
      // reachable (docs/adr/0013). No Model is involved — this is the deterministic
      // half of a dashboard, and no tap is required either, because a dashboard
      // refreshing itself on open is the case `api.fetch` exists for.
      const weather = document.createElement("div");
      const weatherTitle = document.createElement("h2");
      weatherTitle.textContent = "Outside";
      const weatherBody = document.createElement("pre");
      weatherBody.style.cssText = "white-space:pre-wrap;margin:0;font-size:12px;opacity:0.85";
      weatherBody.textContent = "fetching the forecast…";
      const weatherNote = document.createElement("p");
      weatherNote.style.opacity = "0.6";
      weatherNote.textContent =
        "api.fetch: a public URL, fetched by Minerva on this Module's behalf and refused " +
        "if it is not on the public internet. A URL only — an authenticated API is not " +
        "supported, because a key in a Space is a key every Model in it can read.";
      weather.append(weatherTitle, weatherBody, weatherNote);
      el.append(document.createElement("hr"), weather);

      // The code a Model already knows how to write: a `Response`, and `.json()` on
      // it. A refusal rejects with a sentence and is displayed, for the same reason a
      // failed write is — a forecast that is missing has to say why.
      api
        .fetch(FORECAST)
        .then(async (response) => {
          if (!response.ok) throw new Error(`the forecast API answered HTTP ${response.status}`);
          const { daily } = await response.json();
          weatherBody.textContent = daily.time
            .map(
              (day, at) =>
                `${day}  ${daily.temperature_2m_max[at]}°C  ` +
                `${daily.precipitation_probability_max[at]}% rain`,
            )
            .join("\n");
        })
        .catch((error) => (weatherBody.textContent = `no forecast: ${error.message}`));
    },
    /**
     * Optional, and a no-op on purpose.
     *
     * Everything this Module registered went through `api`, so the shell disposes
     * of it whether this exists or not — which is the arrangement a Model should
     * be able to rely on.
     */
    unmount() {},
  };
}

/**
 * An Errand transport for `/?demo=1`: a stand-in Model, and a real write.
 *
 * `/?demo=1` has no provider and no credential, so there is nothing to ask. What
 * is worth eyeballing is the *shape* of an Errand (docs/adr/0019): the owner taps,
 * one runs at a time, it takes a visible moment, and what comes back is the
 * Module's own state document — already written, so leaving the Module and coming
 * back shows the new version rather than the spinner's ghost.
 *
 * So this does what the server does, minus the Model: it reads the document
 * through the same state transport the canned Module reads, computes a next
 * version, writes it back, and answers with the value. The "language" is one
 * hard-coded conversion, which is the honest limit of a demo rather than a mock of
 * a Model.
 *
 * Both guards are real. **One in flight** is held in this closure the way the
 * server holds it in a `Set`; the **gesture** never reaches a transport at all,
 * because it is `modules.js`'s and applies to the demo's Module unchanged.
 *
 * @param {object} state the same state transport the demo's Module is handed, so
 *        the Errand's write and the Module's ticks are the same document
 */
export function demoErrand(state) {
  let running = false;

  return {
    async inFlight() {
      return { inFlight: running };
    },
    async run(space, module, { document, action }) {
      if (running) {
        return {
          error:
            `${module.name} is already running an Errand. One at a time — wait for it to ` +
            `finish, or reload and check with api.errand.inFlight().`,
        };
      }
      running = true;
      try {
        // Read on the server's side of the wire, not the Module's: the document an
        // Errand reduces is the one Minerva read, never one the Module supplied.
        const read = await state.read(space, module, document);
        if (read?.error) return read;
        const current = read.found ? read.value : {};

        // Long enough that the spinner is visible and a second tap is a real second
        // tap. A Model takes seconds; pretending it is instant would hide the two
        // things this transport exists to show.
        await sleep(1600);

        const next = { ...current, plan: DEMO_ERRAND_PLAN, asked: action };
        const written = await state.write(space, module, document, JSON.stringify(next));
        if (written?.error) return written;
        return { document, value: next };
      } finally {
        running = false;
      }
    },
  };
}

/**
 * What the demo's stand-in Model turns the action into.
 *
 * Hard-coded, and named rather than inlined, because it is the one thing here a
 * real Errand would have had to think about: turning a sentence into the structure
 * the Module's schema asks for. That is the case ADR 0019 kept an Errand for —
 * language, not arithmetic.
 */
const DEMO_ERRAND_PLAN = [
  { lift: "Squat", sets: 5, reps: 5, kg: 102.5 },
  { lift: "Romanian deadlift", sets: 3, reps: 8, kg: 70 },
];

/**
 * What `/?demo=1`'s Module fetches, and what comes back.
 *
 * A real public JSON API's URL and a trimmed copy of its answer, so the Module's
 * `api.fetch` call and its parsing are the ones that would run in a Space — only
 * the network is missing. Named and exported rather than inlined for the reason
 * `DEMO_ERRAND_PLAN` is: it is the fixture, and a test asserting the Module renders
 * a fetched value has to be able to name the value.
 */
export const DEMO_FETCH_URL =
  "https://api.open-meteo.com/v1/forecast?latitude=55.95&longitude=-3.19" +
  "&daily=temperature_2m_max,precipitation_probability_max&timezone=Europe%2FLondon";

/** The fixture body, as that API really shapes it. */
export const DEMO_FETCH_BODY = {
  daily: {
    time: ["2026-08-18", "2026-08-19", "2026-08-20"],
    temperature_2m_max: [17.4, 19.1, 15.8],
    precipitation_probability_max: [10, 5, 60],
  },
};

/**
 * A fetch transport for `/?demo=1`: one canned URL, and the real refusals.
 *
 * `/?demo=1` reaches **no network at all** — `test/boot.test.js` stubs `fetch` to
 * throw — and it has no server to proxy through either, so there is nothing here to
 * fetch with. What is worth eyeballing is the *shape* of `api.fetch`
 * (docs/issues/0033): the Module gets a real `Response` and reads it with `.json()`,
 * the call takes a moment, and a refusal arrives as a sentence rather than as a hang
 * or a `TypeError`.
 *
 * So both refusals a Module will actually meet are reachable: an address that is not
 * on the public internet, worded close enough to `src/web.ts`'s to be recognised
 * rather than reworded, and a URL this fixture simply does not hold — which stands in
 * for the ordinary case of a site that is not there.
 */
export function demoFetch() {
  /** The literal ranges worth naming here. The real rule is `refuseAddress`. */
  const INWARD = [
    [/^127\./, "loopback"],
    [/^10\./, "a private network"],
    [/^192\.168\./, "a private network"],
    [/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./, "carrier-grade NAT, which is the range Tailscale uses"],
  ];

  return {
    async get(space, module, url) {
      let host = "";
      try {
        host = new URL(url).hostname;
      } catch {
        return { error: `Refused: ${url} is not a URL.` };
      }
      const inward = INWARD.find(([range]) => range.test(host));
      if (inward) {
        return {
          error:
            `Refused: ${host} is ${inward[1]}. Minerva may only reach the public internet, ` +
            `so nothing on the machine or its tailnet can be fetched.`,
        };
      }

      // Long enough that "fetching…" is a state the owner sees, because a fetch that
      // appeared instant would hide the one thing a Module has to handle.
      await sleep(500);
      if (url !== DEMO_FETCH_URL) {
        return {
          error:
            `${url} could not be fetched: /?demo=1 reaches no network, so only the one ` +
            `URL this demo's Module asks for is answered here.`,
        };
      }
      return new Response(JSON.stringify(DEMO_FETCH_BODY), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    },
  };
}

/**
 * What `/?demo=1` shows in the Memory section.
 *
 * A real list comes from `listMemory`, which is every text file in the Space bar
 * the dot-directories, with the Space Brief first and flagged. This mirrors that
 * shape — including one nested file and one that is deliberately *not* here — so
 * the sidebar rows, the Markdown rendering and the refusal for a missing file can
 * all be eyeballed with no Space on disk.
 *
 */
export const DEMO_MEMORY = [
  { path: "AGENTS.md", bytes: 412, modified: new Date(Date.now() - 5 * 86400e3).toISOString(), brief: true },
  { path: "training-log.md", bytes: 1840, modified: new Date(Date.now() - 90e3).toISOString() },
  { path: "races.md", bytes: 260, modified: new Date(Date.now() - 3 * 3600e3).toISOString() },
  { path: "notes/october.md", bytes: 96, modified: new Date(Date.now() - 26 * 3600e3).toISOString() },
  // A folder inside a folder, so the Memory tree's indent is looked at in `/?demo=1`.
  { path: "notes/2025/season-review.md", bytes: 1300, modified: new Date(Date.now() - 40 * 86400e3).toISOString() },
  // An Attachment: the owner's own file, listed and flagged rather than hidden
  // (docs/adr/0014). Here because the sidebar renders a 📎 marker for one and
  // `/?demo=1` is where that row is looked at.
  {
    path: "attachments/2026-08-20-receipt.png",
    bytes: 24_000,
    modified: new Date(Date.now() - 2 * 86400e3).toISOString(),
    attachment: true,
  },
];

/** The text behind those rows. A path missing here exercises the refusal path. */
export const DEMO_MEMORY_FILES = {
  "AGENTS.md": [
    "# Sports",
    "",
    "The owner trains for road races and lifts twice a week.",
    "",
    "## Standing instructions",
    "",
    "- Append to `training-log.md` after every session, newest first.",
    "- Never move a long run to a day after a heavy lift.",
    "- Distances in kilometres, loads in kilograms.",
  ].join("\n"),
  "training-log.md": [
    "# Training log",
    "",
    "## Tue 12 Aug",
    "- Squats 5x5 @ 100kg — PR, felt strong on the last set",
    "- Easy 6km afterwards",
    "",
    "## Sun 10 Aug",
    "- Long run 18km, 4:52/km average",
  ].join("\n"),
  "races.md": [
    "# Races",
    "",
    "| Race | Date | Target |",
    "| --- | --- | --- |",
    "| Autumn half | 12 Oct | sub 1:35 |",
    "| Winter 10k | 7 Dec | sub 42:00 |",
    "",
    "> The half is the one that matters; the 10k is a tune-up.",
  ].join("\n"),
  "notes/october.md": [
    "# October",
    "",
    "Taper starts the last week of September. Keep Tuesdays easy.",
    "",
    "```",
    "week 1  60km",
    "week 2  64km",
    "```",
  ].join("\n"),
};

/**
 * A Memory transport for `/?demo=1`: the canned Space above, behind the two verbs.
 *
 * The shell swaps the transport, not the API — the same arrangement Module State
 * uses — so both readers go through their real code with no Space on disk: the
 * owner's Memory view, and the canned Module's `api.memory` (docs/issues/0031).
 *
 * A refusal is an answer here too, and the two that matter are both reachable: a
 * path not in `DEMO_MEMORY_FILES` (`races.md`'s row exists, `absent.md` does not),
 * and one the real `readMemoryFile` would refuse outright. The refusal sentences
 * are `src/memory.ts`'s, close enough to be recognised rather than reworded.
 */
export function demoMemory() {
  const notMemory = (path) => {
    const first = path.split("/")[0];
    if (first === ".sessions") return "a Conversation is read in the transcript";
    if (first === "modules") return "a Module opens from the sidebar";
    if (first.startsWith(".")) return undefined;
    return null;
  };

  return {
    async list() {
      return { memory: DEMO_MEMORY };
    },
    async read(space, path) {
      const instead = notMemory(path);
      if (instead !== null) {
        const first = path.split("/")[0];
        return {
          error: instead
            ? `${first} is not Memory — ${instead} (${path})`
            : `${first} is not Memory: it is Minerva's own storage (${path})`,
        };
      }
      if (!(path in DEMO_MEMORY_FILES)) return { error: `No such file in this Space: ${path}` };
      return { text: DEMO_MEMORY_FILES[path] };
    },
  };
}
