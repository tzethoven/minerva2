/**
 * The production composition root, as a command: send one message to a Space and
 * print the answer as it streams.
 *
 *   node --experimental-strip-types src/cli.ts <space> "<message>" [--request-id <id>]
 *
 * Configuration is v1's: MINERVA_SPACES_ROOT, MINERVA_PROVIDER, MINERVA_MODEL, and
 * the provider's own credential in the environment (AWS_BEARER_TOKEN_BEDROCK,
 * OPENROUTER_API_KEY). Run it again with the same `--request-id` after a crash and
 * it waits for the same Turn rather than asking twice (docs/issues/0001).
 *
 * This is docs/issues/0001's entry point, not Minerva's: the server is
 * docs/issues/0002.
 */

import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { randomUUID } from "node:crypto";
import { parseArgs } from "node:util";

import { configFromEnv } from "./config.ts";
import { fencedEnvironmentFor } from "./fence.ts";
import { Minerva } from "./minerva.ts";
import { localSpaceFiles } from "./space-files.ts";
import { spaceIn } from "./spaces.ts";
import { sqliteStoreFor } from "./store.ts";

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { "request-id": { type: "string" } },
});
const [spaceName, message] = positionals;
if (!spaceName || !message) {
  console.error('usage: cli.ts <space> "<message>" [--request-id <id>]');
  process.exit(2);
}

let config;
try {
  config = configFromEnv();
} catch (error) {
  console.error(`[minerva2] ${error instanceof Error ? error.message : error}`);
  process.exit(2);
}
const space = spaceIn(config.spacesRoot, spaceName);
const requestId = values["request-id"] ?? randomUUID();
console.error(`[minerva2] ${space.name}, request ${requestId}`);

const minerva = new Minerva({
  models: config.models,
  model: config.model,
  storeFor: sqliteStoreFor,
  environmentFor: fencedEnvironmentFor(config.readRoot),
  serperApiKey: config.serperApiKey,
  filesFor: localSpaceFiles,
  onReport: (_space, report) => console.error(`[minerva2] ${report.kind}:`, report.error),
});

// Print the answer as it is committed: the length already printed, per attempt.
const conversation = await minerva.conversation(space, context);
const watch = await conversation.watch(context);
let printed = 0;
watch.start(async (call) => {
  if (call.kind !== "value") return;
  const live = call.value.docs["pi.live"] as
    | { generation?: { attempt: number; message?: { content?: { type: string; text?: string }[] } } }
    | undefined;
  const text = (live?.generation?.message?.content ?? []).flatMap((c) => (c.type === "text" && c.text ? [c.text] : [])).join("");
  if (text.length < printed) printed = 0; // a new attempt
  process.stdout.write(text.slice(printed));
  printed = text.length;
});

const sent = await minerva.send(space, message, requestId, context);
await watch.stop();
if (sent.answer !== undefined) process.stdout.write(sent.answer.slice(printed) + "\n");
else {
  const settled = sent.settled as { reason?: string; detail?: unknown };
  console.error(`[minerva2] the Turn ended without an answer: ${settled.reason ?? "unknown"}`, settled.detail ?? "");
  process.exitCode = 1;
}
await minerva.close(context);
