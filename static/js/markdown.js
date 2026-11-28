/**
 * Markdown, both directions.
 *
 * `renderMarkdown` is a deliberately small, escape-first renderer: its input is
 * model output, so it is escaped before any markup is introduced and no raw HTML
 * is ever passed through. Odysseus's own renderer is 1090 lines and carries
 * KaTeX, Mermaid and its own attachment handling; none of that is needed yet.
 *
 * `htmlToMarkdown` goes the other way, for **owner input**: the clipboard's
 * `text/html` flavor, on its way into the composer (docs/issues/0055). It lives
 * here rather than beside the paste handler because the two directions have to
 * agree about the same quirks — that a table needs its `|---|` divider row, that
 * the renderer knows one level of list, which inline markers exist at all — so
 * this file is the one place that knows how Markdown and HTML correspond, and a
 * change to one direction sees the other. The event, the flavor choice and the
 * way out of it are `paste.js`'s.
 *
 * `renderMarkdown` takes a whole, finished source. `renderStreamingMarkdown`
 * takes a source that is still arriving: it completes the half-written tail
 * first, then hands the result to the same renderer. Nothing about streaming
 * introduces a second path to the DOM — the escaping is the same escaping,
 * because only the *source text* is ever adjusted (docs/issues/0022).
 */

const escapeMap = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

export function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (character) => escapeMap[character]);
}

function renderInline(text) {
  return escapeHtml(text)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*\*([^*]+)\*\*\*/g, "<strong><em>$1</em></strong>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[\s(])\*([^*\n]+)\*/g, "$1<em>$2</em>")
    .replace(/~~([^~]+)~~/g, "<del>$1</del>")
    // Only http(s) links: no javascript: or data: URLs reach an href.
    .replace(
      /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
      '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>',
    );
}

/**
 * Split `| a | b |` into trimmed cells.
 *
 * Lifted from Odysseus's `markdown/tableRow.js`, with escaped pipes added: only
 * the outer pipes are optional, every interior cell is kept — filtering empties
 * silently collapsed `| a |  | c |` to two columns and misaligned it with the
 * header — and a `\|` inside a cell is content, not a boundary.
 */
export function splitTableRow(row) {
  return String(row)
    .replace(/^\s*\|/, "")
    .replace(/\|\s*$/, "")
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim().replace(/\\\|/g, "|"));
}

/** A `|---|:--:|` row: what makes the line above it a table header. */
function isTableDivider(line) {
  return (
    line !== undefined && line.includes("|") && /^[\s|:-]+$/.test(line) && line.includes("-")
  );
}

