/**
 * Configuration from the environment, v1's names (v1 `compose.yml`).
 *
 * Credentials are never read here: each provider reads its own from the
 * environment (AWS_BEARER_TOKEN_BEDROCK, OPENROUTER_API_KEY), as in v1.
 */

import { createModels, type Models, type Provider } from "@earendil-works/pi-ai";
import { amazonBedrockProvider } from "@earendil-works/pi-ai/providers/amazon-bedrock";
import { openrouterProvider } from "@earendil-works/pi-ai/providers/openrouter";
import type { ModelRef } from "@earendil-works/pi-durable";
import { homedir } from "node:os";

const providers: Record<string, () => Provider> = {
  "amazon-bedrock": amazonBedrockProvider,
  openrouter: openrouterProvider,
};

export interface Config {
  spacesRoot: string;
  /** How far a Conversation may read (v1 docs/adr/0012). Default: the Spaces root. */
  readRoot: string;
  serperApiKey?: string;
  host: string;
  port: number;
  models: Models;
  model: ModelRef;
}

/** The configuration, or a sentence saying what to fix. */
export function configFromEnv(env: NodeJS.ProcessEnv = process.env): Config {
  const providerName = env.MINERVA_PROVIDER ?? "amazon-bedrock";
  const provider = providers[providerName];
  if (!provider) {
    throw new Error(`unknown MINERVA_PROVIDER "${providerName}": one of ${Object.keys(providers).join(", ")}`);
  }
  const models = createModels();
  models.setProvider(provider());
  const spacesRoot = env.MINERVA_SPACES_ROOT ?? `${homedir()}/spaces`;
  return {
    spacesRoot,
    readRoot: env.MINERVA_READ_ROOT ?? spacesRoot,
    serperApiKey: env.SERPER_API_KEY || undefined,
    host: env.MINERVA_HOST ?? "127.0.0.1",
    // v1 listens on 7373; v2 beside it on the next port (docs/issues/0006).
    port: Number(env.MINERVA_PORT ?? "7374"),
    models,
    model: { provider: providerName, modelId: env.MINERVA_MODEL ?? "eu.anthropic.claude-opus-5-5" },
  };
}
