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
export interface ScriptOptions {
  contextWindow?: number;
  /** Every request the script answers, as the provider is sent it. Not Titles or summaries. */
  onRequest?: (context: TranscriptContext) => void;
  summary?: string;
}

/**
 * A Compaction's summary request (Pi Durable's, recognised by its opening `<conversation>`) is
 * answered outside the script too, by `summary`, for the same reason as a Title.
 */
export function scriptedModels(steps: Step[], tokensPerSecond?: number, title = "A scripted title", options: ScriptOptions = {}) {
  const faux = fauxProvider({
    tokensPerSecond,
    ...(options.contextWindow ? { models: [{ id: "faux-1", contextWindow: options.contextWindow }] } : {}),
  });
  const script = steps.map((step) =>
    "text" in step
      ? fauxAssistantMessage(fauxText(step.text))
      : fauxAssistantMessage(fauxToolCall(step.tool, step.args), { stopReason: "toolUse" }),
  );
  let next = 0;
  faux.setResponses(
    Array.from({ length: steps.length + 200 }, () => (context: TranscriptContext) => {
      // Recognised by its prompt (src/titles.ts, `titlePrompt`).
      const first = context.messages.find((m) => m.role === "user");
      const content = first?.content as string | { type: string; text?: string }[] | undefined;
      const text = typeof content === "string" ? content : (content?.find((b) => b.type === "text")?.text ?? "");
      if (text.startsWith("Name a Conversation in the ")) {
        return fauxAssistantMessage(fauxToolCall("title", { title }), { stopReason: "toolUse" });
      }
      if (text.startsWith("<conversation>\n")) return fauxAssistantMessage(fauxText(options.summary ?? "A scripted summary."));
      options.onRequest?.(context);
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
