/**
 * Minerva over Pi Durable: one Harness per Space, opened on first use.
 *
 * Everything that varies between production and a test arrives through the
 * constructor — the Models, the Model, and the three seams (docs/adr/0003) — so a
 * test is a different composition root (`test/support/child.ts`) rather than a
 * switch inside `src/`, as in v1 docs/adr/0015.
 *
 * docs/issues/0001 has one Conversation per Space: Pi Durable's root
 * Conversation. Several, with Titles and a sidebar, are docs/issues/0002.
 */

import type { Context } from "@earendil-works/chord/context";
import type { Models } from "@earendil-works/pi-ai";
import {
  AssistantEntry,
  type Conversation,
  type Extension,
  createRegistry,
  Harness,
  type HarnessSettings,
  type ModelRef,
  type Report,
  type SettledSubmissionRecord,
  type SubmissionId,
} from "@earendil-works/pi-durable";

import { SpaceTools, spaceBrief } from "./extensions.ts";
import type { EnvironmentFor, SpaceFilesFor, StoreFor } from "./seams.ts";
import type { Space } from "./spaces.ts";

export interface MinervaOptions {
  models: Models;
  /** Every Conversation runs on this, until Model tiers (docs/adr/0003). */
  model: ModelRef;
  storeFor: StoreFor;
  environmentFor: EnvironmentFor;
  filesFor: SpaceFilesFor;
  settings?: HarnessSettings;
  /**
   * Installed after Minerva's own, so a later one can replace or wrap a tool by
   * name. How a composition root adds behaviour without \`src/\` knowing why.
   */
  extensions?: Extension[];
  onReport?: (space: Space, report: Report) => void;
}

export interface Sent {
  submissionId: SubmissionId;
  settled: SettledSubmissionRecord;
  /** The answer's text, when the Turn settled with one. */
  answer?: string;
}

export class Minerva {
  readonly #options: MinervaOptions;
  readonly #harnesses = new Map<string, Promise<Harness>>();

  constructor(options: MinervaOptions) {
    this.#options = options;
  }

  /**
   * The Space's Harness, opened once and resumed at once.
   *
   * `resume()` is what makes a restart pick a Turn up: the last process's
   * unfinished tasks continue the moment the Space is first touched, whether or
   * not anyone sends anything.
   */
  harness(space: Space, context: Context): Promise<Harness> {
    let harness = this.#harnesses.get(space.dir);
    if (!harness) {
      harness = this.#open(space, context);
      this.#harnesses.set(space.dir, harness);
      harness.catch(() => this.#harnesses.delete(space.dir));
    }
    return harness;
  }

  async #open(space: Space, context: Context): Promise<Harness> {
    const { models, storeFor, environmentFor, filesFor, settings, extensions, onReport } = this.#options;
    const registry = createRegistry();
    registry.install(spaceBrief(space, filesFor(space)));
    registry.install(SpaceTools);
    for (const extension of extensions ?? []) registry.install(extension);
    const harness = await Harness.open(
      await storeFor(space, context),
      {
        models,
        registry,
        settings,
        env: environmentFor(space),
        identity: { attribution: null },
        onReport: (report) => onReport?.(space, report),
      },
      context,
    );
    harness.resume();
    return harness;
  }

  /** The Space's Conversation. */
  async conversation(space: Space, context: Context): Promise<Conversation> {
    const harness = await this.harness(space, context);
    return harness.root(context, { agent: { model: this.#options.model } });
  }

  /**
   * Send the owner's message and wait for the Turn to settle.
   *
   * `requestId` is the owner's message's identity across a restart: the same id
   * after a crash finds the same submission and waits for it, rather than asking
   * twice.
   */
  async send(space: Space, text: string, requestId: string, context: Context): Promise<Sent> {
    const conversation = await this.conversation(space, context);
    const submission = await conversation.submit({ type: "input", content: text, requestId }, context);
    const settled = await submission.wait(context);
    return { submissionId: submission.id, settled, answer: await answerText(conversation, settled, context) };
  }

  async close(context: Context): Promise<void> {
    const open = [...this.#harnesses.values()];
    this.#harnesses.clear();
    await Promise.allSettled(open.map(async (h) => (await h).close(context)));
  }
}

async function answerText(
  conversation: Conversation,
  settled: SettledSubmissionRecord,
  context: Context,
): Promise<string | undefined> {
  if (settled.status !== "done" || settled.type !== "input" || !settled.answer) return undefined;
  const entry = await conversation.commit((tx) => tx.entry(AssistantEntry, settled.answer!), context);
  const message = entry?.model?.[0];
  if (!message || message.role !== "assistant") return undefined;
  return message.content.flatMap((c) => (c.type === "text" ? [c.text] : [])).join("");
}
