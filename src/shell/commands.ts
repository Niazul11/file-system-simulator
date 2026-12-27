// Every command of the terminal. Each one gets its arguments and what came through the pipe, and returns its output.
import { check, repair } from '../fs/check';
import { BLOCK_SIZE } from '../fs/disk';
import { EXISTS, FsError, IS_DIRECTORY, NOT_DIRECTORY, splitPath } from '../fs/file-system';
import { BLUE, columns, dateText, GREEN, modeText, paint, RED, sizeText, userName, USERS } from './format';
import { globToRegExp } from './parse';
import { baseName, join, parentOf, TRASH } from './paths';
import type { Shell } from './shell';

export class CommandProblem extends Error {
  constructor(
    message: string,
    readonly code = 1,
  ) {
    super(message);
  }
}

export interface Context {
  shell: Shell;
  name: string;
  args: string[];
  input: string | null; // from a pipe or <, otherwise null
  toScreen: boolean; // false when the output goes into a pipe or file
  fail: (problem: unknown) => void; // reports a problem and carries on with the next file
}

type Run = (context: Context) => string | void;

// Splits "-la docs" into letters and names. "--" ends the options.
function options({ args }: Context, allowed: string, words: Record<string, string> = {}) {
  const flags = new Set<string>();
  const names: string[] = [];
  let open = true;
  for (const arg of args) {
    if (open && arg === '--') open = false;
    else if (open && arg.startsWith('--')) {
      const letter = words[arg.slice(2)];
      if (!letter) throw new CommandProblem(`unrecognized option '${arg}'`, 2);
      flags.add(letter);
    } else if (open && /^-./.test(arg)) {
      for (const letter of arg.slice(1)) {
        if (!allowed.includes(letter)) throw new CommandProblem(`invalid option -- '${letter}'`, 2);
        flags.add(letter);
      }
    } else names.push(arg);
  }
  return { flags, names };
}

function needNames(names: string[], count = 1) {
  if (names.length === 0) throw new CommandProblem('missing operand');
  if (names.length < count) throw new CommandProblem(`missing destination file operand after '${names[0]}'`);
}

const lines = (text: string) => (text === '' ? [] : text.replace(/\n$/, '').split('\n'));
const unlines = (list: string[]) => list.map((line) => `${line}\n`).join('');

// The text of all named files, or of the pipe when there are none.
function* inputs(context: Context, names: string[]): Generator<{ name: string; text: string }> {
  if (names.length === 0) {
    if (context.input === null) throw new CommandProblem('give a file name, or send text with |');
    yield { name: '', text: context.input };
  }
  for (const name of names) {
    try {
      yield { name, text: name === '-' ? (context.input ?? '') : context.shell.readText(name) };
    } catch (problem) {
      context.fail(problem);
    }
  }
}

const each = (context: Context, names: string[], work: (name: string) => void) => {
  for (const name of names) {
    try {
      work(name);
    } catch (problem) {
      context.fail(problem);
    }
  }
};

// Copies or moves: the last name is a folder to put things into, or the new name of a single file.
function transfer(context: Context, names: string[], work: (from: string, to: string) => void) {
  needNames(names, 2);
  const { shell } = context;
  const target = names[names.length - 1];
  const intoFolder = shell.isDirectory(target);
  if (!intoFolder && names.length > 2) throw new FsError(`target '${target}'`, NOT_DIRECTORY);
  each(context, names.slice(0, -1), (from) => {
    const to = intoFolder ? join(target, baseName(shell.absolute(from))) : target;
    shell.fs.stat(shell.absolute(from)); // a missing file is reported under its own name
    work(from, to);
  });
}

function parseMode(text: string, old: number): number {
  if (/^[0-7]{3,4}$/.test(text)) return parseInt(text, 8) & 0o777;
  let mode = old;
  for (const part of text.split(',')) {
    const match = part.match(/^([ugoa]*)([+=-])([rwx]*)$/);
    if (!match) throw new CommandProblem(`invalid mode: '${text}'`);
    const [, who, how, what] = match;
    const bits = (what.includes('r') ? 4 : 0) | (what.includes('w') ? 2 : 0) | (what.includes('x') ? 1 : 0);
    for (const [letter, shift] of [['u', 6], ['g', 3], ['o', 0]] as const) {
      if (who && !who.includes(letter) && !who.includes('a')) continue;
      if (how === '+') mode |= bits << shift;
      else if (how === '-') mode &= ~(bits << shift);
      else mode = (mode & ~(7 << shift)) | (bits << shift);
    }
  }
  return mode;
}

