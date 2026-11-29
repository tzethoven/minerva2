/**
 * The spike's Shell: Spaces and Conversations on the left, the thread in the
 * middle, the Space's files on the right. On a phone each is a full-screen pane.
 * State that should survive a reload lives in the URL: `?space=&c=&file=`.
 */

import { AssistantRuntimeProvider } from "@assistant-ui/react";
import { useCallback, useEffect, useState } from "react";

import { FileTree, FileView } from "./Files.tsx";
import { ModulePane, useModules } from "./Modules.tsx";
import { api, SocketContext, useMinervaRuntime } from "./runtime.tsx";
import { Thread } from "./Thread.tsx";

type Row = { id: number; open: number; title?: string; firstMessage: string; modified?: string; branches: number };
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

  const loadRows = useCallback(() => {
    if (!space) return;
    void fetch(api(space, "conversations"))
      .then((r) => r.json())
      .then((b) => setRows(b.conversations ?? []));
  }, [space]);
  useEffect(loadRows, [loadRows, refresh]);

  const { runtime, socket, live, error, connection, clearError } = useMinervaRuntime(space, conversation, (id) => {
    set({ c: String(id) }, conversation === undefined);
    setRefresh((n) => n + 1);
  });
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
        <div className={`shell pane-${pane}`}>
          <aside className="side">
            <select className="space-pick" value={space} onChange={(e) => set({ space: e.target.value, c: undefined, file: undefined, module: undefined })}>
              {spaces.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
            <button
              className="new"
              onClick={() => {
                set({ c: undefined });
                setPane("thread");
              }}
            >
              + New conversation
            </button>
            <nav className="rows">
              {rows.map((row) => (
                <button
                  key={row.id}
                  className={`row ${row.id === conversation || row.open === conversation ? "on" : ""}`}
                  onClick={() => {
                    set({ c: String(row.open) });
                    setPane("thread");
                  }}
                >
                  <span className="row-title">{row.title ?? row.firstMessage}</span>
                  <span className="row-meta">
                    {row.modified ? new Date(row.modified).toLocaleDateString() : ""}
                    {row.branches > 1 ? ` · ${row.branches} branches` : ""}
                  </span>
                </button>
              ))}
            </nav>
            {modules.length > 0 && (
              <div className="modules">
                <div className="side-head">Modules</div>
                {modules.map((m) => (
                  <button key={m.name} className={`row ${module === m.name ? "on" : ""}`} onClick={() => (set({ module: m.name, file: undefined }), setPane("files"))}>
                    {m.title ?? m.name}
                  </button>
                ))}
              </div>
            )}
            <div className="side-head">Files</div>
            <FileTree space={space} open={file} onOpen={openFile} refresh={refresh} />
            <a className="legacy" href="/index.html?legacy=1">v1's Shell (no Attachments in v2)</a>
          </aside>
          <main className="main">
            <header className="top">
              <button className="act mobile-only" onClick={() => setPane("list")}>☰</button>
              <span className="title">{(() => {
                const row = rows.find((r) => r.open === conversation || r.id === conversation);
                return row ? (row.title ?? row.firstMessage) : "New conversation";
              })()}</span>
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
            <Thread onOpenFile={openFile} />
          </main>
          {(file || module) && (
            <section className="right">
              <button className="act mobile-only back" onClick={() => setPane("thread")}>‹ Back</button>
              {module ? (
                <ModulePane key={`${space}/${module}`} space={space} name={module} onClose={() => set({ module: undefined })} />
              ) : (
                <FileView space={space} path={file!} onClose={() => set({ file: undefined })} />
              )}
            </section>
          )}
        </div>
      </AssistantRuntimeProvider>
    </SocketContext.Provider>
  );
}
