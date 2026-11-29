/**
 * docs/issues/0015: Skills as a prompt section, rebuilt every request, and a Module Minerva
 * writes in a Turn.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import type { TranscriptContext } from "@earendil-works/pi-ai";

import { fencedEnvironmentFor } from "../src/fence.ts";
import { Minerva } from "../src/minerva.ts";
import { BUNDLED_SKILLS_DIR, bundledSkills } from "../src/skills.ts";
import { localSpaceFiles } from "../src/space-files.ts";
import { spaceIn } from "../src/spaces.ts";
import { memoryStoreFor } from "../src/store.ts";
import { listModules } from "../src/v1/modules.ts";
import { scriptedModels } from "./support/faux.ts";
import { spacesRoot } from "./support/run.ts";

const promptOf = (request: TranscriptContext) =>
  request.messages
    .filter((m) => m.role === "system")
    .map((m) => JSON.stringify((m as { sections?: unknown }).sections ?? ""))
    .join("\n");

test("Minerva's own Skills are v1's, and the Module Skill is readable through the fence", () => {
  assert.deepEqual(bundledSkills().map((s) => s.name), ["grill-me", "handoff", "module"]);
});

test("Minerva writes a Module in a Turn: it is listed when the Turn settles, and the next request offers its MODULE.md", async () => {
  const root = spacesRoot("sport");
  const requests: TranscriptContext[] = [];
  const module = `${BUNDLED_SKILLS_DIR}/module/SKILL.md`;
  const scripted = scriptedModels(
    [
      { tool: "read", args: { path: module } },
      { tool: "write", args: { path: "modules/weights/module.js", content: "export function mount(el) { el.textContent = 'Weights'; }\n" } },
      { tool: "write", args: { path: "modules/weights/MODULE.md", content: "---\nname: Weights\ndescription: Log the weights lifted.\n---\n" } },
      { text: "Built the Weights Module." },
      { text: "It's in the sidebar." },
    ],
    undefined,
    "t",
    { onRequest: (request) => requests.push(request) },
  );
  const minerva = new Minerva({ models: scripted.models, model: scripted.model, storeFor: memoryStoreFor(), environmentFor: fencedEnvironmentFor(root), filesFor: localSpaceFiles });
  try {
    const space = spaceIn(root, "sport");
    const conversation = await minerva.create(space, context);
    await (await conversation.submit({ type: "input", content: "Make me a Module for weights", requestId: "a" }, context)).wait(context);
    const first = promptOf(requests[0]!);
    assert.match(first, /<available_skills>/);
    assert.match(first, /<name>module<\/name>/);
    assert.doesNotMatch(first, /Weights/);
    const read = (await minerva.entries(conversation, context)).find((e) => (e.model?.[0] as { toolName?: string })?.toolName === "read");
    assert.equal((read!.model![0] as { isError?: boolean }).isError, false, "the Module Skill reads through the fence");
    assert.match(JSON.stringify(read!.model), /Building a Module/);

    assert.deepEqual(listModules(space).map((m) => m.name), ["Weights"], "listed once the Turn settles");
    await (await conversation.submit({ type: "input", content: "Where is it?", requestId: "b" }, context)).wait(context);
    const later = promptOf(requests.at(-1)!);
    assert.match(later, /<name>Weights<\/name>/);
    assert.match(later, /<location>modules\/weights\/MODULE.md<\/location>/);
  } finally {
    await minerva.close(context);
  }
});
