import {
  type Announcements,
  closestCenter,
  DndContext,
  type DragEndEvent,
  DragOverlay,
  type DragStartEvent,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { rectSortingStrategy, SortableContext, sortableKeyboardCoordinates, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { type MessageKey, useT } from "@sarbast/i18n";
import { Button, cn } from "@sarbast/ui-kit";
import { EyeOff, GripVertical, Plus, RotateCcw, SlidersHorizontal } from "lucide-react";
import { type ReactNode, useState, useSyncExternalStore } from "react";
import { Panel } from "../ui";
import { DASH_WIDTHS, type DashWidth, useDashLayout } from "./layout";

export interface DashItem {
  id: string;
  /** Name shown in toolbars, the "hidden" list and screen-reader announcements. */
  label: string;
  width: DashWidth;
  node: ReactNode;
}

// Literal class names so Tailwind sees them; one column below lg.
const SPAN: Record<DashWidth, string> = {
  s: "lg:col-span-4",
  m: "lg:col-span-6",
  l: "lg:col-span-8",
  full: "lg:col-span-12",
};

const WIDTH_KEY: Record<DashWidth, MessageKey> = {
  s: "core.home.dash.width_s",
  m: "core.home.dash.width_m",
  l: "core.home.dash.width_l",
  full: "core.home.dash.width_full",
};

const REDUCE = "(prefers-reduced-motion: reduce)";

function useReducedMotion(): boolean {
  return useSyncExternalStore(
    (f) => {
      if (typeof window === "undefined" || !window.matchMedia) return () => {};
      const mq = window.matchMedia(REDUCE);
      mq.addEventListener("change", f);
      return () => mq.removeEventListener("change", f);
    },
    () => typeof window !== "undefined" && !!window.matchMedia && window.matchMedia(REDUCE).matches,
    () => false,
  );
}

/** The header button that switches the dashboard between normal and customize mode. */
export function CustomizeButton({ editing, onToggle }: { editing: boolean; onToggle: () => void }) {
  const t = useT();
  return (
    <Button
      variant={editing ? "default" : "outline"}
      size="sm"
      aria-pressed={editing}
      onClick={onToggle}
      data-testid="home-customize"
    >
      <SlidersHorizontal aria-hidden />
      {editing ? t("core.home.dash.done") : t("core.home.dash.customize")}
    </Button>
  );
}

function SortableCard({
  item,
  editing,
  reduced,
  onHide,
  onResize,
  width,
}: {
  item: DashItem;
  editing: boolean;
  reduced: boolean;
  width: DashWidth;
  onHide: () => void;
  onResize: (w: DashWidth) => void;
}) {
  const t = useT();
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
    id: item.id,
    transition: reduced ? null : { duration: 220, easing: "cubic-bezier(0.2, 0, 0, 1)" },
  });
  const style = {
    transform: CSS.Translate.toString(transform),
    transition: reduced ? undefined : transition,
  };
  const grip = (
    <button
      type="button"
      ref={setActivatorNodeRef}
      {...attributes}
      {...listeners}
      aria-label={t("core.home.dash.drag", { name: item.label })}
      data-testid={`dash-handle-${item.id}`}
      className={cn(
        "inline-flex size-7 cursor-grab touch-none items-center justify-center rounded-md text-muted-foreground",
        "hover:bg-accent hover:text-accent-foreground focus-visible:outline-2 focus-visible:outline-ring active:cursor-grabbing",
        !editing &&
          "absolute -top-3 start-3 z-10 border bg-card opacity-0 shadow-sm group-focus-within/card:opacity-100 group-hover/card:opacity-100",
      )}
    >
      <GripVertical className="size-4" aria-hidden />
    </button>
  );
  return (
    <div
      ref={setNodeRef}
      style={style}
      data-testid={`dash-item-${item.id}`}
      data-dragging={isDragging || undefined}
      className={cn(
        "group/card relative flex min-w-0 flex-col rounded-xl",
        SPAN[width],
        editing && "gap-2 p-2 outline-2 outline-dashed -outline-offset-2 outline-border",
        isDragging && "z-20 opacity-40",
      )}
    >
      {editing ? (
        <div className="flex min-w-0 items-center gap-1" data-testid={`dash-toolbar-${item.id}`}>
          {grip}
          <span className="me-auto min-w-0 truncate px-1 text-small font-medium">{item.label}</span>
          <div
            role="group"
            aria-label={t("core.home.dash.width_group", { name: item.label })}
            className="flex shrink-0 rounded-md border p-0.5"
          >
            {DASH_WIDTHS.map((w) => (
              <Button
                key={w}
                size="sm"
                variant={w === width ? "default" : "ghost"}
                className="h-6 px-1.5 text-small"
                aria-pressed={w === width}
                onClick={() => onResize(w)}
                data-testid={`dash-width-${item.id}-${w}`}
              >
                {t(WIDTH_KEY[w])}
              </Button>
            ))}
          </div>
          <Button
            size="sm"
            variant="ghost"
            className="size-7 shrink-0 p-0"
            onClick={onHide}
            aria-label={t("core.home.dash.hide_item", { name: item.label })}
            data-testid={`dash-hide-${item.id}`}
          >
            <EyeOff aria-hidden />
          </Button>
        </div>
      ) : (
        grip
      )}
      <div className={cn("relative flex min-w-0 flex-1 flex-col", editing && "select-none")}>
        <div className="flex min-w-0 flex-1 flex-col [&>*]:flex-1" inert={editing || undefined}>
          {item.node}
        </div>
        {editing ? (
          // whole-card drag in customize mode: the card body is only a drag surface
          <div className="absolute inset-0 cursor-grab touch-none active:cursor-grabbing" aria-hidden {...listeners} />
        ) : null}
      </div>
    </div>
  );
}

