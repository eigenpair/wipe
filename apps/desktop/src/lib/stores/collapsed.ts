// Collapsed lists in the board UI.
//
// A list you rarely read (a finished one, say) can be folded to a narrow strip
// that keeps its name and ticket count. That is a view preference, not board
// state: like watches it is kept per board and per browser (localStorage), so it
// changes nothing for teammates or agents and never touches `.wipe/`.
import { writable, get } from 'svelte/store';

function key(project: string | null): string {
  return `wipe:collapsed:${project ?? ''}`;
}

function load(project: string | null): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(key(project)) ?? '[]');
    return Array.isArray(raw) ? raw.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

/** Ids of the current board's collapsed lists. */
export const collapsed = writable<string[]>([]);
let collapsedProject: string | null = null;

/** Switch to (and load) the collapsed lists of `project`. */
export function useCollapsedOf(project: string | null): void {
  collapsedProject = project;
  collapsed.set(load(project));
}

/** Collapse an expanded list, expand a collapsed one. */
export function toggleCollapsed(listId: string): void {
  const now = get(collapsed);
  const next = now.includes(listId) ? now.filter((x) => x !== listId) : [...now, listId];
  collapsed.set(next);
  try {
    if (next.length) localStorage.setItem(key(collapsedProject), JSON.stringify(next));
    else localStorage.removeItem(key(collapsedProject));
  } catch {
    /* best-effort */
  }
}
