/** The screen lock survives a reload and the back button: it is a flag on this device, not a route. */
const KEY = "sarbast.locked";

export function isLocked(): boolean {
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

export function setLocked(locked: boolean): void {
  try {
    if (locked) localStorage.setItem(KEY, "1");
    else localStorage.removeItem(KEY);
  } catch {
    /* storage blocked: the lock then lasts until the page reloads */
  }
}
