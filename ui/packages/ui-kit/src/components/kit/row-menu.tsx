import { type KeyboardEvent, useEffect, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";

export interface RowAction {
  label: string;
  onRun: () => void;
  disabled?: boolean;
}

export interface RowMenuState {
  x: number;
  y: number;
  actions: readonly RowAction[];
  /** Row that gets the focus back when the menu closes. */
  origin: HTMLElement;
}

/** The right-click menu of a table row (also the keyboard's menu key). */
export function RowMenu({ state, label, onClose }: { state: RowMenuState; label: string; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const items = () => [...(ref.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [])];

  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    const { width, height } = node.getBoundingClientRect();
    node.style.left = `${Math.max(4, Math.min(state.x, window.innerWidth - width - 4))}px`;
    node.style.top = `${Math.max(4, Math.min(state.y, window.innerHeight - height - 4))}px`;
    node.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
  }, [state]);

  useEffect(() => {
    const outside = (e: Event) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    window.addEventListener("pointerdown", outside);
    window.addEventListener("resize", onClose);
    window.addEventListener("scroll", outside, true);
    return () => {
      window.removeEventListener("pointerdown", outside);
      window.removeEventListener("resize", onClose);
      window.removeEventListener("scroll", outside, true);
    };
  }, [onClose]);

  const onKeyDown = (e: KeyboardEvent) => {
    e.stopPropagation();
    if (e.key === "Escape" || e.key === "Tab") {
      e.preventDefault();
      onClose();
      state.origin.focus();
      return;
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const list = items();
    const at = list.indexOf(document.activeElement as HTMLButtonElement);
    list[(at + (e.key === "ArrowDown" ? 1 : -1) + list.length) % list.length]?.focus();
  };

  return createPortal(
    <div
      ref={ref}
      role="menu"
      aria-label={label}
      dir={document.documentElement.dir || undefined}
      onKeyDown={onKeyDown}
      className="fixed z-50 flex min-w-44 flex-col rounded-lg border bg-popover p-1 text-small text-popover-foreground shadow-md"
    >
      {state.actions.map((a) => (
        <button
          key={a.label}
          type="button"
          role="menuitem"
          disabled={a.disabled}
          className="rounded-md px-2 py-1.5 text-start hover:bg-accent focus-visible:bg-accent focus-visible:outline-none disabled:opacity-50"
          onClick={() => {
            onClose();
            a.onRun();
          }}
        >
          {a.label}
        </button>
      ))}
    </div>,
    document.body,
  );
}
