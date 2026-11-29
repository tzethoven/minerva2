/**
 * A scripted Model, for tests: pi-ai's faux provider, driven from JSON.
 *
 * JSON because the kill tests run Minerva in a child process and hand it the
 * script through the environment — each process scripts its own Model, which is
 * what a restarted Minerva meeting a real provider again looks like.
 */

import { createModels, fauxAssistantMessage, fauxProvider, fauxText, fauxToolCall, type TranscriptContext } from "@earendil-works/pi-ai";

export type Step = { text: string } | { tool: string; args: Parameters<typeof fauxToolCall>[1] };

/**
 * A Title request (src/titles.ts) is answered by `title`, outside the script: it runs beside
 * the answer, in no fixed order with it, so it must not take the script's next step.
 */
export function scriptedModels(steps: Step[], tokensPerSecond?: number, title = "A scripted title") {
  const faux = fauxProvider({ tokensPerSecond });
  const script = steps.map((step) =>
    "text" in step
      ? fauxAssistantMessage(fauxText(step.text))
      : fauxAssistantMessage(fauxToolCall(step.tool, step.args), { stopReason: "toolUse" }),
  );
  let next = 0;
  faux.setResponses(
    Array.from({ length: steps.length + 50 }, () => (context: TranscriptContext) => {
      // Recognised by its prompt (src/titles.ts, `titlePrompt`).
      const first = context.messages.find((m) => m.role === "user");
      const text = typeof first?.content === "string" ? first.content : "";
      if (text.startsWith("Name a Conversation in the ")) {
        return fauxAssistantMessage(fauxToolCall("title", { title }), { stopReason: "toolUse" });
      }
      const step = script[next++];
      if (!step) throw new Error("The scripted Model has no step left");
      return step;
    }),
  );
  const models = createModels();
  models.setProvider(faux.provider);
  const model = faux.getModel();
  return { models, model: { provider: model.provider, modelId: model.id }, faux };
}
