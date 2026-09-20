import { invoke } from "@tauri-apps/api/core";

export interface DirEntry { name: string; path: string; kind: "dir" | "zip" | "file"; size: number }
export interface ZipMember { name: string; index: number; size: number }
export interface OpenedFile { id: number; lines: number; /** plain file the pages are read from (a ZIP member is extracted here) */ file: string }

export const listDir = (path: string) => invoke<DirEntry[]>("disk_list_dir", { path });
export const listZip = (path: string) => invoke<ZipMember[]>("disk_list_zip", { path });
export const diskOpen = (path: string, member: number | null) => invoke<OpenedFile>("disk_open", { path, member });
export const diskRead = (id: number, from: number, count: number) => invoke<string[]>("disk_read", { id, from, count });
export const diskClose = (id: number) => invoke("disk_close", { id });

/** lines per page read — typical page ≈ 100 KB, worst case 500 × 64 KB */
export const PAGE = 500;

/** page numbers covering line indexes [from, to) */
export function pagesFor(from: number, to: number, page = PAGE): number[] {
  const out: number[] = [];
  for (let p = Math.floor(Math.max(0, from) / page); p * page < to; p++) out.push(p);
  return out;
}

/** insertion-ordered LRU: reads move a page to the back, the front is evicted */
export class PageCache<T> {
  private map = new Map<number, T>();
  constructor(private cap = 40) {}
  get(page: number): T | undefined {
    const v = this.map.get(page);
    if (v !== undefined) { this.map.delete(page); this.map.set(page, v); }
    return v;
  }
  has(page: number) { return this.map.has(page); }
  set(page: number, value: T) {
    this.map.delete(page);
    this.map.set(page, value);
    while (this.map.size > this.cap) this.map.delete(this.map.keys().next().value as number);
  }
  clear() { this.map.clear(); }
}
