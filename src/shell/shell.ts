// The shell: reads a line as bash does, runs the commands and keeps the current directory.
import { FileSystem, FsError, NOT_DIRECTORY, splitPath } from '../fs/file-system';
import { CommandProblem, COMMANDS } from './commands';
import { HOME, join } from './paths';
import { globToRegExp, parse, SyntaxProblem, type Command, type Word } from './parse';

export const USER = 1;

// How each command begins its message about a file.
const PROBLEM: Record<string, string> = {
  ls: 'cannot access', mkdir: 'cannot create directory', touch: 'cannot touch', rm: 'cannot remove', rmdir: 'failed to remove', stat: 'cannot stat',
  chmod: 'cannot access', cp: 'cannot copy', mv: 'cannot move',
};

export interface Result {
  output: string;
  errors: string;
  code: number;
}

export class Shell {
  cwd = HOME;
  previous = HOME;
  env: Record<string, string> = { HOME, USER: 'user', SHELL: '/bin/bash', PATH: '/usr/bin' };
  history: string[] = [];
  columns = 80; // width of the terminal in letters
  code = 0; // result of the last command, $?

  // The page listens to these two.
  onOpen: (path: string) => void = () => {};
  onClear: () => void = () => {};

  constructor(readonly fs: FileSystem) {
    fs.user = USER;
  }

  // The current directory as the prompt shows it.
  get place(): string {
    return `${this.cwd}/`.startsWith(`${HOME}/`) ? `~${this.cwd.slice(HOME.length)}` : this.cwd;
  }

  run(line: string): Result {
    if (line.trim() && this.history.at(-1) !== line) this.history.push(line);
    const result = { output: '', errors: '' };
    try {
      for (const step of parse(line)) {
        if ((step.when === 'success' && this.code !== 0) || (step.when === 'failure' && this.code === 0)) continue;
        const { output, errors, code } = this.pipeline(step.pipeline);
        result.output += output;
        result.errors += errors;
        this.code = code;
      }
    } catch (problem) {
      if (!(problem instanceof SyntaxProblem)) throw problem;
      result.errors += `bash: ${problem.message}\n`;
      this.code = 2;
    }
    return { ...result, code: this.code };
  }

  private pipeline(commands: Command[]): Result {
    let input: string | null = null;
    let errors = '';
    let code = 0;
    commands.forEach((command, i) => {
      const result = this.command(command, input, i === commands.length - 1);
      input = result.output;
      if (!command.hideErrors) errors += result.errors;
      code = result.code;
    });
    return { output: input ?? '', errors, code };
  }

  private command(command: Command, piped: string | null, isLast: boolean): Result {
    let errors = '';
    let code = 0;
    let output = '';
    const report = (name: string, args: string[] = []) => (problem: unknown) => {
      if (!(problem instanceof FsError || problem instanceof CommandProblem)) throw problem;
      const message = problem instanceof FsError ? this.describe(problem, name, args) : problem.message;
      if (message) errors += `${name}: ${message}\n`;
      code = problem instanceof CommandProblem ? problem.code : 1;
    };

    try {
      // FOO=bar in front of nothing sets a variable.
      const assignment = command.words.length === 1 && command.words[0][0].quote === '' && command.words[0][0].text.match(/^([A-Za-z_]\w*)=/);
      if (assignment) {
        this.env[assignment[1]] = this.plain(command.words[0]).slice(assignment[0].length);
        return { output, errors, code };
      }
      let [name, ...args] = command.words.flatMap((word) => this.expand(word));
      const input = command.input ? this.readText(this.plain(command.input)) : piped;
      const target = command.output && this.absolute(this.plain(command.output.word));
      // As on Linux, the file is opened before the command runs, and by the user, not by sudo.
      if (command.output && target && target !== '/dev/null') {
        const old = command.output.append && this.fs.exists(target) ? this.fs.readFile(target) : new Uint8Array();
        this.fs.writeFile(target, old);
      }

      if (name === 'll') [name, args] = ['ls', ['-la', ...args]];
      const asRoot = name === 'sudo';
      if (asRoot) name = args.shift() ?? '';
      if (name === '') throw new CommandProblem(asRoot ? 'usage: sudo COMMAND' : '');
      const run = Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : undefined;
      if (!run) {
        errors += `${name}: command not found. Type help to see all commands\n`;
        return { output, errors, code: 127 };
      }
      this.fs.user = asRoot ? 0 : USER;
      try {
        output = run({ shell: this, name, args, input, toScreen: isLast && !command.output, fail: report(name, args) }) ?? '';
      } catch (problem) {
        report(name, args)(problem);
      } finally {
        this.fs.user = USER;
      }

      if (command.output && target) {
        if (target !== '/dev/null') {
          const old = command.output.append ? this.fs.readFile(target) : new Uint8Array();
          const added = new TextEncoder().encode(output);
          const all = new Uint8Array(old.length + added.length);
          all.set(old);
          all.set(added, old.length);
          this.fs.writeFile(target, all);
        }
        output = '';
      }
    } catch (problem) {
      report('bash')(problem);
    }
    return { output, errors, code };
  }

