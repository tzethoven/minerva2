/**
 * The Space's files: Memory and Attachments as trees, listed by v1's Memory rule at
 * `/api/spaces/:s/memory` (`src/v1/memory.ts`), a viewer by type (Markdown, text, image,
 * PDF), and a plain editor for text. Files are read and saved through
 * `/api/v2/spaces/:s/file`, which the fence guards (`src/v2-api.ts`).
 */

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";

import { api } from "./runtime.tsx";

type TreeNode = { name: string; path: string; kind: "dir" | "file"; children?: TreeNode[]; bytes?: number };

const kindOf = (path: string) => {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  if (["png", "jpg", "jpeg", "gif", "webp", "svg"].includes(ext)) return "image";
  if (ext === "pdf") return "pdf";
  if (ext === "md") return "markdown";
  if (["txt", "json", "csv", "js", "ts", "html", "css", "yaml", "yml", "py", "sh", ""].includes(ext)) return "text";
  return "other";
};

function Branch({ node, depth, open, onOpen }: { node: TreeNode; depth: number; open: string | undefined; onOpen: (p: string) => void }) {
  const [expanded, setExpanded] = useState<boolean>(false);
  const pad = { paddingLeft: `${depth * 12 + 8}px` };
  if (node.kind === "dir") {
    return (
      <>
        <button className="tree-row dir" style={pad} onClick={() => setExpanded(!expanded)}>
          {expanded ? "▾" : "▸"} {node.name}
        </button>
        {expanded && node.children?.map((child) => <Branch key={child.path} node={child} depth={depth + 1} open={open} onOpen={onOpen} />)}
      </>
    );
  }
  return (
    <button className={`tree-row file ${open === node.path ? "open" : ""}`} style={pad} onClick={() => onOpen(node.path)}>
      {node.name}
    </button>
  );
}

type MemoryFile = { path: string; bytes: number; modified: string; brief?: true; attachment?: true };

/** A flat list of paths as the nested tree `Branch` draws. Directories first, as on disk. */
function treeOf(files: MemoryFile[], strip = ""): TreeNode[] {
  const root: TreeNode[] = [];
  for (const file of files) {
    const parts = file.path.slice(strip.length).split("/");
    let level = root;
    let at = strip.replace(/\/$/, "");
    for (const [i, name] of parts.entries()) {
      at = at ? `${at}/${name}` : name;
      if (i === parts.length - 1) {
        level.push({ name, path: file.path, kind: "file", bytes: file.bytes });
        break;
      }
      let dir = level.find((n) => n.kind === "dir" && n.name === name);
      if (!dir) level.push((dir = { name, path: at, kind: "dir", children: [] }));
      level = dir.children!;
    }
  }
  const sort = (nodes: TreeNode[]): TreeNode[] =>
    nodes
      .map((n) => (n.children ? { ...n, children: sort(n.children) } : n))
      .sort((a, b) => (a.kind === b.kind ? 0 : a.kind === "dir" ? -1 : 1));
  return sort(root);
}

/**
 * Files (the Attachments, what the owner gave Minerva, folded away), then Memory, by v1's rule for what counts as Memory (`src/v1/memory.ts`), read
 * at the route a Module's `api.memory.list()` reads: every file in the Space except under a
 * dot-directory and `modules/`. The Space Brief is first and named.
 */
export function MemoryList({ space, open, onOpen, changes }: { space: string; open?: string; onOpen: (p: string) => void; changes: number }) {
  const [files, setFiles] = useState<MemoryFile[] | undefined>();
  const [attachmentsOpen, setAttachmentsOpen] = useState(false);
  useEffect(() => {
    void fetch(`/api/spaces/${encodeURIComponent(space)}/memory`)
      .then((r) => r.json())
      .then((b) => setFiles(b.memory ?? []))
      .catch(() => {});
  }, [space, changes]);
  if (!files) return null;
  const brief = files.find((f) => f.brief);
  const memory = files.filter((f) => !f.brief && !f.attachment);
  const attachments = files.filter((f) => f.attachment);
  return (
    <>
      {attachments.length > 0 && (
        <>
          <button className="side-head toggle" onClick={() => setAttachmentsOpen(!attachmentsOpen)}>
            {attachmentsOpen ? "▾" : "▸"} Files ({attachments.length})
          </button>
          {attachmentsOpen && (
            <div className="tree attachments">
              {treeOf(attachments, "attachments/").map((node) => (
                <Branch key={node.path} node={node} depth={0} open={open} onOpen={onOpen} />
              ))}
            </div>
          )}
        </>
      )}
      <div className="side-head">Memory</div>
      <div className="tree memory">
        {brief && (
          <button className={`tree-row file ${open === brief.path ? "open" : ""}`} style={{ paddingLeft: "8px" }} onClick={() => onOpen(brief.path)}>
            Space Brief <span className="tree-note">{brief.path}</span>
          </button>
        )}
        {treeOf(memory).map((node) => (
          <Branch key={node.path} node={node} depth={0} open={open} onOpen={onOpen} />
        ))}
        {!brief && memory.length === 0 && <div className="tree-note empty">Nothing remembered yet.</div>}
      </div>
    </>
  );
}

