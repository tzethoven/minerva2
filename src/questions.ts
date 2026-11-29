/**
 * Questions (docs/issues/0004): something Minerva asks the owner in the middle of
 * its own work, pausing until it is answered or dismissed (`CONTEXT.md`).
 *
 * v1's shapes are kept exactly — the tool's name, parameters and description, the
 * `PendingQuestion` the Shell draws a card from, the `QuestionAnswer` it sends back,
 * and the `QuestionResult` history redraws an answered card from — so v1's Shell
 * draws a v2 Question as it drew a v1 one. What is new is where the wait lives.
 *
 * In v1 it was a promise in the process. A restart lost it, and v1 then had to
 * *repair* the Conversation: close the Question as unanswered and append a result
 * nobody gave (v1 `repairAbandonedQuestions`). Here the tool **parks**: it returns a
 * sleep on a signal instead of a result, and Pi Durable stores the park. The call
 * then holds no process at all, so a restart has nothing to lose — the Question is
 * still asked when the server comes back, a device that attaches is shown it, and
 * whichever device answers first delivers the signal that wakes the call.
 *
 * So there is nothing here that repairs a Question, because none is left abandoned.
 *
 * Properties carried over from v1 (v1 docs/adr/0007):
 *
 *  - **A Question belongs to the Conversation**, not to a socket. Any device may
 *    answer; the first answer wins, because a signal key takes one value and a
 *    second delivery is a `duplicate`.
 *  - **It waits indefinitely.** No deadline: the park has signals and no `until`.
 *  - **Stop cancels it.** Aborting the Conversation aborts the parked call, which
 *    Pi Durable ends with an error result of its own; `questionDetails` below turns
 *    that into v1's `cancelled` card rather than a card that cannot be drawn.
 */

import { defineExtension, defineSignal, defineTool } from "@earendil-works/pi-durable";
import { arr, num, obj, oneOf, opt, str } from "@earendil-works/pi-schema";

export const QUESTION_TOOL_NAME = "ask_user_question";

export type QuestionOption = { label: string; value: string; description?: string };

/** A Question waiting for the owner, as v1's Shell draws it. */
export interface PendingQuestion {
  /** The tool call's id. An answer is matched to its Question by this. */
  toolCallId: string;
  question: string;
  details?: string;
  /** Empty means a free-text Question. */
  options: QuestionOption[];
}

/** What a device sends back. `option` counts from 1, as the card shows them. */
export type QuestionAnswer = { kind: "option"; index: number } | { kind: "text"; text: string } | { kind: "dismiss" };

/** How a Question ended: the tool result's `details`, which history redraws the card from. */
export type QuestionResult = {
  status: "answered" | "cancelled";
  question: string;
  details?: string;
  options: QuestionOption[];
  answer?: { type: "option" | "text"; label: string; value: string; index?: number };
  message?: string;
};

/**
 * The owner's answer, as a signal on the parked call.
 *
 * One shape for all three kinds rather than a union, so Pi Durable's validation is a
 * closed object; `toQuestionAnswer` is what decides an answer is well-formed.
 */
export const Answered = defineSignal({
  name: "minerva.question.answered",
  version: 1,
  schema: obj({ kind: oneOf(["option", "text", "dismiss"]), index: opt(num()), text: opt(str()) }),
});
export const ANSWER_KEY = "answer";

const DISMISSED = "The owner dismissed the question without answering it.";
const STOPPED = "The owner stopped Minerva before this question was answered.";

type QuestionArgs = { question: string; details?: string; options?: { label: string; value?: string; description?: string }[] };

function normaliseOptions(options: QuestionArgs["options"]): QuestionOption[] {
  return (options ?? [])
    .map((option) => ({
      label: option.label.trim(),
      value: option.value?.trim() || option.label.trim(),
      description: option.description?.trim() || undefined,
    }))
    .filter((option) => option.label.length > 0);
}

export function pendingQuestion(toolCallId: string, args: unknown): PendingQuestion {
  const a = (args ?? {}) as Partial<QuestionArgs>;
  return {
    toolCallId,
    question: typeof a.question === "string" ? a.question : "(question)",
    details: typeof a.details === "string" ? a.details.trim() || undefined : undefined,
    options: Array.isArray(a.options) ? normaliseOptions(a.options) : [],
  };
}

