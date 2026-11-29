/**
 * The UI spike's demo: v2's real server on a scripted Model and a made-up Space,
 * so the new UI can be tried from a browser in the Devbox, without a credential.
 *
 *   node --experimental-strip-types --no-warnings web/demo-server.ts   # then http://devbox:7375/next/
 *
 * The Model answers by keyword: "question" asks one, "read" reads a file with a
 * tool, "table" writes Markdown, "picture" describes an attached image; anything
 * else is echoed back with some formatting. Slow on purpose, so streaming and
 * joining mid-answer can be seen.
 */

import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { createModels, fauxAssistantMessage, fauxProvider, fauxText, fauxThinking, fauxToolCall } from "@earendil-works/pi-ai";
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { fencedEnvironmentFor } from "../src/fence.ts";
import { Minerva } from "../src/minerva.ts";
import { createMinervaServer } from "../src/server.ts";
import { localSpaceFiles } from "../src/space-files.ts";
import { sqliteStoreFor } from "../src/store.ts";

const root = process.env.DEMO_ROOT ?? "/tmp/minerva2-demo";
const space = join(root, "demo");
if (!existsSync(space)) {
  mkdirSync(join(space, "plans"), { recursive: true });
  mkdirSync(join(space, "modules/workout/state"), { recursive: true });
  writeFileSync(join(space, "AGENTS.md"), "# Demo\n\nA made-up Space for trying the new UI.\n");
  writeFileSync(join(space, "plans/week.md"), "# This week\n\n| Day | Session |\n|---|---|\n| Mon | Legs |\n| Wed | Push |\n| Fri | Pull |\n\n- [ ] Book physio\n");
  writeFileSync(join(space, "notes.txt"), "Plain text notes.\nEdit me in the file panel.\n");
  writeFileSync(join(space, "modules/workout/MODULE.md"), "---\nname: Workout\ndescription: Tick off today's session.\n---\n\nThe worked example from v1's Module skill.\n");
  copyFileSync("/tmp/workout-module.js", join(space, "modules/workout/module.js"));
  writeFileSync(
    join(space, "modules/workout/state/templates.json"),
    JSON.stringify({ version: 1, templates: [{ name: "Legs", exercises: ["Squat 5×5", "RDL 3×8", "Lunges 3×10"] }] }),
  );
  writeFileSync(join(space, "modules/workout/state/today.json"), JSON.stringify({ version: 1, template: "Legs", done: [] }));
}
// A Module that reads Memory (docs/issues/0012): this week's plan, and every Memory file.
if (!existsSync(join(space, "modules/plan"))) {
  mkdirSync(join(space, "modules/plan"), { recursive: true });
  writeFileSync(join(space, "modules/plan/MODULE.md"), "---\nname: Plan\ndescription: This week's plan, read from Memory.\n---\n");
  writeFileSync(
    join(space, "modules/plan/module.js"),
    `export async function mount(root, api) {
  const files = await api.memory.list();
  const week = await api.memory.read("plans/week.md");
  let refused = "";
  try { await api.memory.read("modules/workout/module.js"); } catch (e) { refused = e.message; }
  root.innerHTML = "<h3>This week</h3><pre class='week'></pre><h3>Memory</h3><ul class='files'></ul><p class='refused'></p>";
  root.querySelector(".week").textContent = week;
  for (const f of files) {
    const li = document.createElement("li");
    li.textContent = f.path + (f.brief ? " (Space Brief)" : f.attachment ? " (Attachment)" : "");
    root.querySelector(".files").append(li);
  }
  root.querySelector(".refused").textContent = refused;
}
`,
  );
}

// A Module with an Errand and a fetch (docs/issues/0015): "Suggest" asks Minerva for the next
// session, written to state/next.json; "Fetch" asks for a private address and shows the refusal.
if (!existsSync(join(space, "modules/coach"))) {
  mkdirSync(join(space, "modules/coach"), { recursive: true });
  writeFileSync(join(space, "modules/coach/MODULE.md"), "---\nname: Coach\ndescription: Suggests the next session. `next` holds it.\n---\n");
  writeFileSync(
    join(space, "modules/coach/module.js"),
    `const SCHEMA = { type: "object", properties: { session: { type: "string" }, sets: { type: "integer" } }, required: ["session", "sets"] };
export async function mount(root, api) {
  root.innerHTML = "<p class='next'></p><button class='suggest'>Suggest</button> <button class='fetch'>Fetch</button><p class='status'></p>";
  const draw = (next) => (root.querySelector(".next").textContent = next ? next.session + " × " + next.sets : "No session yet.");
  const status = (text) => (root.querySelector(".status").textContent = text);
  draw(await api.state.read("next"));
  if (await api.errand.inFlight()) status("Minerva is thinking…");
  root.querySelector(".suggest").onclick = () => {
    status("Minerva is thinking…");
    api.errand.run({ document: "next", action: "Suggest the next session", schema: SCHEMA })
      .then((next) => (draw(next), status("Written.")), (e) => status(e.message));
  };
  root.querySelector(".fetch").onclick = () =>
    api.fetch("http://127.0.0.1:7375/").then((r) => status("Fetched " + r.status), (e) => status(e.message));
}
`,
  );
}

