/**
 * Compaction and the Context figure (docs/issues/0013).
 *
 * **Compaction is Pi Durable's.** It compacts by itself, in the background, with its default
 * thresholds, which are pi's and so v1's: keep 16,384 tokens free for the answer, keep about
 * 20,000 of recent context verbatim, and start compacting in the background 32,768 tokens
 * before that. The owner can also ask for one; this file holds what that summary is asked for.
 *
 * **The Context figure** is how much of the Model's window the last request filled, as the
 * provider reported it: the usage of the newest answer after the latest Compaction. v1's
 * rules (its `src/context.ts`, docs/adr/0025 there): no answer yet, or none since the latest
 * Compaction, or no known window, is no figure, not a zero. Nothing is estimated, so the
 * figure moves once per answer and never shows tokens nobody was sent.
 */

import type { ContextView, CompactionPolicy } from "@earendil-works/pi-durable";
import { DEFAULT_COMPACTION_POLICY } from "@earendil-works/pi-durable";

/**
 * What a Compaction the owner asks for summarises toward: v1's text, shaped like a Handoff.
 * Pi Durable's automatic ones use its own prompt, as pi's did in v1.
 */
export const COMPACTION_INSTRUCTIONS = `Summarise this conversation the way you would hand it over to someone taking it on tomorrow, who has none of it in their head.

Keep, in this order:

- What was decided, and why it was decided that way.
- What is still open, and what would settle it.
- What was considered and rejected, with the reason, so it is not proposed again.
- Where things are: files, paths and names that were worked on or agreed.
- What was about to happen next.

Leave out:

- The back and forth. Keep the conclusions and the reasons, not the route to them.
- Anything already written down elsewhere in this workspace — refer to it by path instead of copying it.
- Pleasantries, restatements, and tool output that has served its purpose.
- Anything sensitive: keys, passwords, tokens, and personal details that the work does not depend on.

Where something was inferred rather than stated, say so. Prefer being terse and specific over being complete.`;

type Usage = { input?: number; output?: number; cacheRead?: number; cacheWrite?: number; totalTokens?: number };

/** pi's `calculateContextTokens`: what one request and its answer took of the window. */
export function tokensOf(usage: Usage | undefined): number {
  if (!usage) return 0;
  return usage.totalTokens || (usage.input ?? 0) + (usage.output ?? 0) + (usage.cacheRead ?? 0) + (usage.cacheWrite ?? 0);
}

export interface ContextFigure {
  /** Tokens the last request and its answer took, as the provider reported them. */
  tokens: number;
  window: number;
  /** Whole percent of `window`, at most 100. */
  percent: number;
  /** Where Pi Durable starts compacting in the background, and where a request waits for it. */
  background: number;
  blocking: number;
}

/** The figure for a Conversation's current context, or `undefined` when there is no honest one. */
export function contextFigure(view: ContextView, window: number | undefined, policy: CompactionPolicy = DEFAULT_COMPACTION_POLICY): ContextFigure | undefined {
  if (!window || !(window > 0)) return undefined;
  const after = (view.head?.id as number | undefined) ?? Number.NEGATIVE_INFINITY;
  let tokens = 0;
  for (let i = view.entries.length - 1; i >= 0 && tokens === 0; i--) {
    if ((view.entries[i]!.id as number) <= after) continue;
    const answer = view.contributions[i]!.findLast((m) => m.role === "assistant" && tokensOf((m as { usage?: Usage }).usage) > 0);
    if (answer) tokens = tokensOf((answer as { usage?: Usage }).usage);
  }
  if (tokens === 0) return undefined;
  const blocking = Math.max(0, window - policy.reserveTokens);
  return {
    tokens,
    window,
    percent: Math.min(100, Math.round((tokens / window) * 100)),
    background: policy.backgroundTokens > 0 ? Math.max(0, blocking - policy.backgroundTokens) : blocking,
    blocking,
  };
}
