/**
 * The spike's Shell: Spaces and Conversations on the left, the thread in the
 * middle, the Space's files on the right. On a phone each is a full-screen pane.
 * State that should survive a reload lives in the URL: `?space=&c=&file=`.
 */

import { AssistantRuntimeProvider } from "@assistant-ui/react";
import { type CSSProperties, useCallback, useEffect, useState } from "react";

import { FileView, MemoryList } from "./Files.tsx";
import { Appearance } from "./Appearance.tsx";
import { Resizer, usePaneWidths } from "./Resizer.tsx";
import { ConversationRow } from "./RowMenu.tsx";
import { ModulePane, useModules } from "./Modules.tsx";
import { api, type ContextFigure, requestId, SocketContext, useMinervaRuntime } from "./runtime.tsx";
import type { Live } from "./convert.ts";
import { Thread } from "./Thread.tsx";

type Row = { id: number; open: number; title?: string; firstMessage: string; modified?: string; branches: number; members: number[] };
type Pane = "list" | "thread" | "files";

function useUrlState() {
  const read = () => new URLSearchParams(location.search);
  const [params, setParams] = useState(read);
  useEffect(() => {
    const onPop = () => setParams(read());
    addEventListener("popstate", onPop);
    return () => removeEventListener("popstate", onPop);
  }, []);
  const set = useCallback((next: Record<string, string | undefined>, replace = false) => {
    const p = read();
    for (const [k, v] of Object.entries(next)) v === undefined ? p.delete(k) : p.set(k, v);
    history[replace ? "replaceState" : "pushState"](null, "", `${location.pathname}?${p}`);
    setParams(p);
  }, []);
  return [params, set] as const;
}

