"use client";

import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import GridLayout, { useContainerWidth, type Layout } from "react-grid-layout";
import "react-grid-layout/css/styles.css";

// react-grid-layout v2: GridLayout needs an explicit pixel width (no built-in
// WidthProvider on the default export), so useContainerWidth measures the
// overlay wrapper. The grid floats over the pinned map — the wrapper is
// click-through (pointer-events:none, set in globals.css) and only the tiles
// capture pointer events, so the map stays draggable in the gaps.

const STORAGE_KEY = "dashboardLayout.v1";

// Per-role default layouts (PRD UI-5 / UX_DESIGN §3.1). Scoped to the three
// roles the RBAC actually has (admin/operator/viewer) rather than the
// finer-grained personas the UX doc sketches, since the backend has no such
// roles. operator = dispatch-focused (tall Alerts on top); viewer = monitor
// (tall Recommendations); admin = balanced.
// ponytail: one shared localStorage key across roles on a browser, so the
// last saved layout wins regardless of who's logged in — fine until there's
// real per-user server storage (deferred with the DB).
const ROLE_LAYOUTS: Record<string, Layout> = {
  admin: [
    { i: "layers", x: 0, y: 0, w: 2, h: 2 },
    { i: "situation", x: 0, y: 2, w: 3, h: 3 },
    { i: "resources", x: 0, y: 5, w: 3, h: 5 },
    { i: "citizen", x: 0, y: 10, w: 3, h: 4 },
    { i: "alerts", x: 9, y: 0, w: 3, h: 5 },
    { i: "recs", x: 9, y: 5, w: 3, h: 5 },
  ],
  operator: [
    { i: "layers", x: 0, y: 0, w: 2, h: 2 },
    { i: "situation", x: 0, y: 2, w: 3, h: 3 },
    { i: "resources", x: 0, y: 5, w: 3, h: 5 },
    { i: "citizen", x: 0, y: 10, w: 3, h: 4 },
    { i: "alerts", x: 9, y: 0, w: 3, h: 7 },
    { i: "recs", x: 9, y: 7, w: 3, h: 4 },
  ],
  viewer: [
    { i: "layers", x: 0, y: 0, w: 2, h: 2 },
    { i: "situation", x: 0, y: 2, w: 3, h: 3 },
    { i: "resources", x: 0, y: 5, w: 3, h: 5 },
    { i: "citizen", x: 0, y: 10, w: 3, h: 4 },
    { i: "alerts", x: 9, y: 0, w: 3, h: 4 },
    { i: "recs", x: 9, y: 4, w: 3, h: 7 },
  ],
};

function defaultForRole(role: string): Layout {
  return ROLE_LAYOUTS[role] ?? ROLE_LAYOUTS.admin;
}

function loadLayout(role: string): Layout {
  if (typeof window === "undefined") return defaultForRole(role);
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return JSON.parse(raw);
  } catch {
    /* fall through to the role default */
  }
  return defaultForRole(role);
}

export interface TileDef {
  key: string;
  title: string;
  content: ReactNode;
  // Optional status shown at the right of the tile header (e.g. connection state).
  badge?: ReactNode;
  // Nothing to show yet: outside edit mode the tile collapses to a single row
  // (header + one-line empty message) instead of a tall blank box.
  empty?: boolean;
}

const COLLAPSED_ROWS = 1;

export default function DashboardGrid({
  tiles,
  editMode,
  role,
}: {
  tiles: TileDef[];
  editMode: boolean;
  role: string;
}) {
  const { width, containerRef, mounted } = useContainerWidth();
  const isMobile = useIsMobile();
  const [layout, setLayout] = useState<Layout>(() => defaultForRole(role));

  useEffect(() => {
    // Layout lives in localStorage, which only exists after mount.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLayout(loadLayout(role));
  }, [role]);

  // Collapsed heights are display-only: edit mode shows (and saves) the real
  // sizes, so an empty tile keeps its configured height once data arrives.
  const emptyKeys = new Set(tiles.filter((t) => t.empty).map((t) => t.key));
  const displayLayout: Layout = editMode
    ? layout
    : layout.map((item) => (emptyKeys.has(item.i) ? { ...item, h: Math.min(item.h, COLLAPSED_ROWS) } : item));

  function persist(next: Layout) {
    // Only user drags/resizes (edit mode) are saved; outside it the grid
    // reports the collapsed/compacted display layout, which must not
    // overwrite the stored one.
    if (!editMode) return;
    setLayout(next);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      /* localStorage full/unavailable — layout just won't persist */
    }
  }

  // Phones: a 12-column floating grid leaves ~90px-wide tiles, so below md
  // the tiles stack full-width in a scrollable sheet under the map instead.
  // Layout editing is desktop-only (the toggle is hidden below md).
  if (isMobile) {
    return (
      <div className="absolute inset-x-0 bottom-0 top-[45%] z-30 flex flex-col gap-console-sm overflow-y-auto border-t border-console-outline-variant/40 bg-console-surface/95 p-console-sm backdrop-blur-xl">
        {tiles.map((tile) => (
          <div key={tile.key} className={tile.empty ? "" : "max-h-80"}>
            <TileCard tile={tile} editMode={false} />
          </div>
        ))}
      </div>
    );
  }

  // top-12 leaves a toolbar strip for the "Edit layout" button so it can
  // never sit on top of a tile header, whatever layout is saved.
  return (
    <div
      ref={containerRef}
      className="pointer-events-none absolute inset-x-0 top-12 bottom-0 z-30"
    >
      {mounted && width > 0 && (
        <GridLayout
          width={width}
          layout={displayLayout}
          onLayoutChange={persist}
          gridConfig={{ cols: 12, rowHeight: 72, margin: [12, 12] }}
          dragConfig={{ enabled: editMode, handle: ".tile-handle" }}
          resizeConfig={{ enabled: editMode, handles: ["se"] }}
        >
          {tiles.map((tile) => (
            <div key={tile.key} className="pointer-events-auto">
              <TileCard tile={tile} editMode={editMode} />
            </div>
          ))}
        </GridLayout>
      )}
    </div>
  );
}

function TileCard({ tile, editMode }: { tile: TileDef; editMode: boolean }) {
  return (
    <div
      className={`flex h-full max-h-[inherit] flex-col overflow-hidden rounded-[10px] border border-console-outline-variant/40 bg-console-surface/90 shadow-lg backdrop-blur-xl ${
        editMode ? "outline-2 outline-dashed outline-console-primary" : ""
      }`}
    >
      <div
        className={`tile-handle flex items-center justify-between border-b border-console-outline-variant/20 px-console-md py-console-sm ${
          editMode ? "cursor-move bg-console-surface-container/50" : ""
        }`}
      >
        {/* Badge sits next to the title, not at the far right, so the
            floating "Edit layout" button never covers it. */}
        <span className="flex items-center gap-console-sm">
          <span className="font-console-label-caps text-console-label-caps uppercase text-console-on-surface-variant">
            {tile.title}
          </span>
          {tile.badge}
        </span>
        {editMode && (
          <span className="text-console-on-surface-variant" aria-hidden>
            ⠿
          </span>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-console-md pb-console-md">{tile.content}</div>
    </div>
  );
}

const MOBILE_QUERY = "(max-width: 767px)";

function useIsMobile(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const mq = window.matchMedia(MOBILE_QUERY);
      mq.addEventListener("change", onChange);
      return () => mq.removeEventListener("change", onChange);
    },
    () => window.matchMedia(MOBILE_QUERY).matches,
    () => false
  );
}
