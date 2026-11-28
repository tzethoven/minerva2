/**
 * Pasting into the composer keeps the structure (docs/issues/0055).
 *
 * The report was that pasting from Google Docs flattens headings, bullets,
 * nesting and bold into one run of prose. Nothing in Minerva was doing that:
 * there was **no `paste` handler in the frontend at all**, so the textarea took
 * the clipboard's `text/plain` flavor, and a Doc's `text/plain` is already flat.
 * The structure was on the clipboard the whole time, in `text/html`. So this is
 * not a repair — it is reading the flavor that was always there.
 *
 * **Why the HTML flavor is preferred, and only sometimes.** `text/html` is used
 * only when it carries structure — a list, a heading, a table, a quote, a link,
 * or more than one paragraph (`hasStructure` in `markdown.js`). Anything else is
 * left to the browser, which inserts `text/plain` exactly as it does today.
 *
 * **Why a code paste is exempt.** The owner's editor is Zed, which strips
 * formatting on copy and so offers `text/plain` only; it can never take the
 * converted path. The real exposure is a *browser* — GitHub's blob view, a
 * rendered code block in an answer — where every token is a coloured `<span>`
 * and some are `font-weight:bold`, so an emphasis rule would sprinkle `**`
 * through the code and a whitespace rule would eat its indentation. Two things
 * prevent that. A `<pre>` is deliberately not "structure", so a code-only paste
 * is never touched at all: the browser performs it, which is byte-identical by
 * construction and keeps the native undo stack. And where code sits inside a
 * page that *is* structured, monospace content is taken verbatim. **No worse
 * than today for a code paste** is the property, and it is asserted.
 *
 * **Why ⌘⇧V exists.** In a plain textarea "paste and match style" is not
 * distinguishable from an ordinary paste — the event is identical — so once this
 * handler intercepts `paste`, converted Markdown would be the *only* paste
 * available. The chord is recorded on `keydown` (the composer's own handler
 * calls `handleKeydown`, as it does for the completion popup) and read by the
 * `paste` handler immediately after. It is the pressure valve for the day the
 * converter reads a page wrong.
 *
 * The composer stays a plain textarea holding plain Markdown (`CONTEXT.md`).
 * Everything downstream depends on that — sending, Edit refilling it, the
 * renderer on the owner's own bubble, and what the Model reads — which is why a
 * contenteditable rich-text composer was rejected rather than tried.
 *
 * There is no ADR: nothing persists, nothing on the wire changes, and deleting
 * this file restores today's behaviour exactly. The reasoning lives here, as
 * docs/issues/0019, 0031 and 0035 did.
 */

import { hasStructure, htmlToMarkdown } from "./markdown.js";

/**
 * Put text in at the cursor.
 *
 * `insertText` respects the selection, keeps the browser's own undo stack and
 * fires `input` — so `autosize` and the completion popup's `refresh` run without
 * being called by hand. The fallback has to fire `input` itself, or the composer
 * stops growing and the popup stops noticing.
 */
function insertText(textarea, text) {
  const view = textarea.ownerDocument.defaultView;
  textarea.focus();
  if (
    typeof textarea.ownerDocument.execCommand === "function" &&
    textarea.ownerDocument.execCommand("insertText", false, text)
  ) {
    return;
  }
  textarea.setRangeText(text, textarea.selectionStart, textarea.selectionEnd, "end");
  textarea.dispatchEvent(new view.Event("input", { bubbles: true }));
}

/** Whether a keydown is "paste and match style". */
function isPlainPaste(event) {
  return event.shiftKey && (event.metaKey || event.ctrlKey) && String(event.key).toLowerCase() === "v";
}

/**
 * Convert what is pasted into the composer, where there is something to convert.
 *
 * @param options.textarea the composer
 * @param options.insert   how text goes in; only a test replaces it
 * @returns `{ handleKeydown }` — called from the composer's existing keydown
 *          handler. It never claims the key: all it does is remember the chord.
 */
export function createPaste({ textarea, insert = insertText }) {
  let plainWanted = false;

  textarea.addEventListener("paste", (event) => {
    const clipboard = event.clipboardData;
    const wanted = plainWanted;
    // One-shot: the chord applies to the paste it was pressed for and no other.
    plainWanted = false;
    if (!clipboard || wanted) return;

    const html = clipboard.getData("text/html") ?? "";
    if (html === "" || !hasStructure(html)) return;

    const markdown = htmlToMarkdown(html);
    // Nothing recovered means the page was all navigation and hidden panels.
    // Leaving the event alone is then better than inserting an empty string.
    if (markdown === "") return;

    event.preventDefault();
    insert(textarea, markdown);
  });

  return {
    handleKeydown(event) {
      plainWanted = isPlainPaste(event);
    },
  };
}
