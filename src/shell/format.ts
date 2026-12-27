import type { Inode } from '../fs/layout';

// The colours that ls uses on Linux. The terminal on the page turns the codes into colours.
export const BLUE = '1;34';
export const GREEN = '1;32';
export const RED = '1;31';
export const paint = (text: string, code: string) => `\x1b[${code}m${text}\x1b[0m`;

export const USERS = ['root', 'user'];
export const userName = (id: number) => USERS[id] ?? String(id);

export function modeText(inode: Pick<Inode, 'type' | 'mode'>): string {
  const bits = [...'rwxrwxrwx'].map((letter, i) => (inode.mode & (0o400 >> i) ? letter : '-')).join('');
  return (inode.type === 'directory' ? 'd' : '-') + bits;
}

export function sizeText(bytes: number): string {
  if (bytes < 1024) return String(bytes);
  const units = ['K', 'M'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value < 10 ? Math.ceil(value * 10) / 10 : Math.ceil(value)}${units[unit]}`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const two = (n: number) => String(n).padStart(2, '0');

export function dateText(seconds: number): string {
  const d = new Date(seconds * 1000);
  return `${MONTHS[d.getMonth()]} ${String(d.getDate()).padStart(2)} ${two(d.getHours())}:${two(d.getMinutes())}`;
}

// How wide a name is on screen. Bangla vowel signs, for example, sit on the letter before them.
export const width = (text: string) => [...text.replace(/\p{Mn}|\p{Me}/gu, '')].length;

// Names side by side in columns, filled from top to bottom, as ls does it.
export function columns(items: { text: string; shown: string }[], total: number): string {
  if (items.length === 0) return '';
  for (let rows = 1; ; rows++) {
    const count = Math.ceil(items.length / rows);
    const widths = Array.from({ length: count }, (_, c) => Math.max(...items.slice(c * rows, (c + 1) * rows).map((i) => width(i.text))));
    if (count > 1 && widths.reduce((sum, w) => sum + w + 2, -2) > total) continue;
    return Array.from({ length: rows }, (_, r) =>
      widths
        .map((w, c) => {
          const item = items[c * rows + r];
          return item ? item.shown + ' '.repeat(c === count - 1 ? 0 : w - width(item.text) + 2) : '';
        })
        .join('')
        .trimEnd(),
    ).join('\n') + '\n';
  }
}
