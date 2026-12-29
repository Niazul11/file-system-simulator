// The running computer: the disk, its shell, and everything the terminal has printed.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Disk } from './fs/disk';
import { FileSystem } from './fs/file-system';
import { History } from './fs/history';
import { newDisk } from './seed';
import { parentOf } from './shell/paths';
import { Shell } from './shell/shell';
import { loadDisk, saveDisk } from './store';

export interface Line {
  id: number;
  kind: 'command' | 'output' | 'error' | 'note';
  text: string;
  place?: string; // the folder in front of a command
  byMouse?: boolean;
}

const MAX_LINES = 400;

function start(saved?: Uint8Array): Shell {
  if (saved) {
    try {
      const fs = new FileSystem(new Disk(saved));
      fs.mount(); // finishes or drops a change that was interrupted
      return new Shell(fs);
    } catch {
      // Not one of our disks: begin with a new one
    }
  }
  return new Shell(new FileSystem(newDisk()));
}

export function useComputer() {
  const [shell, setShell] = useState<Shell | null>(null);
  const history = useRef<History | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [boots, setBoots] = useState(0);
  const [, setVersion] = useState(0);
  const [opened, setOpened] = useState<string | null>(null);
  const nextId = useRef(0);
  const timer = useRef(0);

  const print = useCallback((...added: Omit<Line, 'id'>[]) => {
    setLines((old) => [...old, ...added.map((line) => ({ ...line, id: nextId.current++ }))].slice(-MAX_LINES));
  }, []);

  const boot = useCallback(
    (saved?: Uint8Array) => {
      const next = start(saved);
      next.onOpen = setOpened;
      next.onClear = () => setLines([]);
      setLines([]);
      print({ kind: 'note', text: 'Type help to see the commands, or use the folders above. Both do the same thing.' });
      next.fs.disk.log = [];
      history.current = new History(next.fs.disk);
      setShell(next);
      setBoots((n) => n + 1);
    },
    [print],
  );

  useEffect(() => {
    let current = true;
    loadDisk().then((saved) => current && boot(saved));
    return () => {
      current = false;
    };
  }, [boot]);

  // Call after every change: draws the page again and saves the disk a moment later. The name is what undo shows.
  const changed = useCallback((name?: string) => {
    if (!shell) return;
    setVersion((v) => v + 1);
    if (shell.fs.disk.log.length === 0) return;
    history.current?.add(name);
    shell.fs.disk.log = [];
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => saveDisk(shell.fs.disk.bytes), 80);
  }, [shell]);

  useEffect(() => {
    const saveNow = () => {
      if (shell && document.visibilityState === 'hidden') saveDisk(shell.fs.disk.bytes);
    };
    document.addEventListener('visibilitychange', saveNow);
    return () => document.removeEventListener('visibilitychange', saveNow);
  }, [shell]);

  // Runs one line. The mouse uses this too, so every click is an ordinary Linux command. Returns the errors.
  const run = useCallback(
    (text: string, byMouse = false): string => {
      if (!shell) return '';
      print({ kind: 'command', text, place: shell.place, byMouse });
      const { output, errors } = shell.run(text);
      if (output) print({ kind: 'output', text: output.replace(/\n$/, '') });
      if (errors) print({ kind: 'error', text: errors.replace(/\n$/, '') });
      // Going to the trash for the first time makes its folder. That is not something to undo.
      changed(/^cd\b/.test(text) ? undefined : text);
      return errors.trim();
    },
    [shell, print, changed],
  );

  const undo = useCallback((): string | undefined => {
    const name = history.current?.undo();
    if (!shell || !name) return undefined;
    while (!shell.fs.exists(shell.cwd)) shell.cwd = parentOf(shell.cwd);
    print({ kind: 'note', text: `Undone: ${name}` });
    setVersion((v) => v + 1);
    window.clearTimeout(timer.current);
    saveDisk(shell.fs.disk.bytes);
    return name;
  }, [shell, print]);

  const reset = useCallback(() => {
    window.clearTimeout(timer.current);
    const disk = newDisk();
    saveDisk(disk.bytes);
    boot(disk.bytes);
  }, [boot]);

  return { shell, boots, lines, run, print, changed, undo, canUndo: history.current?.next, reset, opened, close: () => setOpened(null) };
}
