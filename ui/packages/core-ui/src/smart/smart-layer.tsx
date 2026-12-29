/**
 * Listens on the whole app of the shop edition: a picture dropped on the window or pasted goes to the
 * smart box, and a barcode scanner's burst of keys outside any field goes to the counter.
 */
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { useEffect } from "react";

import { useShop } from "../shop";
import { setIntake } from "./intake";

const picture = (files: FileList | null | undefined): File | undefined =>
  Array.from(files ?? []).find((f) => f.type.startsWith("image/"));

const typing = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement && !!target.closest("input, textarea, select, [contenteditable=true]");

/** A scanner types the whole code within a few milliseconds per key and ends with Enter. */
const SCAN_GAP_MS = 50;

export function SmartLayer() {
  const shop = useShop();
  const navigate = useNavigate();
  const path = useRouterState({ select: (s) => s.location.pathname });

  useEffect(() => {
    if (!shop) return;
    const take = (file: File) => {
      setIntake({ image: file });
      void navigate({ to: "/smart" });
    };
    // A screen with its own drop or paste zone has already taken the event.
    const over = (e: DragEvent) => {
      if (!e.defaultPrevented && e.dataTransfer?.types.includes("Files")) e.preventDefault();
    };
    const drop = (e: DragEvent) => {
      if (e.defaultPrevented) return;
      const file = picture(e.dataTransfer?.files);
      if (!file) return;
      e.preventDefault();
      take(file);
    };
    const paste = (e: ClipboardEvent) => {
      if (e.defaultPrevented) return;
      const file = picture(e.clipboardData?.files);
      // Text pasted into a field stays text, even when the clipboard also holds its picture.
      if (!file || (typing(e.target) && e.clipboardData?.types.includes("text/plain"))) return;
      e.preventDefault();
      take(file);
    };
    let code = "";
    let last = 0;
    const key = (e: KeyboardEvent) => {
      if (typing(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "Enter") {
        const scanned = code;
        code = "";
        // The counter reads its own scans.
        if (scanned.length < 6 || e.timeStamp - last > SCAN_GAP_MS || path === "/counter") return;
        e.preventDefault();
        setIntake({ scan: scanned });
        void navigate({ to: "/counter" });
        return;
      }
      if (e.key.length !== 1) return;
      code = e.timeStamp - last > SCAN_GAP_MS ? e.key : code + e.key;
      last = e.timeStamp;
    };
    window.addEventListener("dragover", over);
    window.addEventListener("drop", drop);
    window.addEventListener("paste", paste);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("dragover", over);
      window.removeEventListener("drop", drop);
      window.removeEventListener("paste", paste);
      window.removeEventListener("keydown", key);
    };
  }, [shop, navigate, path]);

  return null;
}
