import type { EditorView } from "@tiptap/pm/view";

/**
 * Runs an action that focuses or edits the editor, then puts every scroll container
 * around it back where it was.
 */
export function keepScroll(view: EditorView, action: () => void): void {
  const saved: { node: HTMLElement; top: number; left: number }[] = [];
  for (let node: Node | null = view.dom; node; node = node.parentNode) {
    if (node instanceof HTMLElement) {
      saved.push({ node, top: node.scrollTop, left: node.scrollLeft });
    }
  }
  action();
  for (const { node, top, left } of saved) {
    if (node.scrollTop !== top) node.scrollTop = top;
    if (node.scrollLeft !== left) node.scrollLeft = left;
  }
}