const ls: Run = (context) => {
  const { shell, toScreen } = context;
  const { flags, names } = options(context, 'laAhR1trSdi', { all: 'a', recursive: 'R', 'human-readable': 'h', reverse: 'r' });
  type Item = { name: string; number: number } & Omit<ReturnType<Shell['fs']['stat']>, 'number'>;
  const item = (name: string, path: string): Item => ({ ...shell.fs.stat(path), name });

  const sort = (items: Item[]) => {
    const plain = (name: string) => name.replace(/^\.+/, '').toLowerCase();
    items.sort((a, b) => plain(a.name).localeCompare(plain(b.name)));
    if (flags.has('t')) items.sort((a, b) => b.modified - a.modified);
    if (flags.has('S')) items.sort((a, b) => b.size - a.size);
    return flags.has('r') ? items.reverse() : items;
  };
  const show = (i: Item) => {
    const text = toScreen && /[\s'"$&|;<>*?()]/.test(i.name) ? `'${i.name}'` : i.name;
    const number = flags.has('i') ? `${i.number} ` : '';
    const color = i.type === 'directory' ? BLUE : i.mode & 0o111 ? GREEN : '';
    return { text: number + text, shown: number + (toScreen && color ? paint(text, color) : text) };
  };
  const print = (items: Item[], total: boolean) => {
    if (!flags.has('l')) return toScreen && !flags.has('1') ? columns(items.map(show), shell.columns) : unlines(items.map((i) => show(i).shown));
    const size = (i: Item) => (flags.has('h') ? sizeText(i.size) : String(i.size));
    const wide = (values: string[]) => Math.max(0, ...values.map((v) => v.length));
    const [links, owner, sizes] = [wide(items.map((i) => String(i.links))), wide(items.map((i) => userName(i.owner))), wide(items.map(size))];
    const rows = items.map((i) => {
      const who = userName(i.owner).padEnd(owner);
      return `${modeText(i)} ${String(i.links).padStart(links)} ${who} ${who} ${size(i).padStart(sizes)} ${dateText(i.modified)} ${show(i).shown}`;
    });
    const blocks = items.reduce((sum, i) => sum + i.blocks.length + (i.indirect ? 1 : 0), 0);
    return unlines(total ? [`total ${flags.has('h') ? sizeText(blocks * BLOCK_SIZE) : blocks}`, ...rows] : rows);
  };

  const files: Item[] = [];
  const folders: string[] = [];
  each(context, names.length > 0 ? names : ['.'], (name) => {
    if (shell.isDirectory(name) && !flags.has('d')) folders.push(name);
    else files.push(item(name, shell.absolute(name)));
  });

  const parts = files.length > 0 ? [print(sort(files), false)] : [];
  const visit = (folder: string) => {
    const path = shell.absolute(folder);
    let items = shell.fs.list(path).map((e): Item => item(e.name, join(path, e.name)));
    if (!flags.has('a') && !flags.has('A')) items = items.filter((i) => !i.name.startsWith('.'));
    sort(items);
    const inside = items.filter((i) => i.type === 'directory').map((i) => join(folder, i.name));
    if (flags.has('a')) items.unshift(item('.', path), item('..', parentOf(path)));
    parts.push((names.length > 1 || flags.has('R') ? `${folder}:\n` : '') + print(items, true));
    if (flags.has('R')) each(context, inside, visit);
  };
  each(context, folders, visit);
  return parts.join('\n');
};

const cp: Run = (context) => {
  const { shell } = context;
  const { flags, names } = options(context, 'rRavnf', { recursive: 'r', verbose: 'v', 'no-clobber': 'n', archive: 'a' });
  const deep = flags.has('r') || flags.has('R') || flags.has('a');
  const out: string[] = [];
  const copy = (from: string, to: string) => {
    const [a, b] = [shell.absolute(from), shell.absolute(to)];
    if (flags.has('n') && shell.fs.exists(b)) return;
    if (a === b) throw new CommandProblem(`'${from}' and '${to}' are the same file`);
    const source = shell.fs.stat(a);
    if (source.type === 'directory') {
      const inside = shell.fs.list(a);
      if (!shell.fs.exists(b)) shell.fs.makeDirectory(b);
      if (flags.has('v')) out.push(`'${from}' -> '${to}'`);
      for (const entry of inside) copy(join(from, entry.name), join(to, entry.name));
    } else {
      const isNew = !shell.fs.exists(b);
      shell.fs.writeFile(b, shell.fs.readFile(a));
      if (isNew && source.mode !== 0o644) shell.fs.setMode(b, source.mode);
      if (flags.has('v')) out.push(`'${from}' -> '${to}'`);
    }
  };
  transfer(context, names, (from, to) => {
    const [a, b] = [shell.absolute(from), shell.absolute(to)];
    if (shell.isDirectory(from)) {
      if (!deep) throw new CommandProblem(`-r not specified; omitting directory '${from}'`);
      if (`${b}/`.startsWith(`${a}/`)) throw new CommandProblem(`cannot copy a directory, '${from}', into itself, '${to}'`);
    }
    copy(from, to);
  });
  return unlines(out);
};

const mv: Run = (context) => {
  const { shell } = context;
  const { flags, names } = options(context, 'vnf', { verbose: 'v', 'no-clobber': 'n' });
  const out: string[] = [];
  transfer(context, names, (from, to) => {
    const [a, b] = [shell.absolute(from), shell.absolute(to)];
    if (flags.has('n') && shell.fs.exists(b)) return;
    if (a === b) throw new CommandProblem(`'${from}' and '${to}' are the same file`);
    shell.fs.rename(a, b);
    shell.moved(a, b);
    if (flags.has('v')) out.push(`renamed '${from}' -> '${to}'`);
  });
  return unlines(out);
};

const rm: Run = (context) => {
  const { shell } = context;
  const { flags, names } = options(context, 'rRfvd', { recursive: 'r', force: 'f', verbose: 'v' });
  if (!flags.has('f')) needNames(names);
  const out: string[] = [];
  each(context, names, (name) => {
    const path = shell.absolute(name);
    if (flags.has('f') && !shell.fs.exists(path)) return;
    if (path === '/') throw new CommandProblem("it is dangerous to operate recursively on '/'");
    if (shell.isDirectory(name)) {
      if (!flags.has('r') && !flags.has('R')) throw new FsError(path, IS_DIRECTORY);
      shell.mustBeOutside(path, name);
      shell.fs.removeTree(path);
    } else shell.fs.removeFile(path);
    if (flags.has('v')) out.push(`removed '${name}'`);
  });
  return unlines(out);
};

// "gio trash" is the command that file managers on Linux use for their trash.
const gio: Run = (context) => {
  const { shell, args } = context;
  const { fs } = shell;
  if (args[0] !== 'trash') throw new CommandProblem('only "gio trash" works here');
  const [files, info] = [`${TRASH}/files`, `${TRASH}/info`];
  for (const folder of [files, info]) shell.makeParents(folder);
  const from = (name: string) => decodeURIComponent(shell.readText(`${info}/${name}.trashinfo`).match(/^Path=(.*)$/m)?.[1] ?? '');

  const [option, ...names] = args.slice(1);
  if (option === '--list') return unlines(fs.list(files).map((e) => `trash:///${e.name}\t${from(e.name)}`));
  if (option === '--empty') {
    for (const folder of [files, info]) for (const e of fs.list(folder)) fs.removeTree(`${folder}/${e.name}`);
    return;
  }
  if (option === '--restore') {
    return each(context, names, (address) => {
      const name = address.replace(/^trash:\/\/\//, '');
      const target = from(name);
      if (fs.exists(target)) throw new FsError(target, EXISTS);
      shell.makeParents(parentOf(target));
      fs.rename(`${files}/${name}`, target);
      fs.removeFile(`${info}/${name}.trashinfo`);
    });
  }
  if (option === undefined) throw new CommandProblem('missing file name');
  each(context, option === '--' ? names : args.slice(1), (name) => {
    const path = shell.absolute(name);
    fs.stat(path);
    if (`${files}/`.startsWith(`${path}/`)) throw new CommandProblem(`${name}: this holds the trash itself`);
    shell.mustBeOutside(path, name);
    const free = shell.freeName(files, baseName(path));
    fs.rename(path, `${files}/${free}`);
    const deleted = new Date().toISOString().slice(0, 19);
    shell.writeText(`${info}/${free}.trashinfo`, `[Trash Info]\nPath=${encodeURI(path)}\nDeletionDate=${deleted}\n`);
  });
};

const find: Run = (context) => {
  const { shell } = context;
  const args = [...context.args];
  const starts: string[] = [];
  while (args.length > 0 && !args[0].startsWith('-')) starts.push(args.shift()!);
  const tests: ((name: string, type: string, size: number) => boolean)[] = [];
  while (args.length > 0) {
    const [option, value] = [args.shift()!, args.shift()];
    if (value === undefined) throw new CommandProblem(`missing argument to '${option}'`);
    if (option === '-name' || option === '-iname') {
      const pattern = globToRegExp(value, option === '-iname' ? 'iu' : 'u');
      tests.push((name) => pattern.test(name));
    } else if (option === '-type') tests.push((_, type) => type === (value === 'd' ? 'directory' : 'file'));
    else throw new CommandProblem(`unknown predicate '${option}'`);
  }
  const out: string[] = [];
  const visit = (path: string) => {
    const info = shell.fs.stat(shell.absolute(path));
    if (tests.every((test) => test(path === '/' ? '/' : (splitPath(path).at(-1) ?? path), info.type, info.size))) out.push(path);
    if (info.type === 'directory') each(context, shell.fs.list(shell.absolute(path)).map((e) => join(path, e.name)), visit);
  };
  each(context, starts.length > 0 ? starts : ['.'], visit);
  return unlines(out);
};

const tree: Run = (context) => {
  const { shell, toScreen } = context;
  const { flags, names } = options(context, 'ad');
  const top = names[0] ?? '.';
  let [folders, files] = [0, 0];
  const out = [toScreen ? paint(top, BLUE) : top];
  const visit = (path: string, indent: string) => {
    const entries = shell.fs.list(path).filter((e) => (flags.has('a') || !e.name.startsWith('.')) && (!flags.has('d') || e.info.type === 'directory'));
    entries.forEach((e, i) => {
      const last = i === entries.length - 1;
      const isFolder = e.info.type === 'directory';
      out.push(`${indent}${last ? '└── ' : '├── '}${toScreen && isFolder ? paint(e.name, BLUE) : e.name}`);
      if (!isFolder) files++;
      else {
        folders++;
        each(context, [join(path, e.name)], (child) => visit(child, indent + (last ? '    ' : '│   ')));
      }
    });
  };
  visit(shell.absolute(top), '');
  const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  return `${unlines(out)}\n${count(folders, 'directory', 'directories')}, ${count(files, 'file', 'files')}\n`;
};

const grep: Run = (context) => {
  const { shell, toScreen } = context;
  const { flags, names } = options(context, 'inrRvclF', { 'ignore-case': 'i', recursive: 'r', count: 'c' });
  const pattern = names.shift();
  if (pattern === undefined) throw new CommandProblem('Usage: grep [-i] [-n] [-r] [-v] [-c] [-l] PATTERN [FILE]...', 2);
  let test: RegExp;
  try {
    test = new RegExp(flags.has('F') ? pattern.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&') : pattern, flags.has('i') ? 'giu' : 'gu');
  } catch {
    throw new CommandProblem('Invalid regular expression', 2);
  }
  const deep = flags.has('r') || flags.has('R');
  const files: string[] = [];
  const collect = (path: string) => {
    if (!shell.isDirectory(path)) return void files.push(path);
    if (!deep) throw new FsError(path, IS_DIRECTORY);
    each(context, shell.fs.list(shell.absolute(path)).map((e) => join(path, e.name)), collect);
  };
  each(context, names.length === 0 && deep ? ['.'] : names, collect);
  if (files.length === 0 && (names.length > 0 || deep)) throw new CommandProblem('', 1);

  const out: string[] = [];
  let found = 0;
  for (const { name, text } of inputs(context, files)) {
    const label = files.length > 1 || deep ? `${name}:` : '';
    const hits = lines(text).flatMap((line, i) => (line.search(test) !== -1) !== flags.has('v') ? [{ line, number: i + 1 }] : []);
    found += hits.length;
    if (flags.has('l')) out.push(...(hits.length > 0 ? [name] : []));
    else if (flags.has('c')) out.push(`${label}${hits.length}`);
    else for (const { line, number } of hits) {
      const shown = toScreen && !flags.has('v') ? line.replace(test, (hit) => (hit ? paint(hit, RED) : '')) : line;
      out.push(`${label}${flags.has('n') ? `${number}:` : ''}${shown}`);
    }
  }
  if (found === 0) context.fail(new CommandProblem('', 1));
  return unlines(out);
};

// head and tail take "-n 5" or "-5".
function ends(context: Context, pick: (all: string[], count: number) => string[]): string {
  const args = [...context.args];
  let count = 10;
  const at = args.findIndex((a) => /^-n?\d*$/.test(a) && a !== '-');
  if (at !== -1) {
    const [option] = args.splice(at, 1);
    const value = option.replace(/^-n?/, '') || args.splice(at, 1)[0];
    if (!/^\d+$/.test(value ?? '')) throw new CommandProblem(`invalid number of lines: '${value ?? ''}'`);
    count = Number(value);
  }
  const parts = [...inputs(context, args)].map(({ name, text }) => (args.length > 1 ? `==> ${name} <==\n` : '') + unlines(pick(lines(text), count)));
  return parts.join('\n');
}

const wc: Run = (context) => {
  const { flags, names } = options(context, 'lwcm', { lines: 'l', words: 'w', bytes: 'c' });
  const counts = [...inputs(context, names)].map(({ name, text }) => ({
    name,
    l: text.split('\n').length - 1,
    w: text.split(/\s+/).filter(Boolean).length,
    c: new TextEncoder().encode(text).length,
    m: [...text].length,
  }));
  if (counts.length > 1) {
    const sum = (key: 'l' | 'w' | 'c' | 'm') => counts.reduce((total, item) => total + item[key], 0);
    counts.push({ name: 'total', l: sum('l'), w: sum('w'), c: sum('c'), m: sum('m') });
  }
  const keys = (['l', 'w', 'm', 'c'] as const).filter((k) => (flags.size > 0 ? flags.has(k) : k !== 'm'));
  const wide = keys.length === 1 && counts.length === 1 ? 0 : Math.max(...counts.flatMap((item) => keys.map((k) => String(item[k]).length)));
  return unlines(counts.map((item) => `${keys.map((k) => String(item[k]).padStart(wide)).join(' ')} ${item.name}`.trimEnd()));
};

const sort: Run = (context) => {
  const { flags, names } = options(context, 'rnu', { reverse: 'r', 'numeric-sort': 'n', unique: 'u' });
  const all = [...inputs(context, names)].flatMap(({ text }) => lines(text));
  const number = (line: string) => parseFloat(line) || 0;
  all.sort((a, b) => (flags.has('n') ? number(a) - number(b) : 0) || a.localeCompare(b));
  if (flags.has('r')) all.reverse();
  return unlines(flags.has('u') ? all.filter((line, i) => line !== all[i - 1]) : all);
};

const uniq: Run = (context) => {
  const { flags, names } = options(context, 'c', { count: 'c' });
  const groups: { line: string; count: number }[] = [];
  for (const line of [...inputs(context, names)].flatMap(({ text }) => lines(text))) {
    const last = groups.at(-1);
    if (last?.line === line) last.count++;
    else groups.push({ line, count: 1 });
  }
  return unlines(groups.map((g) => (flags.has('c') ? `${String(g.count).padStart(7)} ${g.line}` : g.line)));
};

const stat: Run = (context) => {
  needNames(context.args);
  const out: string[] = [];
  each(context, context.args, (name) => {
    const s = context.shell.fs.stat(context.shell.absolute(name));
    const octal = (s.mode & 0o777).toString(8).padStart(4, '0');
    out.push(
      `  File: ${name}`,
      `  Size: ${s.size}\tBlocks: ${s.blocks.length + (s.indirect ? 1 : 0)}\tIO Block: ${BLOCK_SIZE}\t${s.type === 'file' ? 'regular file' : s.type}`,
      ` Inode: ${s.number}\tLinks: ${s.links}`,
      `Access: (${octal}/${modeText(s)})\tOwner: ${userName(s.owner)}`,
      `Modify: ${dateText(s.modified)}`,
    );
  });
  return unlines(out);
};

const file: Run = (context) => {
  needNames(context.args);
  const out: string[] = [];
  each(context, context.args, (name) => out.push(`${name}: ${kindOf(context.shell, name)}`));
  return unlines(out);
};

function kindOf(shell: Shell, name: string): string {
  if (shell.isDirectory(name)) return 'directory';
  const bytes = shell.fs.readFile(shell.absolute(name));
  if (bytes.length === 0) return 'empty';
  const starts = (...magic: number[]) => magic.every((byte, i) => bytes[i] === byte);
  if (starts(0x89, 0x50, 0x4e, 0x47)) return 'PNG image data';
  if (starts(0xff, 0xd8, 0xff)) return 'JPEG image data';
  if (starts(0x47, 0x49, 0x46)) return 'GIF image data';
  if (starts(0x25, 0x50, 0x44, 0x46)) return 'PDF document';
  if (bytes.includes(0)) return 'data';
  const text = new TextDecoder().decode(bytes);
  if (text.startsWith('#!')) return `${text.slice(2).split('\n')[0].trim()} script, text executable`;
  if (/^\s*(<\?xml[^>]*>\s*)?<svg/.test(text)) return 'SVG Scalable Vector Graphics image';
  return /^[\x00-\x7f]*$/.test(text) ? 'ASCII text' : 'Unicode text, UTF-8 text';
}

const du: Run = (context) => {
  const { shell } = context;
  const { flags, names } = options(context, 'shc', { summarize: 's', 'human-readable': 'h' });
  const out: string[] = [];
  const visit = (path: string, isTop: boolean): number => {
    const info = shell.fs.stat(shell.absolute(path));
    let blocks = info.blocks.length + (info.indirect ? 1 : 0);
    if (info.type === 'directory') each(context, shell.fs.list(shell.absolute(path)).map((e) => join(path, e.name)), (child) => (blocks += visit(child, false)));
    if (isTop || (info.type === 'directory' && !flags.has('s'))) out.push(`${flags.has('h') ? sizeText(blocks * BLOCK_SIZE) : blocks}\t${path}`);
    return blocks;
  };
  each(context, names.length > 0 ? names : ['.'], (name) => visit(name, true));
  return unlines(out);
};

const df: Run = (context) => {
  const { flags } = options(context, 'hi', { 'human-readable': 'h' });
  const u = context.shell.fs.usage();
  const [total, used] = flags.has('i') ? [u.totalInodes, u.usedInodes] : [u.totalBlocks, u.usedBlocks];
  const show = (n: number) => (flags.has('h') && !flags.has('i') ? sizeText(n * BLOCK_SIZE) : String(n)).padStart(9);
  const head = flags.has('i') ? ['Inodes', 'IUsed', 'IFree', 'IUse%'] : [flags.has('h') ? 'Size' : '1K-blocks', 'Used', 'Avail', 'Use%'];
  return `Filesystem ${head[0].padStart(9)} ${head[1].padStart(9)} ${head[2].padStart(9)} ${head[3]} Mounted on\n/dev/vda   ${show(total)} ${show(used)} ${show(total - used)} ${`${Math.ceil((used / total) * 100)}%`.padStart(head[3].length)} /\n`;
};

const fsck: Run = (context) => {
  const { shell } = context;
  if (shell.fs.user !== 0) throw new CommandProblem('only root can do that. Try: sudo fsck');
  const fix = context.args.includes('-y');
  const problems = fix ? repair(shell.fs) : check(shell.fs);
  const u = shell.fs.usage();
  if (problems.length === 0) return `/dev/vda: clean, ${u.usedInodes}/${u.totalInodes} files, ${u.usedBlocks}/${u.totalBlocks} blocks\n`;
  return `${unlines(problems)}${problems.length} ${fix ? 'repaired' : 'found. Repair with: sudo fsck -y'}\n`;
};

const HELP: [string, string][] = [
  ['Look around', 'ls  cd  pwd  tree  find  stat  file  du  df'],
  ['Files', 'touch  mkdir  cp  mv  rm  rmdir  ln  chmod  chown  gio trash'],
  ['Text', 'cat  head  tail  grep  wc  sort  uniq  echo  nano'],
  ['System', 'sudo  whoami  id  uname  hostname  date  history  env  fsck  clear'],
  ['Join them', '|  >  >>  <  &&  ||  ;  *  ?  $HOME  ~'],
];

const say = (text: string): Run => () => `${text}\n`;

export const COMMANDS: Record<string, Run> = {
  ls, cp, mv, rm, gio, find, tree, grep, wc, sort, uniq, stat, file, du, df, fsck,

  cd({ shell, args }) {
    const to = args[0] === '-' ? shell.previous : (args[0] ?? shell.env.HOME);
    shell.changeDirectory(to);
    return args[0] === '-' ? `${shell.cwd}\n` : undefined;
  },
  pwd: ({ shell }) => `${shell.cwd}\n`,

  mkdir(context) {
    const { shell } = context;
    const { flags, names } = options(context, 'pv', { parents: 'p', verbose: 'v' });
    needNames(names);
    const out: string[] = [];
    each(context, names, (name) => {
      if (flags.has('p')) shell.makeParents(shell.absolute(name));
      else shell.fs.makeDirectory(shell.absolute(name));
      if (flags.has('v')) out.push(`mkdir: created directory '${name}'`);
    });
    return unlines(out);
  },
  rmdir(context) {
    needNames(context.args);
    each(context, context.args, (name) => {
      const path = context.shell.absolute(name);
      context.shell.mustBeOutside(path, name);
      context.shell.fs.removeDirectory(path);
    });
  },
  touch(context) {
    const { names } = options(context, 'c');
    needNames(names);
    each(context, names, (name) => {
      const path = context.shell.absolute(name);
      if (context.shell.fs.exists(path)) context.shell.fs.touch(path);
      else context.shell.fs.writeFile(path, new Uint8Array());
    });
  },
  ln(context) {
    const { flags, names } = options(context, 's', { symbolic: 's' });
    if (flags.has('s')) throw new CommandProblem('symbolic links are not supported on this disk, only hard links');
    transfer(context, names, (from, to) => context.shell.fs.link(context.shell.absolute(from), context.shell.absolute(to)));
  },
  chmod(context) {
    const args = [...context.args];
    const deep = args[0] === '-R' && args.shift() !== undefined;
    const mode = args.shift();
    if (mode === undefined || args.length === 0) throw new CommandProblem('Usage: chmod [-R] MODE FILE, for example: chmod 755 run.sh');
    const { shell } = context;
    const set = (name: string) => {
      const path = shell.absolute(name);
      const inside = deep && shell.isDirectory(name) ? shell.fs.list(path) : [];
      each(context, inside.map((e) => join(name, e.name)), set);
      shell.fs.setMode(path, parseMode(mode, shell.fs.stat(path).mode));
    };
    each(context, args, set);
  },
  chown(context) {
    const args = [...context.args];
    const deep = args[0] === '-R' && args.shift() !== undefined;
    const name = args.shift()?.split(':')[0];
    if (!name || args.length === 0) throw new CommandProblem('Usage: chown [-R] OWNER FILE');
    const owner = USERS.indexOf(name);
    if (owner === -1) throw new CommandProblem(`invalid user: '${name}'`);
    const { shell } = context;
    const set = (item: string) => {
      const path = shell.absolute(item);
      if (deep && shell.isDirectory(item)) each(context, shell.fs.list(path).map((e) => join(item, e.name)), set);
      shell.fs.setOwner(path, owner);
    };
    each(context, args, set);
  },

  cat(context) {
    const { flags, names } = options(context, 'n', { number: 'n' });
    const text = [...inputs(context, names)].map((i) => i.text).join('');
    return flags.has('n') ? unlines(lines(text).map((line, i) => `${String(i + 1).padStart(6)}\t${line}`)) : text;
  },
  head: (context) => ends(context, (all, count) => all.slice(0, count)),
  tail: (context) => ends(context, (all, count) => all.slice(Math.max(0, all.length - count))),
  echo({ args }) {
    const rest = [...args];
    const flags = new Set<string>();
    while (/^-[ne]+$/.test(rest[0] ?? '')) for (const letter of rest.shift()!.slice(1)) flags.add(letter);
    const text = rest.join(' ');
    return (flags.has('e') ? text.replace(/\\([nt\\])/g, (_, c: string) => ({ n: '\n', t: '\t' })[c] ?? c) : text) + (flags.has('n') ? '' : '\n');
  },
  basename: ({ args }) => `${baseName(args[0] ?? '')}\n`,
  dirname: ({ args }) => `${parentOf(args[0] ?? '')}\n`,

  nano(context) {
    const [name] = context.args;
    if (!name) throw new CommandProblem('give a file name, for example: nano notes.txt');
    const { shell } = context;
    const path = shell.absolute(name);
    if (shell.isDirectory(name)) throw new FsError(name, IS_DIRECTORY);
    if (!shell.fs.exists(path)) shell.fs.writeFile(path, new Uint8Array());
    shell.readText(name);
    shell.open(path);
  },
  'xdg-open'(context) {
    const name = context.args[0] ?? '.';
    if (context.shell.isDirectory(name)) return context.shell.changeDirectory(name);
    context.shell.fs.readFile(context.shell.absolute(name));
    context.shell.open(context.shell.absolute(name));
  },

  whoami: ({ shell }) => `${userName(shell.fs.user)}\n`,
  id: ({ shell }) => `uid=${shell.fs.user === 0 ? 0 : 1000}(${userName(shell.fs.user)}) gid=${shell.fs.user === 0 ? 0 : 1000}(${userName(shell.fs.user)})\n`,
  hostname: say('linux'),
  uname: ({ args }) => (args.includes('-a') ? 'Linux linux 1.0-browser javascript GNU/Linux\n' : 'Linux\n'),
  date: () => `${new Date().toString().replace(/ GMT.*/, '')}\n`,
  env: ({ shell }) => unlines(Object.entries(shell.env).map(([key, value]) => `${key}=${value}`)),
  export({ shell, args }) {
    for (const arg of args) {
      const match = arg.match(/^([A-Za-z_]\w*)=([\s\S]*)$/);
      if (match) shell.env[match[1]] = match[2];
    }
  },
  history: ({ shell }) => unlines(shell.history.map((line, i) => `${String(i + 1).padStart(5)}  ${line}`)),
  clear: ({ shell }) => shell.clear(),
  which(context) {
    each(context, context.args, (name) => {
      if (!(name in COMMANDS)) throw new CommandProblem(`no ${name} in (/usr/bin)`);
    });
    return unlines(context.args.filter((name) => name in COMMANDS).map((name) => `/usr/bin/${name}`));
  },
  true: () => {},
  false: () => {
    throw new CommandProblem('', 1);
  },
  exit: say('This terminal stays open. You can close it with the arrow in its title bar.'),
  help: ({ toScreen }) => unlines(HELP.map(([title, list]) => `${toScreen ? paint(title.padEnd(13), GREEN) : title.padEnd(13)}${list}`)) + 'Tab completes names, ↑ brings back older commands, Ctrl+L clears the screen.\n',
};
Object.assign(COMMANDS, { vi: COMMANDS.nano, vim: COMMANDS.nano, man: COMMANDS.help });