export function App() {
  const [params, set] = useUrlState();
  const [spaces, setSpaces] = useState<string[]>([]);
  const space = params.get("space") ?? "";
  const conversation = params.get("c") ? Number(params.get("c")) : undefined;
  const file = params.get("file") ?? undefined;
  const module = params.get("module") ?? undefined;
  const [rows, setRows] = useState<Row[]>([]);
  const [pane, setPane] = useState<Pane>(conversation ? "thread" : "list");
  const [refresh, setRefresh] = useState(0);
  const modules = useModules(space, refresh);

  useEffect(() => {
    void fetch("/api/spaces")
      .then((r) => r.json())
      .then((b) => {
        const names = (b.spaces ?? []).map((s: { name: string }) => s.name);
        setSpaces(names);
        if (!space && names[0]) set({ space: names[0] }, true);
      });
  }, []);

  const [archivedRows, setArchivedRows] = useState<Row[]>([]);
  const [showArchived, setShowArchived] = useState(false);
  const [renaming, setRenaming] = useState<string | undefined>();
  const [appearance, setAppearance] = useState(false);
  const { widths, set: setWidth } = usePaneWidths();
  // The right pane over the conversation's space too (kept per device), like pi-web's.
  const [expanded, setExpandedState] = useState(() => localStorage.getItem("minerva-expanded") === "1");
  const setExpanded = (on: boolean) => {
    setExpandedState(on);
    try {
      localStorage.setItem("minerva-expanded", on ? "1" : "0");
    } catch {
      // Private browsing: kept until the page closes.
    }
  };
  const expandButton = (
    <button className="act desktop-only expand" aria-label={expanded ? "Back to the conversation" : "Expand this panel"} title={expanded ? "Back to the conversation" : "Expand"} onClick={() => setExpanded(!expanded)}>
      {/* Lucide's maximize-2 / minimize-2 (ISC). */}
      <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {expanded ? (
          <>
            <path d="m14 10 7-7" /><path d="M20 10h-6V4" /><path d="m3 21 7-7" /><path d="M4 14h6v6" />
          </>
        ) : (
          <>
            <path d="M15 3h6v6" /><path d="m21 3-7 7" /><path d="m3 21 7-7" /><path d="M9 21H3v-6" />
          </>
        )}
      </svg>
    </button>
  );
  const [query, setQuery] = useState("");
  type Hit = { conversation: number; family: number; entry?: number; role: string; title?: string; line: string };
  const [hits, setHits] = useState<Hit[] | undefined>();
  useEffect(() => {
    const q = query.trim();
    if (!q || !space) return setHits(undefined);
    const controller = new AbortController();
    const timer = setTimeout(() => {
      fetch(api(space, `search?q=${encodeURIComponent(q)}`), { signal: controller.signal })
        .then((r) => r.json())
        .then((b) => setHits(b.hits ?? []))
        .catch(() => {});
    }, 200);
    return () => (clearTimeout(timer), controller.abort());
  }, [query, space]);
  const target = params.get("m") ? Number(params.get("m")) : undefined;
  // A search hit: scroll to its message once it is drawn, and mark it for a moment.
  useEffect(() => {
    if (target === undefined) return;
    let tries = 0;
    const timer = setInterval(() => {
      const el = [...document.querySelectorAll<HTMLElement>("[data-entries]")].find((e) => e.dataset.entries!.split(" ").includes(String(target)));
      if (el || ++tries > 50) {
        clearInterval(timer);
        if (!el) return;
        el.scrollIntoView({ block: "center" });
        el.classList.add("found");
        setTimeout(() => el.classList.remove("found"), 2500);
      }
    }, 100);
    return () => clearInterval(timer);
  }, [target, conversation]);
  const loadRows = useCallback(() => {
    if (!space) return;
    void fetch(api(space, "conversations"))
      .then((r) => r.json())
      .then((b) => setRows(b.conversations ?? []));
    void fetch(api(space, "conversations?archived=1"))
      .then((r) => r.json())
      .then((b) => setArchivedRows(b.conversations ?? []));
  }, [space]);
  useEffect(loadRows, [loadRows, refresh]);

  const { runtime, socket, live, error, connection, clearError, committed, figure, notice, clearNotice } = useMinervaRuntime(space, conversation, (id) => {
    set({ c: String(id) }, conversation === undefined);
    setRefresh((n) => n + 1);
  });
  // Another device's rename, archive or new Conversation: the list is read again on coming
  // back to the page, and every few seconds while it is open (often while Minerva answers,
  // which is when a new Title lands).
  useEffect(() => {
    const onVisible = () => document.visibilityState === "visible" && loadRows();
    document.addEventListener("visibilitychange", onVisible);
    const timer = setInterval(() => document.visibilityState === "visible" && loadRows(), live?.run ? 3000 : 20000);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      clearInterval(timer);
    };
  }, [loadRows, live?.run]);

  const current = [...rows, ...archivedRows].find((r) => r.members.includes(conversation ?? -1));
  const change = async (body: { title?: string; archived?: boolean }, id = current?.id) => {
    if (id === undefined) return;
    const response = await fetch(api(space, `conversations/${id}`), { method: "PATCH", body: JSON.stringify(body) });
    if (!response.ok) setStray((await response.json().catch(() => ({}))).error ?? `Saving failed (${response.status})`);
    loadRows();
    return response.ok;
  };

  // Anything that slips past every handler still says something.
  const [stray, setStray] = useState<string | undefined>();
  useEffect(() => {
    const onRejection = (e: PromiseRejectionEvent) => setStray(String(e.reason?.message ?? e.reason));
    const onError = (e: ErrorEvent) => setStray(e.message);
    addEventListener("unhandledrejection", onRejection);
    addEventListener("error", onError);
    return () => {
      removeEventListener("unhandledrejection", onRejection);
      removeEventListener("error", onError);
    };
  }, []);
  const shownError = error ?? stray;

  // A Turn settling changes the list (dates, new rows) and maybe the files.
  const running = Boolean(live?.run);
  useEffect(() => {
    if (!running) setRefresh((n) => n + 1);
  }, [running]);

  const openFile = (path: string) => {
    set({ file: path, module: undefined });
    setPane("files");
  };

  return (
    <SocketContext.Provider value={{ socket, live, space }}>
      <AssistantRuntimeProvider runtime={runtime}>
        <div className={`shell pane-${pane} ${expanded && (file || module) ? "expanded" : ""}`} style={{ "--side-w": `${widths.side}px`, "--right-w": `${widths.right}px` } as CSSProperties}>
          <aside className="side">
            <div className="side-top">
            <select className="space-pick" value={space} onChange={(e) => set({ space: e.target.value, c: undefined, file: undefined, module: undefined })}>
              {spaces.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
              {/* On a phone the sidebar is the whole screen: this is the way back without picking one. */}
              <button className="act mobile-only side-close" aria-label="Close the sidebar" onClick={() => setPane("thread")}>
                <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M18 6 6 18" />
                  <path d="m6 6 12 12" />
                </svg>
              </button>
            </div>
            <button
              className="new"
              onClick={() => {
                set({ c: undefined });
                setPane("thread");
              }}
            >
              + New conversation
            </button>
            <label className="search">
              {/* Lucide's search (ISC). */}
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="m21 21-4.34-4.34" />
                <circle cx="11" cy="11" r="8" />
              </svg>
              <input type="search" placeholder="Search" aria-label="Search this Space" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.key === "Escape" && setQuery("")} />
              {query && (
                <button type="button" className="search-clear" aria-label="Clear the search" onClick={() => setQuery("")}>
                  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M18 6 6 18" />
                    <path d="m6 6 12 12" />
                  </svg>
                </button>
              )}
            </label>
            {/* The one part of the sidebar that grows without end scrolls on its own; Memory, Modules
                and the foot stay at the bottom. */}
            <div className="side-list">
            {hits !== undefined && (
              <nav className="rows hits">
                {hits.length === 0 && <div className="row-meta none">Nothing found.</div>}
                {hits.map((hit, i) => (
                  <button
                    key={i}
                    className="row hit"
                    onClick={() => {
                      set({ c: String(hit.conversation), m: hit.entry === undefined ? undefined : String(hit.entry) });
                      setPane("thread");
                    }}
                  >
                    <span className="row-title">{hit.title ?? [...rows, ...archivedRows].find((r) => r.id === hit.family)?.firstMessage ?? "Conversation"}</span>
                    <span className="hit-line">
                      {hit.role === "assistant" ? "Minerva: " : hit.role === "user" ? "You: " : ""}
                      {hit.line}
                    </span>
                  </button>
                ))}
              </nav>
            )}
            <nav className="rows" hidden={hits !== undefined}>
              {rows.map((row) => (
                <ConversationRow
                  key={row.id}
                  title={row.title ?? row.firstMessage}
                  archived={false}
                  on={row.members.includes(conversation ?? -1)}
                  onOpen={() => {
                    set({ c: String(row.open), m: undefined });
                    setPane("thread");
                  }}
                  onRename={(title) => change({ title }, row.id)}
                  onArchive={async () => {
                    if ((await change({ archived: true }, row.id)) && row.members.includes(conversation ?? -1)) set({ c: undefined });
                  }}
                >
                  <span className="row-meta">
                    {row.modified ? new Date(row.modified).toLocaleDateString() : ""}
                    {row.branches > 1 ? ` · ${row.branches} branches` : ""}
                  </span>
                </ConversationRow>
              ))}
            </nav>
            {archivedRows.length > 0 && (
              <>
                <button className="side-head toggle" onClick={() => setShowArchived(!showArchived)}>
                  {showArchived ? "▾" : "▸"} Archived ({archivedRows.length})
                </button>
                {showArchived &&
                  archivedRows.map((row) => (
                    <ConversationRow
                      key={row.id}
                      title={row.title ?? row.firstMessage}
                      archived
                      on={row.members.includes(conversation ?? -1)}
                      onOpen={() => {
                        set({ c: String(row.open) });
                        setPane("thread");
                      }}
                      onRename={(title) => change({ title }, row.id)}
                      onArchive={() => void change({ archived: false }, row.id)}
                    />
                  ))}
              </>
            )}
            </div>
            <div className="side-bottom">
            {modules.length > 0 && (
              <div className="modules tree">
                <div className="side-head">Modules</div>
                {modules.map((m) => (
                  <button key={m.name} className={`tree-row file ${module === m.name || module === m.id ? "open" : ""}`} onClick={() => (set({ module: m.name, file: undefined }), setPane("files"))}>
                    {m.title ?? m.name}
                  </button>
                ))}
              </div>
            )}
            <MemoryList space={space} open={file} onOpen={openFile} changes={refresh + committed} />
            </div>
            <div className="side-foot">
              <button className="act" onClick={() => setAppearance(true)}>Appearance</button>
              <a className="legacy" href="/index.html?legacy=1">v1's Shell</a>
            </div>
          </aside>
          <main className="main">
            <Resizer width={widths.side} grows="right" label="Resize the sidebar" onChange={(w) => setWidth("side", w)} />
            <header className="top">
              <button className="act mobile-only" onClick={() => setPane("list")}>☰</button>
              {renaming !== undefined ? (
                <form
                  className="rename"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (await change({ title: renaming })) setRenaming(undefined);
                  }}
                >
                  <input autoFocus value={renaming} maxLength={80} onChange={(e) => setRenaming(e.target.value)} onKeyDown={(e) => e.key === "Escape" && setRenaming(undefined)} />
                  <button className="act primary">Save</button>
                  <button type="button" className="act" onClick={() => setRenaming(undefined)}>Cancel</button>
                </form>
              ) : (
                <>
                  <span className="title" onDoubleClick={() => current && setRenaming(current.title ?? current.firstMessage)}>
                    {current ? (current.title ?? current.firstMessage) : "New conversation"}
                    {archivedRows.includes(current!) && <span className="badge">Archived</span>}
                  </span>
                  <ContextChip figure={figure} live={live} onCompact={() => socket.send({ type: "compact", requestId: requestId() })} />
                  {current && (
                    <>
                      <button className="act" title="Rename" onClick={() => setRenaming(current.title ?? current.firstMessage)}>Rename</button>
                      {archivedRows.includes(current) ? (
                        <button className="act" onClick={() => void change({ archived: false })}>Unarchive</button>
                      ) : (
                        <button
                          className="act"
                          onClick={async () => {
                            if (await change({ archived: true })) set({ c: undefined });
                          }}
                        >
                          Archive
                        </button>
                      )}
                    </>
                  )}
                </>
              )}
              {(file || module) && (
                <button className="act mobile-only" onClick={() => setPane("files")}>
                  {module ? "Module" : "File"}
                </button>
              )}
            </header>
            {/* Only once a connection has failed: "Connecting…" on every open would be noise. */}
            {connection === "offline" && (
              <div className="connection offline" role="status">
                Can't reach Minerva. Reconnecting… Messages you send now go when it's back.
              </div>
            )}
            {shownError && (
              <div className="error" role="alert" onClick={() => (clearError(), setStray(undefined))}>
                {shownError} ×
              </div>
            )}
            {notice && (
              <div className="connection" role="status" onClick={clearNotice}>
                {notice} ×
              </div>
            )}
            <Thread onOpenFile={openFile} />
          </main>
          {(file || module) && (
            <section className="right">
              <Resizer width={widths.right} grows="left" label="Resize this panel" onChange={(w) => setWidth("right", w)} />
              <button className="act mobile-only back" onClick={() => setPane("thread")}>‹ Back</button>
              {module ? (
                <ModulePane key={`${space}/${module}`} space={space} name={module} tools={expandButton} onClose={() => set({ module: undefined })} />
              ) : (
                <FileView key={`${space}/${file}`} space={space} path={file!} changes={refresh + committed} tools={expandButton} onClose={() => set({ file: undefined })} />
              )}
            </section>
          )}
        </div>
        {appearance && <Appearance onClose={() => setAppearance(false)} />}
      </AssistantRuntimeProvider>
    </SocketContext.Provider>
  );
}

