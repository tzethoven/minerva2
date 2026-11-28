/**
 * A scripted Model, for tests: pi-ai's faux provider, driven from JSON.
 *
 * JSON because the kill tests run Minerva in a child process and hand it the
 * script through the environment — each process scripts its own Model, which is
 * what a restarted Minerva meeting a real provider again looks like.
 */

import { createModels, fauxAssistantMessage, fauxProvider, fauxText, fauxToolCall } from "@earendil-works/pi-ai";

export type Step = { text: string } | { tool: string; args: Parameters<typeof fauxToolCall>[1] };

export function scriptedModels(steps: Step[], tokensPerSecond?: number) {
  const faux = fauxProvider({ tokensPerSecond });
  faux.setResponses(
    steps.map((step) =>
      "text" in step
        ? fauxAssistantMessage(fauxText(step.text))
        : fauxAssistantMessage(fauxToolCall(step.tool, step.args), { stopReason: "toolUse" }),
    ),
  );
  const models = createModels();
  models.setProvider(faux.provider);
  const model = faux.getModel();
  return { models, model: { provider: model.provider, modelId: model.id }, faux };
}
