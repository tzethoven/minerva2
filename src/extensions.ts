/**
 * What a Conversation in a Space runs with: the Space Brief and its tools.
 *
 * Built per Space, because the registry is per Harness and a Harness is per Space
 * (docs/adr/0002). Nothing here is read from the Space except `AGENTS.md`, and
 * that as text: a Space contributes instructions, never code (v1 docs/adr/0009).
 */

import { defineExtension, section } from "@earendil-works/pi-durable";
import { createReadTool, createWriteTool } from "@earendil-works/pi-durable/tools";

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
 * The tools a Conversation has for docs/issues/0001: `read` and `write`.
 *
 * `write` is not replay-safe in Pi Durable, which is what the kill test relies on:
 * a `write` cut off by a crash is reported to the Model as interrupted, never
 * rerun. `edit`, `bash`, the fence and the web tools are docs/issues/0003.
 */
export const SpaceTools = defineExtension({
  name: "minerva.space-tools",
  tools: [createReadTool(), createWriteTool()],
});