const thousands = (n: number) => (n >= 10000 ? `${Math.round(n / 1000)}k` : n.toLocaleString());

/**
 * How full the Context is, and the owner's Compact (docs/issues/0013). Shown only with a figure:
 * before the first answer, and after a Compaction until the next one, there is nothing honest
 * to show. While a Compaction runs it says so instead, whoever started it.
 */
function ContextChip({ figure, live, onCompact }: { figure: ContextFigure | null; live: Live | undefined; onCompact: () => void }) {
  const compacting = (live?.compactions?.length ?? 0) > 0;
  if (compacting) return <span className="chip busy" role="status">Compacting…</span>;
  const failed = live?.compactionFailure;
  if (!figure) return failed ? <span className="chip warn" title={failed.error}>Compaction failed</span> : null;
  const near = figure.tokens >= figure.background;
  const title =
    `${figure.tokens.toLocaleString()} of ${figure.window.toLocaleString()} tokens in the last request. ` +
    `Minerva compacts by itself from about ${thousands(figure.background)}.` +
    (failed ? ` The last Compaction failed: ${failed.error}` : "") +
    " Click to compact now.";
  return (
    <button
      className={`chip ${near ? "near" : ""} ${failed ? "warn" : ""}`}
      title={title}
      onClick={() => {
        const ok = confirm(
          "Compact this Conversation?\n\nMinerva will replace the earlier part of this Conversation with a summary of it, so it can carry on within the Model's limit.\n\n" +
            "Nothing is deleted: you keep every message on screen, and files in this Space are untouched. Minerva will no longer see the detail of what was summarised.",
        );
        if (ok) onCompact();
      }}
    >
      Context {figure.percent}%
    </button>
  );
}