  // Shows the path as the user typed it, not as the full path.
  private describe({ path, reason, message }: FsError, name: string, args: string[]): string {
    if (!path.startsWith('/')) return message;
    const typed = args.find((arg) => !arg.startsWith('-') && `${path}/`.startsWith(`${this.absolute(arg)}/`));
    const shown = typed ? typed + path.slice(this.absolute(typed).length) : path;
    return PROBLEM[name] ? `${PROBLEM[name]} '${shown}': ${reason}` : `${shown}: ${reason}`;
  }

  // ---------- words

  private fill(word: Word): { text: string; quoted: boolean }[] {
    return word.map(({ text, quote: mark }, i) => {
      if (mark === "'") return { text, quoted: true };
      const filled = text.replace(/\$(?:(\w+)|\{(\w+)\}|(\?))/g, (_, a?: string, b?: string, status?: string) =>
        status ? String(this.code) : (this.env[a ?? b ?? ''] ?? ''),
      );
      const home = i === 0 && mark === '' && /^~(?=\/|$)/.test(filled) ? this.env.HOME + filled.slice(1) : filled;
      return { text: home, quoted: mark !== '' };
    });
  }

  private plain(word: Word): string {
    return this.fill(word).map((piece) => piece.text).join('');
  }

  // Replaces *.txt with the names that fit. Without a match the pattern stays, as in bash.
  private expand(word: Word): string[] {
    const pieces = this.fill(word);
    const text = pieces.map((piece) => piece.text).join('');
    if (text === '' && word.every((piece) => piece.quote === '')) return []; // an unset variable disappears
    if (!pieces.some((piece) => !piece.quoted && /[*?[]/.test(piece.text))) return [text];

    // Quoted stars are ordinary letters, so they are hidden from the pattern.
    const pattern = pieces.map((piece) => (piece.quoted ? piece.text.replace(/[*?[]/g, '[$&]') : piece.text)).join('');
    let found = [pattern.startsWith('/') ? '/' : ''];
    for (const part of pattern.split('/').filter(Boolean)) {
      const test = globToRegExp(part);
      found = found.flatMap((folder) => {
        if (!/[*?[]/.test(part)) return this.fs.exists(this.absolute(folder + part)) ? [`${folder}${part}/`] : [];
        if (!this.isDirectory(folder || '.')) return [];
        try {
          const names = this.fs.list(this.absolute(folder || '.')).map((e) => e.name);
          return names.filter((name) => test.test(name) && (part.startsWith('.') || !name.startsWith('.'))).map((name) => `${folder}${name}/`);
        } catch {
          return [];
        }
      });
    }
    const names = found.map((path) => path.replace(/\/$/, '')).filter(Boolean);
    return names.length > 0 ? names : [text];
  }

  // ---------- Tab

  // Completes the last word as far as it is clear, and lists the choices when it is not.
  complete(line: string): { line: string; choices: string[] } {
    const last = line.match(/(?:[^\s|&;<>'"\\]|\\.|'[^']*'?|"[^"]*"?)*$/)![0];
    const start = line.slice(0, line.length - last.length);
    const word = last.replace(/\\(.)/g, '$1').replace(/['"]/g, '');
    const isCommand = /(^|[|&;]|\bsudo)\s*$/.test(start) && !word.includes('/');

    let folder = '';
    let options: { name: string; end: string }[];
    if (isCommand) {
      options = Object.keys(COMMANDS).map((name) => ({ name, end: ' ' }));
    } else {
      folder = word.slice(0, word.lastIndexOf('/') + 1);
      try {
        const path = this.absolute(folder.replace(/^~(?=\/)/, HOME) || '.');
        options = this.fs.list(path).map((e) => ({ name: e.name, end: e.info.type === 'directory' ? '/' : ' ' }));
      } catch {
        return { line, choices: [] };
      }
    }
    const typed = word.slice(folder.length);
    options = options.filter((o) => o.name.startsWith(typed) && (typed.startsWith('.') || !o.name.startsWith('.'))).sort((a, b) => a.name.localeCompare(b.name));
    if (options.length === 0) return { line, choices: [] };

    let common = options[0].name;
    while (!options.every((o) => o.name.startsWith(common))) common = [...common].slice(0, -1).join('');
    const escape = (text: string) => text.replace(/[\s'"\\$&|;<>*?()[\]#]/g, '\\$&');
    const done = start + escape(folder) + escape(common);
    return options.length === 1 ? { line: done + options[0].end, choices: [] } : { line: done, choices: options.map((o) => o.name + o.end.trim()) };
  }

  // ---------- helpers for the commands and the page

  absolute(path: string): string {
    const parts: string[] = [];
    for (const part of splitPath(path.startsWith('/') ? path : `${this.cwd}/${path}`)) {
      if (part === '..') parts.pop();
      else if (part !== '.') parts.push(part);
    }
    return `/${parts.join('/')}`;
  }

  isDirectory(path: string): boolean {
    try {
      return this.fs.stat(this.absolute(path)).type === 'directory';
    } catch {
      return false;
    }
  }

  changeDirectory(to: string) {
    const path = this.absolute(to);
    if (this.fs.stat(path).type !== 'directory') throw new FsError(to, NOT_DIRECTORY);
    if (!this.fs.allows(this.fs.stat(path), 1)) throw new FsError(to, 'Permission denied');
    if (path !== this.cwd) this.previous = this.cwd;
    this.cwd = path;
  }

  // Follows the current directory when it, or a directory above it, gets a new name.
  moved(from: string, to: string) {
    if (`${this.cwd}/`.startsWith(`${from}/`)) this.cwd = to + this.cwd.slice(from.length);
  }

  mustBeOutside(path: string, name: string) {
    if (`${this.cwd}/`.startsWith(`${path}/`)) throw new CommandProblem(`cannot remove '${name}': you are inside it. Leave it first with: cd ..`);
  }

  makeParents(path: string) {
    let made = '';
    for (const part of splitPath(path)) {
      made += `/${part}`;
      if (!this.fs.exists(made)) this.fs.makeDirectory(made);
      else if (!this.isDirectory(made)) throw new FsError(made, NOT_DIRECTORY);
    }
  }

  // "notes.txt", or "notes (2).txt" when that name is taken.
  freeName(folder: string, name: string): string {
    const dot = name.lastIndexOf('.');
    const [stem, end] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
    let free = name;
    for (let i = 2; this.fs.exists(join(this.absolute(folder), free)); i++) free = `${stem} (${i})${end}`;
    return free;
  }

  readText(path: string): string {
    return new TextDecoder().decode(this.fs.readFile(this.absolute(path)));
  }

  writeText(path: string, text: string) {
    this.fs.writeFile(this.absolute(path), new TextEncoder().encode(text));
  }

  open(path: string) {
    this.onOpen(path);
  }

  clear() {
    this.onClear();
  }
}
