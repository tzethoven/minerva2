/**
 * Import v1's Conversations into v2 (docs/issues/0005), as a command.
 *
 *   node --experimental-strip-types src/import.ts [<spaces-root>]
 *
 * Every Space under the root (default: MINERVA_SPACES_ROOT), every session in its
 * `.sessions/`. Reads v1's files and changes none of them; safe to run again.
 *
 * **Never while a v2 server has the same Spaces open**: a Store has one writer
 * (docs/adr/0002). In a container, stop the server and run this in its place:
 *
 *   docker stop minerva2
 *   docker compose --env-file … run --rm minerva2 node --experimental-strip-types src/import.ts
 *   docker start minerva2
 *
 * Exits 1 if any session could not be imported; the line for it says which file
 * and why. A session skipped for having no message from the owner is not a failure.
 */

import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai";
import { homedir } from "node:os";
import { relative } from "node:path";

import { fencedEnvironmentFor } from "./fence.ts";
import { importSpace } from "./importer.ts";
import { Minerva } from "./minerva.ts";
import { localSpaceFiles } from "./space-files.ts";
import { listSpaces, spaceIn } from "./spaces.ts";
import { sqliteStoreFor } from "./store.ts";

const root = process.argv[2] ?? process.env.MINERVA_SPACES_ROOT ?? `${homedir()}/spaces`;
// The Model an imported Conversation will run on. The import itself asks no Model
// anything, so no provider and no credential are needed to run it.
const model = {
  provider: process.env.MINERVA_PROVIDER ?? "amazon-bedrock",
  modelId: process.env.MINERVA_MODEL ?? "eu.anthropic.claude-opus-5-5",
};

const minerva = new Minerva({
  models: createModels(),
  model,
  storeFor: sqliteStoreFor,
  environmentFor: fencedEnvironmentFor(root),
  filesFor: localSpaceFiles,
});

let failed = 0;
let imported = 0;
let already = 0;
const spaces = listSpaces(root);
if (spaces.length === 0) console.log(`[import] no Spaces under ${root}`);
for (const row of spaces) {
  const space = spaceIn(root, row.name);
  const outcomes = await importSpace(await minerva.harness(space, context), space, model, context);
  for (const outcome of outcomes) {
    const file = relative(space.dir, outcome.file);
    if (outcome.status === "imported") {
      imported += 1;
      console.log(`[import] ${space.name}: ${file} → Conversation ${outcome.conversation}, ${outcome.entries} entries${outcome.title ? `, "${outcome.title}"` : ""}`);
    } else if (outcome.status === "already") {
      already += 1;
    } else {
      if (outcome.reason !== "it has no message from the owner") failed += 1;
      console.log(`[import] ${space.name}: ${file} skipped: ${outcome.reason}`);
    }
  }
}
await minerva.close(context);
if (imported === 0 && already === 0 && failed === 0 && spaces.length > 0) {
  // Zero of everything reads like success, and is what an empty copy looks like.
  console.log(`[import] found no v1 sessions: no *.jsonl in ${spaces.map((s) => `${s.name}/.sessions`).join(", ")} under ${root}.`);
  process.exitCode = 1;
}
console.log(
  imported === 0 && already > 0
    ? `[import] nothing to import: all ${already} sessions were imported before.`
    : `[import] ${imported} imported, ${already} imported before, ${failed} could not be read.`,
);
if (failed > 0) process.exitCode = 1;
