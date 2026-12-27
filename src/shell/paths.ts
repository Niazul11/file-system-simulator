import { splitPath } from '../fs/file-system';

export const HOME = '/home/user';
export const TRASH = `${HOME}/.local/share/Trash`;

export const baseName = (path: string) => splitPath(path).at(-1) ?? '/';
export const join = (folder: string, name: string) => (folder.endsWith('/') ? folder + name : `${folder}/${name}`);

export function parentOf(path: string): string {
  const parts = splitPath(path);
  parts.pop();
  const parent = parts.join('/');
  return path.startsWith('/') ? `/${parent}` : parent || '.';
}
