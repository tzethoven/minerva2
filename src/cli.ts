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
import { createModels, type Provider } from "@earendil-works/pi-ai";
import { amazonBedrockProvider } from "@earendil-works/pi-ai/providers/amazon-bedrock";
import { openrouterProvider } from "@earendil-works/pi-ai/providers/openrouter";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { parseArgs } from "node:util";

import { nodeEnvironmentFor } from "./environment.ts";
import { Minerva } from "./minerva.ts";
import { localSpaceFiles } from "./space-files.ts";
import { spaceIn } from "./spaces.ts";
import { sqliteStoreFor } from "./store.ts";

const providers: Record<string, () => Provider> = {
  "amazon-bedrock": amazonBedrockProvider,
  openrouter: openrouterProvider,
};

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { "request-id": { type: "string" } },
});
const [spaceName, message] = positionals;
if (!spaceName || !message) {
  console.error('usage: cli.ts <space> "<message>" [--request-id <id>]');
  process.exit(2);
}

const providerName = process.env.MINERVA_PROVIDER ?? "amazon-bedrock";
const provider = providers[providerName];
if (!provider) {
  console.error(`[minerva2] unknown MINERVA_PROVIDER "${providerName}": one of ${Object.keys(providers).join(", ")}`);
  process.exit(2);
}
const models = createModels();
models.setProvider(provider());

const space = spaceIn(process.env.MINERVA_SPACES_ROOT ?? `${homedir()}/spaces`, spaceName);
const requestId = values["request-id"] ?? randomUUID();
console.error(`[minerva2] ${space.name}, request ${requestId}`);

const minerva = new Minerva({
  models,
  model: { provider: providerName, modelId: process.env.MINERVA_MODEL ?? "eu.anthropic.claude-opus-5-5" },
  storeFor: sqliteStoreFor,
  environmentFor: nodeEnvironmentFor,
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