/** The customizable home dashboard: drag to reorder, resize, hide and bring back cards. */
export function DashboardGrid({ items, editing }: { items: readonly DashItem[]; editing: boolean }) {
  const t = useT();
  const reduced = useReducedMotion();
  const { layout, move, resize, hide, show, reset } = useDashLayout(items);
  const [activeId, setActiveId] = useState<string | null>(null);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const byId = new Map(items.map((i) => [i.id, i]));
  const name = (id: string | number) => byId.get(String(id))?.label ?? String(id);
  const visible = layout.order.filter((id) => byId.has(id) && !layout.hidden.includes(id));
  const hiddenItems = layout.hidden.map((id) => byId.get(id)).filter((i): i is DashItem => !!i);
  const active = activeId ? byId.get(activeId) : undefined;

  const announcements: Announcements = {
    onDragStart: ({ active: a }) => t("core.home.dash.announce_start", { name: name(a.id) }),
    onDragOver: ({ active: a, over }) =>
      over ? t("core.home.dash.announce_over", { name: name(a.id), target: name(over.id) }) : undefined,
    onDragEnd: ({ active: a, over }) =>
      over ? t("core.home.dash.announce_end", { name: name(a.id), target: name(over.id) }) : undefined,
    onDragCancel: ({ active: a }) => t("core.home.dash.announce_cancel", { name: name(a.id) }),
  };

  const onDragStart = (e: DragStartEvent) => setActiveId(String(e.active.id));
  const onDragEnd = (e: DragEndEvent) => {
    setActiveId(null);
    if (e.over && e.active.id !== e.over.id) move(String(e.active.id), String(e.over.id));
  };

  return (
    <div className="flex flex-col gap-4">
      {editing ? (
        <Panel
          title={t("core.home.dash.hidden_title")}
          testId="home-customize-panel"
          actions={
            <Button variant="outline" size="sm" onClick={reset} data-testid="home-layout-reset">
              <RotateCcw aria-hidden />
              {t("core.home.dash.reset")}
            </Button>
          }
        >
          <p className="text-small text-muted-foreground">{t("core.home.dash.edit_hint")}</p>
          {hiddenItems.length === 0 ? (
            <p className="text-small text-muted-foreground" data-testid="home-hidden-empty">
              {t("core.home.dash.hidden_empty")}
            </p>
          ) : (
            <ul className="flex flex-wrap gap-2" data-testid="home-hidden-list">
              {hiddenItems.map((i) => (
                <li key={i.id}>
                  <Button variant="outline" size="sm" onClick={() => show(i.id)} data-testid={`dash-show-${i.id}`}>
                    <Plus aria-hidden />
                    {t("core.home.dash.add", { name: i.label })}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      ) : null}
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragStart={onDragStart}
        onDragEnd={onDragEnd}
        onDragCancel={() => setActiveId(null)}
        accessibility={{
          announcements,
          screenReaderInstructions: { draggable: t("core.home.dash.sr_instructions") },
        }}
      >
        <SortableContext items={visible} strategy={rectSortingStrategy}>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12" data-testid="home-dashboard">
            {visible.map((id) => {
              const item = byId.get(id);
              if (!item) return null;
              return (
                <SortableCard
                  key={id}
                  item={item}
                  editing={editing}
                  reduced={reduced}
                  width={layout.widths[id] ?? item.width}
                  onHide={() => hide(id)}
                  onResize={(w) => resize(id, w)}
                />
              );
            })}
          </div>
        </SortableContext>
        <DragOverlay dropAnimation={reduced ? null : undefined}>
          {active ? (
            <div
              className={cn(
                "rounded-xl bg-background shadow-xl ring-1 ring-border",
                !reduced && "scale-[1.02] transition-transform",
              )}
            >
              {active.node}
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>
    </div>
  );
}
