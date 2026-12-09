// Short messages in a corner (errors, confirmations). Rendered by Toast.svelte in the shell.
export type toast_kind = 'info' | 'success' | 'error';
export interface toast_item {
  id: number;
  kind: toast_kind;
  text: string;
}

class toasts_t {
  items = $state<toast_item[]>([]);
  #next = 1;

  push(kind: toast_kind, text: string, ms = kind === 'error' ? 8000 : 4000): number {
    const id = this.#next++;
    this.items = [...this.items, { id, kind, text }];
    if (ms > 0) setTimeout(() => this.dismiss(id), ms);
    return id;
  }

  dismiss(id: number): void {
    this.items = this.items.filter((x) => x.id !== id);
  }
}

export const toasts = new toasts_t();
