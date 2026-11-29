/** The transcript and composer, from assistant-ui's primitives with Minerva's own styling. */

import {
  ActionBarPrimitive,
  AttachmentPrimitive,
  BranchPickerPrimitive,
  ComposerPrimitive,
  MessagePrimitive,
  type ToolCallMessagePartProps,
  ThreadPrimitive,
  useAuiState,
} from "@assistant-ui/react";
import { MarkdownTextPrimitive } from "@assistant-ui/react-markdown";
import { useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

import { askedNow } from "./convert.ts";
import { useMinerva } from "./runtime.tsx";

const Markdown = () => <MarkdownTextPrimitive remarkPlugins={[remarkGfm]} className="md" />;

type QuestionArgs = { question?: string; details?: string; options?: { label: string; description?: string }[] };
type QuestionResult = { details?: { status?: string; answer?: { label: string }; message?: string } };

/** A Question as a card: asked now, it can be answered; settled, it shows what was chosen. */
function QuestionCard({ toolCallId, args, result }: ToolCallMessagePartProps) {
  const { socket, live } = useMinerva();
  const [text, setText] = useState("");
  const a = (args ?? {}) as QuestionArgs;
  const asked = askedNow(live).has(toolCallId) && !result;
  const r = result as QuestionResult | undefined;
  const answer = (answer: Record<string, unknown>) => socket.send({ type: "answer", toolCallId, answer });
  return (
    <div className={`question ${asked ? "asked" : "settled"}`}>
      <div className="q-title">{a.question}</div>
      {a.details && <div className="q-details">{a.details}</div>}
      {asked ? (
        <>
          {(a.options ?? []).map((option, i) => (
            <button key={i} className="q-option" onClick={() => answer({ kind: "option", index: i + 1 })}>
              <span>{i + 1}. {option.label}</span>
              {option.description && <small>{option.description}</small>}
            </button>
          ))}
          <form
            className="q-text"
            onSubmit={(e) => {
              e.preventDefault();
              if (text.trim()) answer({ kind: "text", text });
            }}
          >
            <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Or type an answer" />
            <button type="button" onClick={() => answer({ kind: "dismiss" })}>Dismiss</button>
          </form>
        </>
      ) : (
        <div className="q-answer">
          {r?.details?.status === "answered" ? `→ ${r.details.answer?.label}` : (r?.details?.message ?? (result ? "Dismissed" : "Waiting…"))}
        </div>
      )}
    </div>
  );
}

function ToolCard({ toolName, args, result, isError, status }: ToolCallMessagePartProps) {
  const r = result as { text?: string } | undefined;
  const running = status?.type === "running" || !result;
  const summary = typeof args === "object" && args ? Object.values(args as Record<string, unknown>).find((v) => typeof v === "string") : undefined;
  return (
    <details className={`tool ${isError ? "failed" : ""}`}>
      <summary>
        <span className="tool-name">{toolName}</span> <span className="tool-arg">{String(summary ?? "").slice(0, 80)}</span>
        {running && <span className="spinner" />}
      </summary>
      <pre>{JSON.stringify(args, null, 2)}</pre>
      {r?.text && <pre className="tool-out">{r.text.slice(0, 4000)}</pre>}
    </details>
  );
}

function Attachment({ onOpen }: { onOpen: (path: string) => void }) {
  const id = useAuiState((s) => s.attachment.id);
  return (
    <AttachmentPrimitive.Root className="chip" onClick={() => onOpen(id)}>
      <AttachmentPrimitive.Name />
    </AttachmentPrimitive.Root>
  );
}

function ComposerAttachment() {
  return (
    <AttachmentPrimitive.Root className="chip">
      <AttachmentPrimitive.Name />
      <AttachmentPrimitive.Remove className="chip-x">×</AttachmentPrimitive.Remove>
    </AttachmentPrimitive.Root>
  );
}

/** The entries a drawn message is made of, so a search hit can find it (`data-entries`). */
function useEntries(): string {
  return useAuiState((s) => ((s.message.metadata?.custom as { entries?: number[] } | undefined)?.entries ?? []).join(" "));
}

function UserMessage({ onOpenFile }: { onOpenFile: (path: string) => void }) {
  return (
    <MessagePrimitive.Root className="msg user" data-entries={useEntries()}>
      <div className="bubble">
        <MessagePrimitive.Parts components={{ Text: Markdown, Image: UserImage }} />
        <div className="chips">
          <MessagePrimitive.Attachments components={{ Attachment: () => <Attachment onOpen={onOpenFile} /> }} />
        </div>
      </div>
      <div className="msg-bar">
        <BranchPicker />
        <ActionBarPrimitive.Root className="actions" hideWhenRunning autohide="not-last">
          <ActionBarPrimitive.Edit className="act">Edit</ActionBarPrimitive.Edit>
          <ActionBarPrimitive.Copy className="act">Copy</ActionBarPrimitive.Copy>
        </ActionBarPrimitive.Root>
      </div>
    </MessagePrimitive.Root>
  );
}

function UserImage() {
  const image = useAuiState((s) => (s.part as { image?: string }).image);
  return image ? <img className="user-img" src={image} alt="" /> : null;
}

function EditComposer() {
  return (
    <ComposerPrimitive.Root className="msg user editing">
      <ComposerPrimitive.Input className="edit-input" />
      <div className="edit-bar">
        <ComposerPrimitive.Cancel className="act">Cancel</ComposerPrimitive.Cancel>
        <ComposerPrimitive.Send className="act primary">Send as a new branch</ComposerPrimitive.Send>
      </div>
    </ComposerPrimitive.Root>
  );
}

function BranchPicker() {
  return (
    <BranchPickerPrimitive.Root hideWhenSingleBranch className="branches">
      <BranchPickerPrimitive.Previous className="act">‹</BranchPickerPrimitive.Previous>
      <BranchPickerPrimitive.Number />/<BranchPickerPrimitive.Count />
      <BranchPickerPrimitive.Next className="act">›</BranchPickerPrimitive.Next>
    </BranchPickerPrimitive.Root>
  );
}

function AssistantMessage() {
  return (
    <MessagePrimitive.Root className="msg assistant" data-entries={useEntries()}>
      <MessagePrimitive.Parts
        components={{
          Text: Markdown,
          Reasoning: ({ text }) => (
            <details className="thinking">
              <summary>Thinking</summary>
              <div>{text}</div>
            </details>
          ),
          tools: { by_name: { ask_user_question: QuestionCard }, Fallback: ToolCard },
        }}
      />
      <div className="msg-bar">
        <BranchPicker />
        <ActionBarPrimitive.Root className="actions" hideWhenRunning autohide="not-last">
          <ActionBarPrimitive.Copy className="act">Copy</ActionBarPrimitive.Copy>
          <ActionBarPrimitive.Reload className="act">Regenerate</ActionBarPrimitive.Reload>
        </ActionBarPrimitive.Root>
      </div>
    </MessagePrimitive.Root>
  );
}

/** A Compaction's divider; its summary, what the Model now sees instead, opens below it. */
function SystemMessage() {
  const summary = useAuiState((s) => (s.message.metadata?.custom as { summary?: string } | undefined)?.summary);
  return (
    <MessagePrimitive.Root className="msg system">
      {summary ? (
        <details className="compaction">
          <summary>
            <span>Earlier messages were summarised for the Model.</span>
            <span className="show">Show the summary</span>
          </summary>
          <div className="md compaction-summary">
            <ReactMarkdown remarkPlugins={[remarkGfm]}>{summary}</ReactMarkdown>
          </div>
        </details>
      ) : (
        <MessagePrimitive.Parts />
      )}
    </MessagePrimitive.Root>
  );
}

export function Thread({ onOpenFile }: { onOpenFile: (path: string) => void }) {
  return (
    <ThreadPrimitive.Root className="thread">
      <ThreadPrimitive.Viewport className="viewport">
        <ThreadPrimitive.Empty>
          <div className="empty">Ask Minerva anything. Paste or drop images and files.</div>
        </ThreadPrimitive.Empty>
        <ThreadPrimitive.Messages
          components={{ UserMessage: () => <UserMessage onOpenFile={onOpenFile} />, AssistantMessage, SystemMessage, EditComposer }}
        />
        <div className="spacer" />
      </ThreadPrimitive.Viewport>
      <ComposerPrimitive.Root className="composer">
        <ComposerPrimitive.AttachmentDropzone className="dropzone">
          <div className="chips">
            <ComposerPrimitive.Attachments components={{ Attachment: ComposerAttachment }} />
          </div>
          <div className="composer-row">
            <ComposerPrimitive.AddAttachment className="act attach" title="Attach a file">+</ComposerPrimitive.AddAttachment>
            <ComposerPrimitive.Input className="input" placeholder="Message Minerva" addAttachmentOnPaste autoFocus />
            <ThreadPrimitive.If running={false}>
              <ComposerPrimitive.Send className="act primary">Send</ComposerPrimitive.Send>
            </ThreadPrimitive.If>
            <ThreadPrimitive.If running>
              <ComposerPrimitive.Cancel className="act">Stop</ComposerPrimitive.Cancel>
            </ThreadPrimitive.If>
          </div>
        </ComposerPrimitive.AttachmentDropzone>
      </ComposerPrimitive.Root>
    </ThreadPrimitive.Root>
  );
}
