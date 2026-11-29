/**
 * The Space's files: a tree, a viewer by type (Markdown, text, image, PDF), and a
 * plain editor for text. Everything goes through `/api/v2/spaces/:s/tree|file`,
 * which the fence guards (`src/v2-api.ts`).
 */

import { useCallback, useEffect, useState } from "react";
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

export function FileTree({ space, open, onOpen, refresh }: { space: string; open?: string; onOpen: (p: string) => void; refresh: number }) {
  const [tree, setTree] = useState<TreeNode[]>([]);
  useEffect(() => {
    void fetch(api(space, "tree"))
      .then((r) => r.json())
      .then((b) => setTree(b.tree ?? []));
  }, [space, refresh]);
  return (
    <div className="tree">
      {tree.map((node) => (
        <Branch key={node.path} node={node} depth={0} open={open} onOpen={onOpen} />
      ))}
    </div>
  );
}

export function FileView({ space, path, onClose }: { space: string; path: string; onClose: () => void }) {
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
          <img className="file-img" src={url} alt={path} />
        ) : kind === "pdf" ? (
          <iframe className="file-pdf" src={url} title={path} />
        ) : (
          <p>
            No viewer for this type yet. <a href={url}>Download</a>
          </p>
        )}
      </div>
    </div>
  );
}
