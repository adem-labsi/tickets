// Short messages in a corner (errors, confirmations). Rendered by Toast.svelte in the shell.
export type ToastKind = 'info' | 'success' | 'error';
export interface ToastItem {
  id: number;
  kind: ToastKind;
  text: string;
}

class Toasts {
  items = $state<ToastItem[]>([]);
  #next = 1;

  push(kind: ToastKind, text: string, ms = kind === 'error' ? 8000 : 4000): number {
    const id = this.#next++;
    this.items = [...this.items, { id, kind, text }];
    if (ms > 0) setTimeout(() => this.dismiss(id), ms);
    return id;
  }

  dismiss(id: number): void {
    this.items = this.items.filter((x) => x.id !== id);
  }
}

export const toasts = new Toasts();