type Ctx = { messages: { role: string; content: unknown }[] };
const lastUser = (c: Ctx) => {
  const m = [...c.messages].reverse().find((x) => x.role === "user");
  const content = m?.content;
  return typeof content === "string" ? content : Array.isArray(content) ? content.map((b: any) => b.text ?? "[image]").join(" ") : "";
};
const answer = (context: Ctx) => {
  const first = context.messages.find((m) => m.role === "user")?.content;
  if (typeof first === "string" && first.startsWith("Name a Conversation in the ")) {
    const said = first.split("## The message that opened it")[1]?.trim() ?? "";
    return fauxAssistantMessage(fauxToolCall("title", { title: `About ${said.split(/\s+/).slice(0, 3).join(" ")}` }), { stopReason: "toolUse" });
  }
  // A Compaction's summary request (Pi Durable's prompt opens with the transcript).
  const firstText = Array.isArray(first) ? (first as { type: string; text?: string }[]).find((b) => b.type === "text")?.text : first;
  if (typeof firstText === "string" && firstText.startsWith("<conversation>\n")) {
    const asked = (firstText.match(/\[User\]: ([^\n]{0,60})/g) ?? []).map((l) => l.slice(8));
    return fauxAssistantMessage(fauxText(`## Goal\n\nA demo summary of ${asked.length} messages.\n\n## What was asked\n\n${asked.map((a) => `- ${a}`).join("\n")}`));
  }
  // An Errand (src/errands.ts): answered through `result`, after a pause so "thinking" shows.
  if (typeof firstText === "string" && firstText.startsWith("You are running an Errand for the")) {
    if (context.messages.at(-1)?.role === "toolResult") return fauxAssistantMessage(fauxText("Done."));
    const sessions = ["Squat 5×5", "Deadlift 3×5", "Bench 5×5", "Row 4×8"];
    const pick = sessions[Math.floor(Math.random() * sessions.length)]!;
    return fauxAssistantMessage(fauxToolCall("result", { session: pick.split(" ")[0]!, sets: Number(pick.split(" ")[1]![0]) }), { stopReason: "toolUse" });
  }
  const last = context.messages.at(-1);
  if (last?.role === "toolResult") return fauxAssistantMessage(fauxText(`Done — that's what I found. ${"Anything else? ".repeat(8)}`));
  const said = lastUser(context).toLowerCase();
  if (said.includes("question"))
    return fauxAssistantMessage(
      fauxToolCall("ask_user_question", { question: "Which day is legs?", details: "Two days are free.", options: [{ label: "Monday (Recommended)" }, { label: "Thursday" }] }),
      { stopReason: "toolUse" },
    );
  // Rewrites a Memory file mid-Turn, then answers slowly, so an open viewer can be seen to update.
  if (said.includes("remember"))
    return fauxAssistantMessage(
      fauxToolCall("write", { path: "plans/week.md", content: `# This week\n\nRemembered: ${lastUser(context).slice(0, 80)}\n` }),
      { stopReason: "toolUse" },
    );
  // Writes a Module in the Turn (docs/issues/0015): "build a module called <name>".
  const build = /build a module called (\w+)/.exec(said);
  if (build)
    return fauxAssistantMessage(
      fauxToolCall("write", { path: `modules/${build[1]}/module.js`, content: `export function mount(el) { el.innerHTML = "<p class='built'>Hello from ${build[1]}</p>"; }\n` }),
      { stopReason: "toolUse" },
    );
  // A tool that fails, to see an error in each Theme.
  if (said.includes("broken")) return fauxAssistantMessage(fauxToolCall("read", { path: "no-such-file.md" }), { stopReason: "toolUse" });
  if (said.includes("read")) return fauxAssistantMessage(fauxToolCall("read", { path: "plans/week.md" }), { stopReason: "toolUse" });
  if (said.includes("table"))
    return fauxAssistantMessage([
      fauxThinking("The owner wants a table. Keep it short."),
      fauxText("| Lift | Sets | Reps |\n|---|---|---|\n| Squat | 5 | 5 |\n| Bench | 3 | 8 |\n\n```ts\nconst total = sets * reps;\n```\n\nAnd maths, written plainly: 5 × 5 = 25."),
    ]);
  if (said.includes("[image]")) return fauxAssistantMessage(fauxText("I can see the picture you attached, and it's saved in `attachments/`."));
  return fauxAssistantMessage(fauxText(`You said: **${lastUser(context).slice(0, 200)}**\n\nThis is a scripted demo Model. Try *question*, *read*, *table*, or paste a picture.`));
};

// A small window, so pasting a few long messages shows the Context figure climb and Minerva
// compact by itself (docs/issues/0013).
const faux = fauxProvider({ tokensPerSecond: Number(process.env.TPS) || 25, models: [{ id: "faux-1", contextWindow: 24000 }] });
faux.setResponses(Array.from({ length: 5000 }, () => (c: unknown) => answer(c as Ctx)));
const models = createModels();
models.setProvider(faux.provider);
const m = faux.getModel();

const minerva = new Minerva({
  models,
  model: { provider: m.provider, modelId: m.id },
  storeFor: sqliteStoreFor,
  environmentFor: fencedEnvironmentFor(root),
  filesFor: localSpaceFiles,
  titles: true,
  // Thresholds sized to the demo's window: compacts in the background from 14k tokens.
  settings: { compaction: { reserveTokens: 4000, keepRecentTokens: 3000, backgroundTokens: 6000 } },
});
const { server, stop } = createMinervaServer({ minerva, spacesRoot: root, nextAtRoot: true });
const port = Number(process.env.PORT) || 7375;
server.listen(port, "0.0.0.0", () => console.log(`[demo] http://devbox:${port}/next/ — Spaces in ${root}`));
for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => void stop().then(() => minerva.close(context)).finally(() => process.exit(0)));