export function renderMarkdown(source) {
  const lines = String(source).split("\n");
  const out = [];
  let listType = null;
  let inCode = false;
  let codeLines = [];

  const closeList = () => {
    if (listType) {
      out.push(`</${listType}>`);
      listType = null;
    }
  };

  // A paragraph is the lines of one *block*, not one line: a source hard-wrapped
  // at 80 columns is one paragraph the pane reflows, and `**bold` on one line
  // closing on the next is emphasis rather than two lines of literal asterisks.
  // A blank line, or any line that starts a block of its own, ends it. This is
  // CommonMark's soft break: the newline is a space.
  let paragraph = [];
  let quote = [];
  const closeParagraph = () => {
    if (paragraph.length) {
      out.push(`<p>${renderInline(paragraph.join(" "))}</p>`);
      paragraph = [];
    }
    if (quote.length) {
      out.push(`<blockquote>${renderInline(quote.join(" "))}</blockquote>`);
      quote = [];
    }
  };

  const openList = (type) => {
    if (listType !== type) {
      closeList();
      out.push(`<${type}>`);
      listType = type;
    }
  };

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const fence = line.match(/^\s*```(\w*)\s*$/);
    if (fence) {
      closeParagraph();
      if (inCode) {
        out.push(`<pre><code>${escapeHtml(codeLines.join("\n"))}</code></pre>`);
        codeLines = [];
        inCode = false;
      } else {
        closeList();
        inCode = true;
      }
      continue;
    }
    if (inCode) {
      codeLines.push(line);
      continue;
    }

    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      closeList();
      closeParagraph();
      const level = heading[1].length;
      out.push(`<h${level}>${renderInline(heading[2])}</h${level}>`);
      continue;
    }

    // A table is a header row followed by a divider; without the divider the
    // pipes are just text. Rows run until a line with no pipe in it.
    if (line.includes("|") && isTableDivider(lines[index + 1])) {
      closeList();
      closeParagraph();
      const header = splitTableRow(line);
      const rows = [];
      let cursor = index + 2;
      while (cursor < lines.length && lines[cursor].includes("|")) {
        rows.push(splitTableRow(lines[cursor]));
        cursor += 1;
      }
      index = cursor - 1;
      const cells = (row, tag) =>
        header
          .map((_, column) => `<${tag}>${renderInline(row[column] ?? "")}</${tag}>`)
          .join("");
      out.push(
        "<table><thead><tr>" +
          cells(header, "th") +
          "</tr></thead><tbody>" +
          rows.map((row) => `<tr>${cells(row, "td")}</tr>`).join("") +
          "</tbody></table>",
      );
      continue;
    }

    const bullet = line.match(/^\s*[-*+]\s+(.*)$/);
    if (bullet) {
      closeParagraph();
      openList("ul");
      out.push(`<li>${renderInline(bullet[1])}</li>`);
      continue;
    }

    const numbered = line.match(/^\s*\d+[.)]\s+(.*)$/);
    if (numbered) {
      closeParagraph();
      openList("ol");
      out.push(`<li>${renderInline(numbered[1])}</li>`);
      continue;
    }

    const quoted = line.match(/^>\s?(.*)$/);
    if (quoted) {
      closeList();
      // One quote, not one per line: a multi-line quote is one block of prose the
      // pane reflows. A bare `>` inside is a paragraph separator in the source;
      // it joins like any other soft break, which is what a space buys.
      if (quoted[1].trim()) quote.push(quoted[1].trim());
      continue;
    }

    if (/^\s*(---+|\*\*\*+|___+)\s*$/.test(line)) {
      closeList();
      closeParagraph();
      out.push("<hr>");
      continue;
    }

    if (line.trim() === "") {
      closeList();
      closeParagraph();
      continue;
    }

    closeList();
    // A plain line cannot continue a quote, so one that follows a `>` line closes
    // it — otherwise prose between two quotes merged them into one.
    if (quote.length) closeParagraph();
    paragraph.push(line.trim());
  }

  if (inCode) out.push(`<pre><code>${escapeHtml(codeLines.join("\n"))}</code></pre>`);
  closeParagraph();
  closeList();
  return out.join("\n");
}

// ── Streaming ────────────────────────────────────────────────────────────────
//
// A block arriving token by token is asked to look like what it will become,
// not like its own source. Three rules, and they are rules rather than a
// heuristic because "one defined appearance" is the property being bought:
//
//   1. Markup with no content yet is not shown. A line that is so far only a
//      marker — `#`, `-`, `1.`, `>`, ```` ```py ````, `|` — is held back, and so
//      is an emphasis run with nothing after it. There is nothing to draw and
//      the shape is not yet known.
//   2. An unterminated construct is closed speculatively, so it appears in its
//      final shape immediately and never repaints: an open code fence gets its
//      closer, `**bold` becomes bold as it is typed, an open `` ` `` closes.
//   3. Where the shape genuinely cannot be guessed, the text waits. A trailing
//      run of `|` lines with no divider yet is held back for exactly that
//      reason: rendering it would show literal pipes and then repaint as a
//      table. The cost is that a prose line containing a pipe appears only when
//      the next newline lands.
//
// Nothing here is skipped on the settled text: `renderMarkdown` still gets the
// real source when the block closes, so what streaming showed and what history
// shows are the same string through the same renderer.

/** A line that is so far only a block marker, with no content after it. */
const MARKER_ONLY = /^\s*([-*+_]+|#{1,6}|\d+[.)]|>|`{1,3}\w*|\|)\s*$/;

/** Drop a link that has begun but not closed; a bare `[note]` is not one. */
function truncateIncompleteLink(text) {
  const open = text.lastIndexOf("[");
  if (open === -1) return text;
  const tail = text.slice(open);
  const beginning = /^\[[^\]]*$/.test(tail) || /^\[[^\]]*\]\(?[^\s)]*$/.test(tail);
  return beginning ? text.slice(0, open) : text;
}

/**
 * Close, or withdraw, the inline markup left open on the frontier line.
 *
 * An opener with content after it is closed where the text currently ends; an
 * opener with nothing after it is removed instead, because `****` would be
 * drawn as four literal asterisks that then vanish.
 */
function closeInline(line) {
  let text = truncateIncompleteLink(line);
  // Code spans first: inside one, everything else is literal.
  if ((text.match(/`/g) ?? []).length % 2 === 1) text += "`";

  const open = [];
  const scan = /`[^`]*`|(\*{1,3}|~~)/g;
  let match;
  while ((match = scan.exec(text)) !== null) {
    const marker = match[1];
    if (marker === undefined) continue;
    if (open.length > 0 && open[open.length - 1].marker === marker) {
      open.pop();
      continue;
    }
    // A lone `*` only opens emphasis at a word boundary, matching renderInline;
    // otherwise `2*3` would sprout a closer.
    const before = match.index === 0 ? "" : text[match.index - 1];
    if (marker.length > 1 || before === "" || /[\s([]/.test(before)) {
      open.push({ marker, index: match.index });
    }
  }

  for (let index = open.length - 1; index >= 0; index -= 1) {
    const { marker, index: at } = open[index];
    if (text.slice(at + marker.length).trim() === "") text = text.slice(0, at);
    else text += marker;
  }
  return text;
}

/**
 * A line that renders as one paragraph member: no marker of its own, and no
 * pipe, so a table's rows above the frontier are never mistaken for prose.
 */
function isParagraphLine(line) {
  return (
    line.trim() !== "" &&
    !/^\s*```/.test(line) &&
    !/^#{1,6}\s/.test(line) &&
    !/^\s*[-*+]\s/.test(line) &&
    !/^\s*\d+[.)]\s/.test(line) &&
    !/^>/.test(line) &&
    !/^\s*(---+|\*\*\*+|___+)\s*$/.test(line) &&
    !line.includes("|")
  );
}

/** Hold back trailing `|` lines that are not yet a table. */
function withholdPendingTable(lines) {
  let start = lines.length;
  while (start > 0 && lines[start - 1].includes("|")) start -= 1;
  if (start === lines.length) return lines;
  return lines.slice(start).some(isTableDivider) ? lines : lines.slice(0, start);
}

/**
 * The source a half-arrived block should be rendered as.
 *
 * Exported for its own tests: the decisions are about text, and asserting them
 * on text is clearer than asserting them on HTML.
 */
export function completeForStreaming(source) {
  const lines = String(source).split("\n");
  let frontier = lines.pop() ?? "";

  // Inside a code fence nothing is ambiguous — the text is literal — so the
  // only thing missing is the closer. Unless the frontier *is* that closer, in
  // which case the block is already whole.
  const fences = lines.filter((line) => /^\s*```/.test(line)).length;
  if (fences % 2 === 1) {
    if (/^\s*```\s*$/.test(frontier)) return [...lines, frontier].join("\n");
    return [...lines, frontier, "```"].join("\n");
  }

  // The frontier's paragraph is the lines above it that render as one block with
  // it (`renderMarkdown` joins them), so an opener on any of those lines is
  // closed with it — a wrap inside a `**bold` still shows bold while streaming,
  // rather than asterisks that become bold only when the block settles.
  let start = lines.length;
  while (start > 0 && isParagraphLine(lines[start - 1])) start -= 1;
  if (MARKER_ONLY.test(frontier) && start === lines.length) frontier = "";
  else {
    const block = start < lines.length ? [...lines.slice(start), frontier].join(" ") : frontier;
    const completed = MARKER_ONLY.test(frontier) ? "" : closeInline(block);
    if (start < lines.length && completed !== "") {
      // One line rather than several: the renderer joins paragraph lines with
      // spaces, so the source here is made to agree with what it will read.
      lines.splice(start, lines.length - start, completed);
      frontier = "";
    } else if (completed === "") frontier = "";
    else frontier = completed;
  }
  const shown = frontier === "" ? lines : [...lines, frontier];
  return withholdPendingTable(shown).join("\n");
}

/** Render a block that is still arriving, in the shape it will settle into. */
export function renderStreamingMarkdown(source) {
  return renderMarkdown(completeForStreaming(source));
}

// ── HTML → Markdown ──────────────────────────────────────────────────────────
//
// The other direction, for what the owner pastes (docs/issues/0055). Every rule
// below was decided against *captured* clipboard HTML in `test/fixtures/`, and
// three plausible ones died there, so where a rule looks odd it is because a
// real source is odd:
//
//   * Google Docs wraps a whole paste in `<b style="font-weight:normal">`, so a
//     `<b>` is bold only when its own `font-weight` does not say otherwise, and
//     an inline wrapper holding blocks is transparent rather than emphasis.
//   * Every Docs span states the full property set (`font-weight:400`,
//     `text-decoration:none`), so emphasis is decided by comparing *values* and
//     never by a property being present.
//   * Chrome inlines the *computed* style, so `font-weight:600` sits on `<h2>`
//     and `500` on `<th>`. Only an inline element may therefore carry emphasis:
//     a block's weight is ignored, because its meaning is already in its tag.
//   * Docs parents a nested `<ul>` to the **outer `<ul>`**, after its `<li>`
//     siblings rather than inside one, and `DOMParser` keeps that as written. So
//     depth comes from `aria-level` where it exists and from ancestor lists
//     otherwise — never from a list being found inside an `<li>`.
//   * Visible text is not always content: tab `<button>`s and collapsed
//     `aria-hidden` panels are dropped, or a paste opens with navigation words.
//
// Escaping is minimal on purpose. `renderInline` has no `_` emphasis at all, so
// `snake_case` needs nothing, and blanket escaping would fill the composer with
// backslashes guarding a syntax that does not exist here. A marker is escaped
// only where the parse would actually change.

/** Elements whose text is not content, and which go with it. */
const DROPPED_TAGS = new Set([
  "SCRIPT",
  "STYLE",
  "NOSCRIPT",
  "SVG",
  "BUTTON",
  "INPUT",
  "SELECT",
  "TEXTAREA",
  "NAV",
  "IMG",
]);

/**
 * The only elements allowed to carry emphasis.
 *
 * A block's own `font-weight`/`font-style` is ignored: Chrome inlines the
 * computed value, so trusting it emits `## **Conjugations**` and bolds every
 * table header.
 */
const EMPHASIS_TAGS = new Set(["SPAN", "B", "STRONG", "I", "EM", "S", "DEL", "U", "DFN", "A", "CODE"]);

const BLOCK_TAGS = new Set([
  "ADDRESS", "ARTICLE", "ASIDE", "BLOCKQUOTE", "DD", "DETAILS", "DIALOG", "DIV",
  "DL", "DT", "FIELDSET", "FIGCAPTION", "FIGURE", "FOOTER", "FORM", "H1", "H2",
  "H3", "H4", "H5", "H6", "HEADER", "HR", "LI", "MAIN", "OL", "P", "PRE",
  "SECTION", "SUMMARY", "TABLE", "TBODY", "TD", "TFOOT", "TH", "THEAD", "TR",
  "UL",
]);

const BLOCK_SELECTOR = [...BLOCK_TAGS].join(",").toLowerCase();

/** What makes an HTML flavor worth converting at all (`hasStructure`). */
const STRUCTURAL_SELECTOR = "ul, ol, h1, h2, h3, h4, h5, h6, table, blockquote, a[href]";

function isDropped(element) {
  return (
    DROPPED_TAGS.has(element.tagName) ||
    element.getAttribute("aria-hidden") === "true" ||
    element.hasAttribute("hidden")
  );
}

/** Whether `element`, or anything up to `stop`, has been dropped. */
function hasDroppedAncestor(element, stop) {
  for (let node = element; node && node !== stop; node = node.parentElement) {
    if (isDropped(node)) return true;
  }
  return false;
}

function styleValue(element, property) {
  return String(element.style?.[property] ?? "").trim().toLowerCase();
}

/** Monospace content is taken verbatim: nothing inferred, nothing collapsed. */
function isMonospace(element) {
  return (
    element.tagName === "PRE" ||
    element.tagName === "CODE" ||
    styleValue(element, "fontFamily").includes("mono")
  );
}

/**
 * The emphasis an inline element asks for.
 *
 * A property that is there decides on its *value*; only when it is absent does
 * the tag decide. That is what keeps Docs' `<b style="font-weight:normal">`
 * envelope from bolding an entire paste, and its `font-weight:400` spans plain.
 */
function emphasisOf(element) {
  if (!EMPHASIS_TAGS.has(element.tagName)) return { bold: false, italic: false, strike: false };
  const tag = element.tagName;
  const weight = styleValue(element, "fontWeight");
  const posture = styleValue(element, "fontStyle");
  const decoration = [styleValue(element, "textDecoration"), styleValue(element, "textDecorationLine")]
    .join(" ")
    .trim();
  return {
    bold:
      weight === ""
        ? tag === "B" || tag === "STRONG"
        : weight === "bold" || weight === "bolder" || Number(weight) >= 600,
    italic:
      posture === "" ? tag === "I" || tag === "EM" : posture === "italic" || posture === "oblique",
    strike:
      decoration.includes("line-through") || (decoration === "" && (tag === "S" || tag === "DEL")),
  };
}

/**
 * One line being built, which knows whether it is still at its start.
 *
 * Escaping is position-aware — a `#` means a heading first on a line and nothing
 * anywhere else — so the thing that escapes has to know where it is.
 */
class Line {
  constructor(startsLine = true) {
    this.text = "";
    this.startsLine = startsLine;
  }

  atLineStart() {
    return (this.startsLine && this.text === "") || this.text.endsWith("\n");
  }

  endsWithSpace() {
    return this.text.endsWith(" ");
  }

  push(value) {
    this.text += value;
  }
}

/** Escape a marker only where a *pair* of them is present to parse. */
function escapeRuns(value) {
  let escaped = value;
  for (const marker of ["*", "`"]) {
    if (escaped.split(marker).length - 1 >= 2) escaped = escaped.split(marker).join(`\\${marker}`);
  }
  if (escaped.includes("~~")) escaped = escaped.split("~").join("\\~");
  return escaped;
}

/** Escape a marker that only means something at the start of a line. */
function escapeLeadingMarker(value) {
  const parses =
    /^\s*(#{1,6}|[-+*>]|\d+[.)])(\s|$)/.test(value) || /^\s*(---+|\*\*\*+|___+)\s*$/.test(value);
  return parses ? value.replace(/\S/, (character) => `\\${character}`) : value;
}

function writeText(text, line) {
  let value = text.replace(/\u00a0/g, " ").replace(/\s+/g, " ");
  if (line.atLineStart() || line.endsWithSpace()) value = value.replace(/^ +/, "");
  if (value === "") return;
  value = escapeRuns(value);
  if (line.atLineStart()) value = escapeLeadingMarker(value);
  line.push(value);
}

/** The text of a subtree exactly as written: the monospace path. */
function verbatimText(element) {
  let text = "";
  for (const node of element.childNodes) {
    if (node.nodeType === 3) text += node.textContent.replace(/\u00a0/g, " ");
    else if (node.nodeType === 1 && !isDropped(node)) {
      text += node.tagName === "BR" ? "\n" : verbatimText(node);
    }
  }
  return text;
}

function containsBlock(element) {
  return element.querySelector(BLOCK_SELECTOR) !== null;
}

/**
 * Add an inline run to a line, keeping the spaces around it *outside* it.
 *
 * `** bold **` is not bold to a strict reader, and a `<span>` whose whole
 * content is a space is how a rendered page holds two words apart — so the
 * spaces have to be carried, and carried outside the markers.
 */
function pushInline(line, raw, decorate = (core) => core) {
  const [, before, core, after] = raw.match(/^([ \t]*)([\s\S]*?)([ \t]*)$/);
  const space = () => {
    if (!line.atLineStart() && !line.endsWithSpace()) line.push(" ");
  };
  if (core === "") {
    if (raw !== "") space();
    return;
  }
  if (before !== "") space();
  line.push(decorate(core));
  if (after !== "") line.push(" ");
}

/**
 * Write an element's children as inline text.
 *
 * A block met on the way is written inline too, because inside a list item Docs
 * puts the spans in a `<p role="presentation">` and that `<p>` must not split
 * the item in two.
 */
function writeChildren(element, line, options = {}) {
  for (const node of element.childNodes) {
    if (node.nodeType === 3) {
      writeText(node.textContent, line);
      continue;
    }
    if (node.nodeType !== 1 || isDropped(node)) continue;
    writeNode(node, line, options);
  }
}

function writeNode(element, line, options = {}) {
  const tag = element.tagName;
  if (tag === "BR") {
    if (!line.atLineStart()) line.push("\n");
    return;
  }
  if (options.skipLists && (tag === "UL" || tag === "OL")) return;

  if (isMonospace(element)) {
    const code = verbatimText(element).replace(/\n/g, " ").trim();
    if (code !== "") line.push(`\`${code}\``);
    return;
  }

  if (tag === "A") {
    const href = element.getAttribute("href") ?? "";
    // Only http(s), as `renderInline` only ever links http(s).
    const linked = /^https?:\/\//i.test(href);
    pushInline(line, inlineOf(element, { ...options, startsLine: line.atLineStart() }), (core) =>
      linked ? `[${core}](${href})` : core,
    );
    return;
  }

  if (BLOCK_TAGS.has(tag)) {
    if (!line.atLineStart() && !line.endsWithSpace()) line.push(" ");
    writeChildren(element, line, options);
    return;
  }

  const { bold, italic, strike } = emphasisOf(element);
  pushInline(line, inlineOf(element, { ...options, startsLine: line.atLineStart() }), (core) => {
    let text = core;
    if (bold) text = `**${text}**`;
    if (italic) text = `*${text}*`;
    if (strike) text = `~~${text}~~`;
    return text;
  });
}

/**
 * An element's children as inline text, spaces at the ends kept.
 *
 * Untrimmed on purpose: this result is usually being pasted into the middle of a
 * line, and Docs puts the space between two words at the start of the second
 * `<span>`. `inlineBlockOf` is the trimmed form, for a line of its own.
 */
function inlineOf(element, options = {}) {
  const line = new Line(options.startsLine ?? false);
  writeChildren(element, line, options);
  return line.text.replace(/[ \t]+\n/g, "\n");
}

/** An element's inline text, for something that is a line of its own. */
function inlineBlockOf(element, options = {}) {
  return inlineOf(element, options).trim();
}

/** How deep an item sits: `aria-level` when it says so, ancestors otherwise. */
function depthOf(item, list) {
  const level = Number.parseInt(item.getAttribute("aria-level") ?? "", 10);
  if (Number.isFinite(level) && level >= 1) return level - 1;
  let depth = 0;
  for (let node = item.parentElement; node; node = node.parentElement) {
    if (node.tagName === "UL" || node.tagName === "OL") depth += 1;
    if (node === list) break;
  }
  return Math.max(depth - 1, 0);
}

/**
 * Whether an item is numbered.
 *
 * `list-style-type` decides when it is there: it is what Docs styles, and the
 * parent tag is not — a `<ul>` whose items are `decimal` is a numbered list.
 */
function isOrdered(item, list) {
  const type =
    styleValue(item, "listStyleType") || styleValue(item.parentElement ?? item, "listStyleType");
  if (type !== "" && type !== "none") return /decimal|roman|alpha|numeric|greek|cjk/.test(type);
  for (let node = item.parentElement; node; node = node.parentElement) {
    if (node.tagName === "OL") return true;
    if (node.tagName === "UL") return false;
    if (node === list) break;
  }
  return list.tagName === "OL";
}

/**
 * A list, at two spaces per level.
 *
 * Takes a *run* of sibling lists, not one list, and reads every `<li>` in the
 * subtree in document order wherever its list is parented. Both are the same
 * decision: Docs expresses a second level as a `<ul>` parented to the outer
 * `<ul>` after its `<li>` siblings, so looking for a nested list inside an
 * `<li>` is exactly what loses the indent. Depth comes from `aria-level` when
 * it is there, and from ancestor lists otherwise.
 *
 * The bubble draws this flat until `renderMarkdown` learns nesting, which is a
 * display limitation that can be fixed later; an outline flattened at paste
 * time is gone for good.
 */
function listBlock(lists) {
  const lines = [];
  const counters = [];
  for (const list of lists) {
    for (const item of list.querySelectorAll("li")) {
      if (hasDroppedAncestor(item, list)) continue;
      const text = inlineBlockOf(item, { skipLists: true });
      if (text === "") continue;
      const depth = depthOf(item, list);
      counters.length = depth + 1;
      counters[depth] = (counters[depth] ?? 0) + 1;
      const marker = isOrdered(item, list) ? `${counters[depth]}.` : "-";
      lines.push(`${"  ".repeat(depth)}${marker} ${text.replace(/\n/g, " ")}`);
    }
  }
  return lines.join("\n");
}

/** `<dl>` has no Markdown equivalent; one bullet per pair is the closest one. */
function definitionBlock(list) {
  const lines = [];
  let term = null;
  let definitions = [];
  const flush = () => {
    if (term === null) return;
    const label = term.endsWith(":") ? term : `${term}:`;
    const tail = definitions.length > 0 ? ` ${definitions.join(" ")}` : "";
    lines.push(`- **${label}**${tail}`);
    term = null;
    definitions = [];
  };
  for (const node of list.querySelectorAll("dt, dd")) {
    if (hasDroppedAncestor(node, list)) continue;
    const text = inlineBlockOf(node);
    if (node.tagName === "DT") {
      flush();
      term = text;
    } else if (text !== "") definitions.push(text);
  }
  flush();
  return lines.join("\n");
}

/** A table, divider row included: without it the pipes are only text. */
function tableBlock(table) {
  const rows = [];
  for (const row of table.querySelectorAll("tr")) {
    if (hasDroppedAncestor(row, table)) continue;
    const cells = [...row.children]
      .filter((cell) => (cell.tagName === "TD" || cell.tagName === "TH") && !isDropped(cell))
      .map((cell) => inlineBlockOf(cell).replace(/\n/g, " ").replace(/\|/g, "\\|"));
    if (cells.length > 0) rows.push(cells);
  }
  if (rows.length === 0) return "";
  const width = Math.max(...rows.map((row) => row.length));
  const line = (cells) =>
    `| ${Array.from({ length: width }, (_, index) => cells[index] ?? "").join(" | ")} |`;
  const [header, ...body] = rows;
  return [line(header), line(Array.from({ length: width }, () => "---")), ...body.map(line)].join("\n");
}

function quoteBlock(element) {
  const blocks = [];
  walkBlocks(element, blocks);
  return blocks
    .join("\n\n")
    .split("\n")
    .map((line) => (line === "" ? ">" : `> ${line}`))
    .join("\n");
}

/** The Markdown one block element means, or `null` for a plain container. */
function blockOf(element) {
  const tag = element.tagName;
  const heading = tag.match(/^H([1-6])$/);
  if (heading) return `${"#".repeat(Number(heading[1]))} ${inlineBlockOf(element)}`;
  if (tag === "HR") return "---";
  if (tag === "PRE") return `\`\`\`\n${verbatimText(element).replace(/\n+$/, "")}\n\`\`\``;
  if (tag === "UL" || tag === "OL") return listBlock([element]);
  if (tag === "DL") return definitionBlock(element);
  if (tag === "TABLE") return tableBlock(element);
  if (tag === "BLOCKQUOTE") return quoteBlock(element);
  if (tag === "LI") return `- ${inlineBlockOf(element, { skipLists: true })}`;
  return null;
}

/**
 * Walk a container, emitting one entry per block.
 *
 * A run of inline content between blocks becomes a block of its own, which is
 * what makes `</p><p>` a blank line. A `<br>` is a **bare newline**, not two
 * trailing spaces: `markdown.js` gives a bare newline the line break the owner
 * wants, and invisible significant whitespace in a plain-text composer is a trap
 * the moment they edit what they pasted by hand.
 */
function walkBlocks(container, out) {
  let line = null;
  const flush = () => {
    if (line === null) return;
    const text = line.text.replace(/[ \t]+\n/g, "\n").trim();
    if (text !== "") out.push(text);
    line = null;
  };

  const children = [...container.childNodes];
  for (let index = 0; index < children.length; index += 1) {
    const node = children[index];
    if (node.nodeType === 3) {
      if (node.textContent.trim() === "") {
        if (line !== null && !line.atLineStart() && !line.endsWithSpace()) line.push(" ");
        continue;
      }
      line ??= new Line();
      writeText(node.textContent, line);
      continue;
    }
    if (node.nodeType !== 1 || isDropped(node)) continue;

    const tag = node.tagName;
    if (tag === "BR") {
      if (line !== null && !line.atLineStart()) line.push("\n");
      continue;
    }

    // Docs wraps a whole paste, blocks and all, in one inline `<b>`, and GitHub
    // wraps a table in a custom element. Such a wrapper is transparent:
    // recursing keeps the blocks inside it blocks.
    if (!BLOCK_TAGS.has(tag) && containsBlock(node)) {
      flush();
      walkBlocks(node, out);
      continue;
    }

    // Sibling lists are one list. Docs' second level arrives as a `<ul>` next to
    // the first, so treating each as its own block would put a blank line
    // through the middle of one outline.
    if (tag === "UL" || tag === "OL") {
      flush();
      const run = [];
      while (index < children.length) {
        const sibling = children[index];
        if (sibling.nodeType === 3 && sibling.textContent.trim() === "") index += 1;
        else if (
          sibling.nodeType === 1 &&
          (sibling.tagName === "UL" || sibling.tagName === "OL") &&
          !isDropped(sibling)
        ) {
          run.push(sibling);
          index += 1;
        } else break;
      }
      index -= 1;
      const block = listBlock(run);
      if (block !== "") out.push(block);
      continue;
    }

    if (BLOCK_TAGS.has(tag)) {
      flush();
      const block = blockOf(node);
      if (block === null) walkBlocks(node, out);
      else if (block.trim() !== "") out.push(block);
      continue;
    }

    line ??= new Line();
    writeNode(node, line);
  }
  flush();
}

/**
 * The Markdown an HTML clipboard flavor means.
 *
 * Needs a `DOMParser`: the browser has one, and `test/markdown.test.js` stands
 * one up out of jsdom.
 */
export function htmlToMarkdown(html) {
  const parsed = new DOMParser().parseFromString(String(html), "text/html");
  const blocks = [];
  walkBlocks(parsed.body, blocks);
  return blocks.join("\n\n").replace(/\n{3,}/g, "\n\n").trim();
}

/**
 * Whether an HTML flavor carries structure worth converting.
 *
 * When it does not — one paragraph of styled prose, or a code block and nothing
 * else — `paste.js` inserts the plain-text flavor unchanged. A `<pre>` is
 * deliberately not structure: that is what makes a code paste byte-identical to
 * what the clipboard held, which is this slice's headline property.
 */
export function hasStructure(html) {
  const parsed = new DOMParser().parseFromString(String(html), "text/html");
  if (parsed.body.querySelector(STRUCTURAL_SELECTOR) !== null) return true;
  return parsed.body.querySelectorAll("p").length > 1;
}
