/**
 * What a Conversation in a Space runs with: the Space Brief and its tools.
 *
 * Built per Space, because the registry is per Harness and a Harness is per Space
 * (docs/adr/0002). Nothing here is read from the Space except `AGENTS.md`, and
 * that as text: a Space contributes instructions, never code (v1 docs/adr/0009).
 */

import { defineExtension, section } from "@earendil-works/pi-durable";
import { createBashTool, createEditTool, createReadTool, createWriteTool } from "@earendil-works/pi-durable/tools";

import { sayingRefusals } from "./fence.ts";
import type { SpaceFiles } from "./seams.ts";
import type { Space } from "./spaces.ts";

/** The Space Brief, read fresh before every request so an edited `AGENTS.md` is live on the next one. */
export function spaceBrief(space: Space, files: SpaceFiles) {
  return defineExtension({
    name: "minerva.space-brief",
    sections: [
      section("space", () => `You are Minerva, working in the Space "${space.name}".`, { tag: false }),
      section("space_brief", async () => (await files.readText("AGENTS.md"))?.trim() || undefined),
    ],
  });
}

/**
 * The tools a Conversation has: Pi Durable's `read` (in `ReadTool`), `write`, `edit` and `bash`.
 *
 * They are unfenced here and fenced by where they run: every one of them reaches
 * files only through the Execution Environment, which is `src/fence.ts`. `bash`
 * is outside the fence by decision (v1 docs/adr/0012) and runs in the Space.
 *
 * `write`, `edit` and `bash` are not replay-safe, which is what makes a call a
 * crash cut off reported to the Model as interrupted rather than run twice
 * (docs/issues/0001).
 */
export const SpaceTools = defineExtension({
  name: "minerva.space-tools",
  tools: [createWriteTool(), createEditTool(), createBashTool()].map(sayingRefusals),
});

/** `read`, on its own, so an Errand can have it without `write`, `edit` or `bash` (src/errands.ts). */
export const ReadTool = defineExtension({
  name: "minerva.read",
  tools: [createReadTool()].map(sayingRefusals),
});
