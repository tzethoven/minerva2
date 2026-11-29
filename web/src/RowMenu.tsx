/**
 * A sidebar row's ⋯ menu: Rename (in place) and Archive or Unarchive. Shown on hover or
 * focus with a mouse, always on a touch screen, and open on the row it belongs to only.
 */

import { type ReactNode, useEffect, useRef, useState } from "react";

export function ConversationRow({
  title,
  archived,
  on,
  onOpen,
  onRename,
  onArchive,
  children,
}: {
  title: string;
  archived: boolean;
  on: boolean;
  onOpen: () => void;
  onRename: (title: string) => Promise<boolean | undefined>;
  onArchive: (archived: boolean) => void;
  children?: ReactNode;
}) {
  const [menu, setMenu] = useState(false);
  // Opens upward near the bottom of the scrolling list, so it isn't cut off there.
  const [up, setUp] = useState(false);
  const [renaming, setRenaming] = useState<string | undefined>();
  const wrap = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menu) return;
    const away = (e: Event) => !wrap.current?.contains(e.target as Node) && setMenu(false);
    const key = (e: KeyboardEvent) => e.key === "Escape" && setMenu(false);
    addEventListener("pointerdown", away);
    addEventListener("keydown", key);
    return () => {
      removeEventListener("pointerdown", away);
      removeEventListener("keydown", key);
    };
  }, [menu]);

  if (renaming !== undefined) {
    return (
      <form
        className="row-rename"
        onSubmit={async (e) => {
          e.preventDefault();
          if (await onRename(renaming)) setRenaming(undefined);
        }}
      >
        <input
          autoFocus
          value={renaming}
          maxLength={80}
          onChange={(e) => setRenaming(e.target.value)}
          onKeyDown={(e) => e.key === "Escape" && setRenaming(undefined)}
          onBlur={() => setRenaming(undefined)}
          aria-label="New title"
        />
      </form>
    );
  }
  return (
    <div className={`row-wrap ${menu ? "menu-open" : ""}`} ref={wrap}>
      <button className={`row ${archived ? "archived" : ""} ${on ? "on" : ""}`} onClick={onOpen}>
        <span className="row-title">{title}</span>
        {children}
      </button>
      <button className="row-more" aria-label="More" aria-haspopup="menu" aria-expanded={menu} onClick={() => {
          const row = wrap.current?.getBoundingClientRect();
          const list = wrap.current?.closest(".side-list")?.getBoundingClientRect();
          setUp(Boolean(row && list && list.bottom - row.bottom < 96));
          setMenu(!menu);
        }}>
        <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true">
          <circle cx="5" cy="12" r="1.8" />
          <circle cx="12" cy="12" r="1.8" />
          <circle cx="19" cy="12" r="1.8" />
        </svg>
      </button>
      {menu && (
        <div className={`row-menu ${up ? "up" : ""}`} role="menu">
          <button role="menuitem" onClick={() => (setMenu(false), setRenaming(title))}>
            Rename
          </button>
          <button role="menuitem" onClick={() => (setMenu(false), onArchive(!archived))}>
            {archived ? "Unarchive" : "Archive"}
          </button>
        </div>
      )}
    </div>
  );
}
