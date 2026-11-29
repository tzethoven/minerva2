/**
 * Titles: the short phrase naming a Conversation (v1 `src/titles.ts`, v1 docs/adr/0023).
 *
 * Written once, by Minerva, from the owner's first message, while the first answer is still
 * being written. After that only the owner changes it. One Title per family: it lives on the
 * family's root (`minerva.conversation`), so every Branch shows the same name.
 *
 * **Its own request, not a Conversation.** v1 built an in-memory session to keep a Title from
 * becoming a phantom sidebar row. v2 asks the Model directly through pi-ai, with one tool and
 * no Store, so there is nothing to hide. It runs on the Conversation's Model until Model
 * tiers (docs/adr/0003) give it a cheaper one.
 *
 * Every failure is `undefined` and a log line: nobody asked for a Title, the first message
 * works as a label, and the next message tries again.
 */

import type { Models } from "@earendil-works/pi-ai";
import type { ModelRef } from "@earendil-works/pi-durable";

export const TITLE_TOOL_NAME = "title";
export const TITLE_LIMIT = 80;
const TITLE_TIMEOUT_MS = 30_000;

/** v1's prompt, unchanged. */
export function titlePrompt(space: string, firstMessage: string): string {
  return [
    `Name a Conversation in the ${space} Space.`,
    "",
    `Call \`${TITLE_TOOL_NAME}\` with a short phrase that says what this Conversation is`,
    "about, so its owner can pick it out of a list of similar ones. Under six words. No",
    "quotation marks and no trailing punctuation. Do not answer the message, do not act",
    `on it, and do not say anything in reply: calling \`${TITLE_TOOL_NAME}\` is the only`,
    "thing to do here.",
    "",
    "## The message that opened it",
    "",
    firstMessage,
  ].join("\n");
}

/** A Model's Title as stored: one line, no wrapping quotes, no trailing punctuation, capped. */
export function normaliseTitle(raw: string): string {
  let title = raw.replace(/\s+/g, " ").trim();
  const quoted = /^["'“”‘’](.*)["'“”‘’]$/.exec(title);
  if (quoted?.[1]) title = quoted[1].trim();
  title = title.replace(/[.,;:!]+$/, "").trim();
  return title.length > TITLE_LIMIT ? title.slice(0, TITLE_LIMIT).trim() : title;
}

/** A Title the owner typed: collapsed and capped, and otherwise exactly theirs. */
export function ownerTitle(raw: string): string {
  const title = raw.replace(/\s+/g, " ").trim();
  return title.length > TITLE_LIMIT ? title.slice(0, TITLE_LIMIT).trim() : title;
}

export async function titleFor(models: Models, ref: ModelRef, space: string, firstMessage: string): Promise<string | undefined> {
  const message = firstMessage.replace(/\s+/g, " ").trim().slice(0, 4000);
  if (!message) return undefined;
  const model = models.getModel(ref.provider, ref.modelId);
  if (!model) return undefined;
  const signal = AbortSignal.timeout(TITLE_TIMEOUT_MS);
  try {
    const reply = await models.completeSimple(
      model,
      {
        messages: [{ role: "user", content: titlePrompt(space, message), timestamp: Date.now() }],
        tools: [
          {
            name: TITLE_TOOL_NAME,
            description: "Name this conversation with a short phrase. Under six words, no quotation marks and no trailing punctuation.",
            parameters: { type: "object", properties: { title: { type: "string" } }, required: ["title"], additionalProperties: false },
          },
        ],
      },
      { signal },
    );
    for (const block of reply.content) {
      if (block.type === "toolCall" && block.name === TITLE_TOOL_NAME) {
        const title = normaliseTitle(String((block.arguments as { title?: unknown }).title ?? ""));
        if (title) return title;
      }
    }
    console.warn(`[minerva2] ${space}: the Model answered without naming the Conversation`);
  } catch (error) {
    console.warn(`[minerva2] ${space}: naming a Conversation failed: ${error instanceof Error ? error.message : String(error)}`);
  }
  return undefined;
}
