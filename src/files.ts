// What the page needs to know about the files of a folder.
import type { Inode } from './fs/layout';
import { join } from './shell/paths';
import type { Shell } from './shell/shell';

export interface Item {
  name: string; // in search results this is the path below the current folder
  path: string;
  info: Inode;
}

const compare = new Intl.Collator('en', { numeric: true, sensitivity: 'base' }).compare;
const byName = (a: Item, b: Item) => Number(b.info.type === 'directory') - Number(a.info.type === 'directory') || compare(a.name, b.name);

export function listItems(shell: Shell, hidden: boolean): Item[] {
  return shell.fs
    .list(shell.cwd)
    .filter((e) => hidden || !e.name.startsWith('.'))
    .map((e) => ({ name: e.name, path: join(shell.cwd, e.name), info: e.info }))
    .sort(byName);
}

export function searchItems(shell: Shell, words: string, hidden: boolean): Item[] {
  const wanted = words.trim().toLowerCase();
  const found: Item[] = [];
  const visit = (folder: string, below: string) => {
    let entries: ReturnType<Shell['fs']['list']>;
    try {
      entries = shell.fs.list(folder);
    } catch {
      return; // a folder that this user may not read
    }
    for (const e of entries) {
      if (!hidden && e.name.startsWith('.')) continue;
      const item = { name: below + e.name, path: join(folder, e.name), info: e.info };
      if (e.name.toLowerCase().includes(wanted)) found.push(item);
      if (e.info.type === 'directory') visit(item.path, `${item.name}/`);
    }
  };
  visit(shell.cwd, '');
  return found.sort(byName);
}

const IMAGES: Record<string, string> = {
  svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
};
const endOf = (path: string) => path.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? '';

export const imageType = (path: string): string | undefined => IMAGES[endOf(path)];

const LABELS: Record<string, [string, string, string]> = {
  sh: ['SH', '#2e7d32', 'Shell script'], md: ['MD', '#4a5a9e', 'Markdown text'], c: ['C', '#1f6fb2', 'C code'], cpp: ['C++', '#1f6fb2', 'C++ code'],
  py: ['PY', '#2b6a99', 'Python code'], js: ['JS', '#a67c00', 'JavaScript code'], html: ['HTML', '#c2410c', 'Web page'], css: ['CSS', '#7b3fa0', 'Style sheet'],
  json: ['JSON', '#5b6470', 'Data'], csv: ['CSV', '#2e7d32', 'Table'], pdf: ['PDF', '#b3261e', 'PDF document'], zip: ['ZIP', '#5b6470', 'Archive'],
};

export function kindOf(item: Item): { label?: string; color?: string; name: string } {
  if (item.info.type === 'directory') return { name: 'Folder' };
  if (imageType(item.path)) return { label: 'IMG', color: '#8c3b6b', name: 'Picture' };
  const [label, color, name] = LABELS[endOf(item.path)] ?? [];
  return name ? { label, color, name } : { name: 'Text file' };
}

const formatter = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
export const dateLabel = (seconds: number) => formatter.format(seconds * 1000);

export function sizeLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} ${bytes === 1 ? 'byte' : 'bytes'}`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export const isText = (bytes: Uint8Array) => {
  if (bytes.includes(0)) return false;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return true;
  } catch {
    return false;
  }
};

export function download(name: string, bytes: Uint8Array) {
  const url = URL.createObjectURL(new Blob([bytes.slice()]));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