/** A device's answer, or `undefined` when it is not one — v1's validator. */
export function toQuestionAnswer(answer: { kind?: string; index?: number; text?: string } | undefined): QuestionAnswer | undefined {
  if (!answer) return undefined;
  if (answer.kind === "dismiss") return { kind: "dismiss" };
  if (answer.kind === "option" && Number.isInteger(answer.index)) return { kind: "option", index: answer.index! };
  if (answer.kind === "text" && typeof answer.text === "string") return { kind: "text", text: answer.text };
  return undefined;
}

/** The tool result the Model and the transcript both read, as v1 wrote it. */
export function toResult(question: PendingQuestion, answer: QuestionAnswer): { text: string; details: QuestionResult } {
  const base = { question: question.question, details: question.details, options: question.options };
  if (answer.kind === "option") {
    const option = question.options[answer.index - 1];
    if (option) {
      return {
        text: `The owner chose: ${answer.index}. ${option.label}`,
        details: { ...base, status: "answered", answer: { type: "option", label: option.label, value: option.value, index: answer.index } },
      };
    }
  } else if (answer.kind === "text") {
    const text = answer.text.trim();
    return {
      text: text ? `The owner answered: ${text}` : "The owner submitted an empty answer.",
      details: { ...base, status: "answered", answer: { type: "text", label: text, value: text } },
    };
  }
  return { text: DISMISSED, details: { ...base, status: "cancelled", message: DISMISSED } };
}

/**
 * The `details` a Question's result is drawn from, whichever way it ended.
 *
 * The tool writes them when it is answered. A Question that was **stopped** is
 * ended by Pi Durable, with an error result and no details, and v1's Shell cannot
 * draw a card from nothing — so this says what v1 said for it: cancelled.
 */
export function questionDetails(toolCallId: string, args: unknown, result: { details?: unknown; isError?: boolean }): QuestionResult {
  const details = result.details as QuestionResult | undefined;
  if (details && typeof details === "object" && "status" in details) return details;
  const question = pendingQuestion(toolCallId, args);
  return { question: question.question, details: question.details, options: question.options, status: "cancelled", message: STOPPED };
}

const questionTool = defineTool({
  name: QUESTION_TOOL_NAME,
  description:
    "Ask the owner a single question and pause until they answer. Use this when requirements " +
    "are ambiguous, a preference is needed, a decision would materially affect what you do, or " +
    "you need confirmation before acting. Prefer asking over guessing. The owner may also " +
    "ignore the question and steer you instead. Ask exactly one question per call; make several " +
    'calls for several questions. Offer options when the sensible answers are known, and put a ' +
    'recommendation first with "(Recommended)" appended. The owner can always answer freely ' +
    "instead of picking an option, and can dismiss the question.",
  parameters: obj({
    question: str({ description: "The single question to ask the owner. Ask exactly one question per call." }),
    details: opt(str({ description: "Optional extra context, shown under the question." })),
    options: opt(
      arr(
        obj({
          label: str({ description: 'Display label. If you recommend an option, place it first and append "(Recommended)".' }),
          value: opt(str({ description: "Machine-readable value. Defaults to the label." })),
          description: opt(str({ description: "Optional extra detail shown below the option." })),
        }),
        {
          description:
            "Optional answers to offer. Omit for a free-text question. The owner can always answer freely instead of choosing one of these.",
        },
      ),
    ),
  }),
  // Nothing outside the transcript happens, so a call cut off before it parked is
  // simply asked again.
  replay: "safe",
  // One Question at a time, in the order asked, as v1's queue did: parallel
  // Questions would be two cards competing for one place on screen.
  executionMode: "sequential",
  async execute(args, api, context) {
    const answered = await api.readSignal(Answered, ANSWER_KEY, context);
    if (answered?.kind === "value") {
      const question = pendingQuestion(api.callId, args);
      const answer = toQuestionAnswer(answered.value) ?? { kind: "dismiss" };
      const { text, details } = toResult(question, answer);
      return { output: [{ type: "text", text }], details };
    }
    // Fresh: ask, and hold no process until someone answers.
    return { kind: "sleep", signals: [Answered.key(ANSWER_KEY)] };
  },
});

export const Questions = defineExtension({ name: "minerva.questions", tools: [questionTool] });

