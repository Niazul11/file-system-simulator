// The commands of the terminal. The shell keeps the current directory; everything else is on the disk.
import { Disk, PowerCut } from './fs/disk';
import { FileSystem, FsError, splitPath } from './fs/file-system';
import { check, repair } from './fs/check';

export interface Line {
  text: string;
  kind: 'command' | 'output' | 'error' | 'note';
}

const HELP = `Files         ls [-l] · cat F · echo TEXT > F · echo TEXT >> F · fill F BYTES
              touch F · cp A B · mv A B · ln A B · rm F · stat F
Directories   mkdir D · rmdir D · rm -r D · cd D · pwd · tree · find NAME
Disk          df · fsck (check) · fsck -y (repair) · journal on|off
Power         crash N (cut the power after N more block writes) · reboot
Other         clear · help · Tab completes a name`;

const COMMANDS = ['cat', 'cd', 'clear', 'cp', 'crash', 'df', 'echo', 'fill', 'find', 'fsck', 'help', 'journal', 'ln', 'ls', 'mkdir', 'mv', 'pwd',
  'reboot', 'rm', 'rmdir', 'stat', 'touch', 'tree'];

export class Shell {
  cwd = '/';
  fs: FileSystem;

  constructor(disk: Disk) {
    this.fs = new FileSystem(disk);
  }

  run(input: string): Line[] {
    const command: Line = { text: `${this.cwd} $ ${input}`, kind: 'command' };
    this.fs.disk.log = [];
    try {
      const [name, ...args] = words(input);
      if (!name) return [command];
      if (this.fs.disk.isOff && name !== 'reboot' && name !== 'help') return [command, { text: 'The computer is off. Type: reboot', kind: 'error' }];
      const result = this.execute(name, args);
      return result ? [command, ...(typeof result === 'string' ? [{ text: result, kind: 'output' as const }] : [result])] : [command];
    } catch (error) {
      if (error instanceof PowerCut) {
        const writes = this.fs.disk.log.length;
        return [command, { text: `Power cut after ${writes} ${writes === 1 ? 'write' : 'writes'}. Type: reboot`, kind: 'error' }];
      }
      if (error instanceof FsError) return [command, { text: error.message, kind: 'error' }];
      throw error;
    }
  }

  private execute(name: string, args: string[]): string | Line | void {
    const { fs } = this;
    const path = (i: number) => {
      if (!args[i]) throw new FsError(`${name}: a name is missing. Type help to see how it is used`);
      return this.absolute(args[i]);
    };
    // "mv a docs" and "cp a docs" put the file inside docs.
    const target = (from: string, to: string) => (fs.exists(to) && fs.stat(to).type === 'directory' ? `${to}/${splitPath(from).at(-1) ?? ''}` : to);

    switch (name) {
      case 'help':
        return HELP;
      case 'pwd':
        return this.cwd;
      case 'ls': {
        const long = args[0] === '-l';
        const entries = fs.list(args[long ? 1 : 0] ? path(long ? 1 : 0) : this.cwd);
        const label = (e: (typeof entries)[number]) => (e.info.type === 'directory' ? `${e.name}/` : e.name);
        if (!long) return entries.map(label).join('  ');
        return entries.map((e) => `inode ${String(e.inode).padStart(2)}  ${e.info.links} ${e.info.links === 1 ? 'name ' : 'names'}  ${String(e.info.size).padStart(5)} bytes  ${label(e)}`).join('\n');
      }
      case 'cd': {
        const to = args[0] ? path(0) : '/';
        if (fs.stat(to).type !== 'directory') throw new FsError(`${args[0]} is not a directory`);
        this.cwd = to;
        return;
      }
      case 'cat':
        return new TextDecoder().decode(fs.readFile(path(0)));
      case 'echo': {
        const at = args.findIndex((a) => a === '>' || a === '>>');
        if (at === -1) return args.join(' ');
        const file = path(at + 1);
        const old = args[at] === '>>' && fs.exists(file) ? fs.readFile(file) : new Uint8Array();
        const added = new TextEncoder().encode(`${args.slice(0, at).join(' ')}\n`);
        return fs.writeFile(file, Uint8Array.from([...old, ...added]));
      }
      case 'fill': {
        const size = Number(args[1]);
        if (!Number.isInteger(size) || size < 0) throw new FsError('Use it like this: fill photo.jpg 500');
        return fs.writeFile(path(0), Uint8Array.from({ length: size }, (_, i) => 97 + (i % 26)));
      }
      case 'touch':
        return fs.exists(path(0)) ? undefined : fs.writeFile(path(0), new Uint8Array());
      case 'cp':
        return fs.writeFile(target(path(0), path(1)), fs.readFile(path(0)));
      case 'mv':
        return fs.rename(path(0), target(path(0), path(1)));
      case 'ln':
        return fs.link(path(0), target(path(0), path(1)));
      case 'rm':
        if (args[0] !== '-r') return fs.removeFile(path(0));
        this.mustBeOutside(path(1));
        return fs.removeTree(path(1));
      case 'mkdir':
        return fs.makeDirectory(path(0));
      case 'rmdir':
        this.mustBeOutside(path(0));
        return fs.removeDirectory(path(0));
      case 'tree': {
        const top = args[0] ? path(0) : this.cwd;
        const lines = this.walk(top).map((e) => `${'  '.repeat(e.depth + 1)}${e.name}${e.isDirectory ? '/' : ''}`);
        return [top, ...lines].join('\n');
      }
      case 'find': {
        if (!args[0]) throw new FsError('Use it like this: find note');
        const wanted = args[0].toLowerCase();
        const found = this.walk(this.cwd).filter((e) => e.name.toLowerCase().includes(wanted));
        return found.map((e) => e.path).join('\n') || `Nothing below ${this.cwd} has "${args[0]}" in its name.`;
      }
      case 'stat': {
        const s = fs.stat(path(0));
        return `inode ${s.number}, ${s.type}, ${s.size} bytes, ${s.links} ${s.links === 1 ? 'name' : 'names'}\nblocks: ${s.blocks.join(' ') || 'none'}${s.indirect ? `\nindirect block: ${s.indirect}` : ''}`;
      }
      case 'df': {
        const u = fs.usage();
        return `blocks  ${u.usedBlocks} of ${u.totalBlocks} used\ninodes  ${u.usedInodes} of ${u.totalInodes} used`;
      }
      case 'fsck': {
        const fix = args[0] === '-y';
        const problems = fix ? repair(fs) : check(fs);
        if (problems.length === 0) return 'The disk is consistent.';
        const count = `${problems.length} ${problems.length === 1 ? 'problem' : 'problems'}`;
        return { text: `${problems.join('\n')}\n${fix ? `${count} repaired.` : `${count} found. Repair with: fsck -y`}`, kind: fix ? 'note' : 'error' };
      }
      case 'journal':
        if (args[0] !== 'on' && args[0] !== 'off') return `The journal is ${fs.useJournal ? 'on' : 'off'}.`;
        fs.useJournal = args[0] === 'on';
        return { text: `The journal is now ${args[0]}.`, kind: 'note' };
      case 'crash': {
        const writes = Number(args[0]);
        if (!args[0] || !Number.isInteger(writes) || writes < 0) throw new FsError('Use it like this: crash 3');
        fs.disk.cutPowerAfter(writes);
        return { text: `The power will go out after ${writes} more block ${writes === 1 ? 'write' : 'writes'}.`, kind: 'note' };
      }
      case 'reboot': {
        fs.disk.powerOn();
        this.fs = new FileSystem(fs.disk, fs.useJournal);
        this.cwd = '/';
        const result = this.fs.mount();
        const text = {
          'nothing to do': 'Started. The journal is empty.',
          finished: 'Started. The journal had a complete change, so it was finished.',
          discarded: 'Started. The journal had an incomplete change, so it was thrown away.',
        }[result];
        return { text, kind: 'note' };
      }
      default:
        throw new FsError(`${name}: unknown command. Type help`);
    }
  }

