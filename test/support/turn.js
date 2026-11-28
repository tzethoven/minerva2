/**
 * Assistant-message frames, as a Model's stream actually emits them.
 *
 * The renderer draws a live block from `partial` — the whole `AssistantMessage`
 * as it stands — rather than from `delta` (docs/adr/0017), so a fixture that
 * omits `partial` is a fixture that tests nothing real. This builds both: the
 * delta a provider sends and the accumulation it sends with it, from one source
 * of truth.
 *
 * Every method returns the `message_update` (or `message_start` / `message_end`)
 * event the server would forward, ready for `renderer.handleEvent`. Frames are
 * snapshots: holding one and applying it twice is exactly what a duplicated
 * socket does, and it must stay the same frame.
 */
export function turn() {
  /** The message being accumulated, in `contentIndex` order. */
  const content = [];

  const message = () => ({
    role: "assistant",
    content: content.map((block) => ({ ...block })),
    api: "openai-completions",
    provider: "stub",
    model: "stub-model",
    usage: {},
    stopReason: "stop",
    timestamp: 0,
  });

  const update = (assistantMessageEvent) => ({
    type: "message_update",
    message: message(),
    assistantMessageEvent: { ...assistantMessageEvent, partial: message() },
  });

  return {
    messageStart: () => ({ type: "message_start", message: message() }),
    messageEnd: () => ({ type: "message_end", message: message() }),

    textStart(index) {
      content[index] = { type: "text", text: "" };
      return update({ type: "text_start", contentIndex: index });
    },
    textDelta(index, delta) {
      content[index] ??= { type: "text", text: "" };
      content[index].text += delta;
      return update({ type: "text_delta", contentIndex: index, delta });
    },
    textEnd(index) {
      return update({ type: "text_end", contentIndex: index, content: content[index].text });
    },

    thinkingStart(index) {
      content[index] = { type: "thinking", thinking: "" };
      return update({ type: "thinking_start", contentIndex: index });
    },
    thinkingDelta(index, delta) {
      content[index] ??= { type: "thinking", thinking: "" };
      content[index].thinking += delta;
      return update({ type: "thinking_delta", contentIndex: index, delta });
    },
    thinkingEnd(index) {
      return update({
        type: "thinking_end",
        contentIndex: index,
        content: content[index].thinking,
      });
    },
  };
}
