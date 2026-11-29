/**
 * Modules, mounted by v1's own code: `static/js/modules.js` and its transports in
 * `static/js/api.js`, loaded at runtime from the server rather than bundled.
 *
 * This is the claim the spike tests: a Module's contract is `mount(el, api)` in a
 * shadow root, not v1's frontend, so a React Shell can host it without the Module
 * noticing. React owns the frame; inside `slot` nothing is React's.
 */

import { useEffect, useRef, useState, type ReactNode } from "react";

type ModuleEntry = { id: string; name: string; path: string; description?: string; version?: string; title?: string };

// Runtime imports of v1's files, which the bundler must leave alone.
const v1 = (file: string) => import(/* @vite-ignore */ `${location.origin}/js/${file}`);

export function useModules(space: string, refresh: number): (ModuleEntry & { title?: string })[] {
  const [modules, setModules] = useState<ModuleEntry[]>([]);
  useEffect(() => {
    if (!space) return;
    void fetch(`/api/spaces/${encodeURIComponent(space)}/modules`)
      .then((r) => r.json())
      .then((b) => setModules(b.modules ?? []))
      .catch(() => setModules([]));
  }, [space, refresh]);
  return modules.map((m) => ({ ...m, title: m.name }));
}

export function ModulePane({ space, name, onClose, tools }: { space: string; name: string; onClose: () => void; tools?: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLSpanElement>(null);
  const meta = useRef<HTMLDivElement>(null);
  const slot = useRef<HTMLDivElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const [failed, setFailed] = useState<string | undefined>();

  useEffect(() => {
    let view: { show: (space: string, module: ModuleEntry) => Promise<void>; close?: () => void } | undefined;
    let gone = false;
    void (async () => {
      try {
        const [{ createModuleView }, transports] = await Promise.all([v1("modules.js"), v1("api.js")]);
        const list = (await (await fetch(`/api/spaces/${encodeURIComponent(space)}/modules`)).json()).modules as ModuleEntry[];
        const module = list.find((m) => m.name === name || m.id === name);
        if (!module) throw new Error(`No Module ${name} in ${space}`);
        if (gone) return;
        view = createModuleView({
          root: root.current,
          title: title.current,
          meta: meta.current,
          slot: slot.current,
          close: close.current,
          onChange: () => {},
          loadModule: (s: string, m: ModuleEntry) => import(/* @vite-ignore */ transports.moduleAssetUrl(s, m, "module.js")),
          styleUrl: (s: string, m: ModuleEntry & { styles?: true }) => (m.styles ? transports.moduleAssetUrl(s, m, "module.css") : undefined),
          state: transports.moduleState,
          memory: transports.moduleMemory,
          errand: transports.moduleErrand,
          fetch: transports.moduleFetch,
        });
        await view!.show(space, module);
      } catch (error) {
        setFailed(error instanceof Error ? error.message : String(error));
      }
    })();
    return () => {
      gone = true;
      view?.close?.();
    };
  }, [space, name]);

  return (
    <div className="module-pane" ref={root}>
      <div className="file-head">
        <span className="file-path" ref={title}>{name}</span>
        {tools}
        <button className="act" ref={close} onClick={onClose}>×</button>
      </div>
      <div className="module-meta" ref={meta} />
      {failed && <div className="error" role="alert">{failed}</div>}
      <div className="module-slot" ref={slot} />
    </div>
  );
}