/**
 * One file, read again whenever `changes` moves (every entry a Turn commits), so a file Minerva
 * rewrites mid-Turn updates here. An open edit is never overwritten: the owner is told instead.
 */
export function FileView({ space, path, onClose, changes = 0, tools }: { space: string; path: string; onClose: () => void; changes?: number; tools?: ReactNode }) {
  const url = api(space, `file?path=${encodeURIComponent(path)}`);
  const kind = kindOf(path);
  const [text, setText] = useState<string | undefined>();
  const [draft, setDraft] = useState<string | undefined>();
  const [status, setStatus] = useState<string | undefined>();

  const load = useCallback(async () => {
    setDraft(undefined);
    setStatus(undefined);
    if (kind !== "markdown" && kind !== "text") return setText(undefined);
    const response = await fetch(url);
    setText(response.ok ? await response.text() : `(${(await response.json()).error})`);
  }, [url, kind]);
  useEffect(() => void load(), [load]);

  // A Turn committed something: read the file again, quietly, and only show what changed.
  const editing = draft !== undefined;
  const [version, setVersion] = useState(0);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) return void (first.current = false);
    if (kind !== "markdown" && kind !== "text") return setVersion((v) => v + 1);
    let stale = false;
    void fetch(url).then(async (response) => {
      if (stale || !response.ok) return;
      const latest = await response.text();
      setText((current) => {
        if (current === latest) return current;
        if (editing) setStatus("Minerva changed this file while you were editing. Saving will replace that change.");
        return latest;
      });
    });
    return () => void (stale = true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [changes]);
  const shown = version ? `${url}&v=${version}` : url;

  const save = async () => {
    setStatus("Saving…");
    const response = await fetch(url, { method: "PUT", body: draft });
    if (response.ok) {
      setText(draft);
      setDraft(undefined);
      setStatus("Saved");
    } else setStatus((await response.json()).error);
  };

  return (
    <div className="file-view">
      <div className="file-head">
        <span className="file-path">{path}</span>
        {(kind === "markdown" || kind === "text") &&
          (draft === undefined ? (
            <button className="act" onClick={() => setDraft(text ?? "")}>Edit</button>
          ) : (
            <>
              <button className="act" onClick={() => setDraft(undefined)}>Cancel</button>
              <button className="act primary" onClick={save}>Save</button>
            </>
          ))}
        <a className="act" href={url} target="_blank" rel="noreferrer">Open</a>
        {tools}
        <button className="act" onClick={onClose}>×</button>
      </div>
      {status && <div className="file-status">{status}</div>}
      <div className="file-body">
        {draft !== undefined ? (
          <textarea className="editor" value={draft} onChange={(e) => setDraft(e.target.value)} spellCheck={kind === "markdown"} />
        ) : kind === "markdown" ? (
          <div className="md">
            <Markdown remarkPlugins={[remarkGfm]}>{text ?? ""}</Markdown>
          </div>
        ) : kind === "text" ? (
          <pre className="code">{text}</pre>
        ) : kind === "image" ? (
          <img className="file-img" src={shown} alt={path} />
        ) : kind === "pdf" ? (
          <iframe className="file-pdf" src={shown} title={path} />
        ) : (
          <p>
            No viewer for this type yet. <a href={url}>Download</a>
          </p>
        )}
      </div>
    </div>
  );
}