  // Completes the last word: a command at the start of the line, a file or directory name after that.
  complete(input: string): string {
    if (this.fs.disk.isOff) return input;
    const last = input.match(/[^\s>]*$/)![0];
    const start = input.slice(0, input.length - last.length);
    const slash = last.lastIndexOf('/') + 1;
    const typed = last.slice(slash);
    let options: string[];
    if (!start.trim()) {
      options = COMMANDS.filter((c) => c.startsWith(typed)).map((c) => `${c} `);
    } else {
      const directory = this.absolute(last.slice(0, slash));
      if (!this.fs.exists(directory) || this.fs.stat(directory).type !== 'directory') return input;
      options = this.fs.list(directory).filter((e) => e.name.startsWith(typed)).map((e) => `${e.name}${e.info.type === 'directory' ? '/' : ' '}`);
    }
    if (options.length === 0) return input;
    // With several matches, go as far as they all agree.
    let common = options[0];
    while (!options.every((o) => o.startsWith(common))) common = common.slice(0, -1);
    return start + last.slice(0, slash) + common;
  }

  // Everything below a directory, parents before their content.
  private walk(directory: string, depth = 0): { path: string; name: string; depth: number; isDirectory: boolean }[] {
    return this.fs.list(directory).flatMap((e) => {
      const path = `${directory === '/' ? '' : directory}/${e.name}`;
      const isDirectory = e.info.type === 'directory';
      return [{ path, name: e.name, depth, isDirectory }, ...(isDirectory ? this.walk(path, depth + 1) : [])];
    });
  }

  private mustBeOutside(directory: string) {
    if (`${this.cwd}/`.startsWith(`${directory}/`)) throw new FsError('You are inside this directory. Leave it first: cd ..');
  }

  private absolute(path: string): string {
    const parts: string[] = [];
    for (const part of splitPath(path.startsWith('/') ? path : `${this.cwd}/${path}`)) {
      if (part === '..') parts.pop();
      else if (part !== '.') parts.push(part);
    }
    return `/${parts.join('/')}`;
  }
}

// Splits a line into words. Quotes keep spaces together, and > works with or without spaces around it.
function words(input: string): string[] {
  return [...input.matchAll(/"([^"]*)"|'([^']*)'|(>>?)|([^\s>"']+)/g)].map((m) => m[1] ?? m[2] ?? m[3] ?? m[4]);
}
