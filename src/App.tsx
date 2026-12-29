import {
  ArrowLeft, ArrowRight, ArrowUp, CircleHelp, ClipboardPaste, Copy, Download, FilePlus, FileText, FolderPlus, HardDrive, House, Image, LayoutGrid,
  List, Monitor, Moon, Palette, PanelRight, Pencil, Plus, Scissors, Search, Sun, Trash2, Undo2, Upload, X, type LucideIcon,
} from 'lucide-react';
import { Fragment, useCallback, useEffect, useRef, useState, type DragEvent, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { download, listItems, searchItems, sizeLabel, type Item } from './files';
import { BLOCK_SIZE } from './fs/disk';
import { FsError, splitPath } from './fs/file-system';
import { quote } from './shell/parse';
import { baseName, HOME, join, parentOf, TRASH } from './shell/paths';
import type { Shell } from './shell/shell';
import { FileWindow, Help, Properties, Question } from './ui/Dialogs';
import { DRAG_TYPE, Files, type Draft } from './ui/Files';
import { Colours, type Colour } from './ui/Colours';
import { Details } from './ui/Details';
import { Menu, type MenuEntry } from './ui/Menu';
import { Terminal, type Size } from './ui/Terminal';
import { useComputer } from './useComputer';

const TRASHED = `${TRASH}/files`;
const PLACES: [string, string, LucideIcon][] = [
  ['Home', HOME, House],
  ['Desktop', `${HOME}/Desktop`, Monitor],
  ['Documents', `${HOME}/Documents`, FileText],
  ['Downloads', `${HOME}/Downloads`, Download],
  ['Pictures', `${HOME}/Pictures`, Image],
  ['Trash', TRASHED, Trash2],
  ['Computer', '/', HardDrive],
];

// Small choices that are kept for the next visit
function useSaved<T>(key: string, first: T) {
  const [value, setValue] = useState<T>(() => {
    try {
      return (JSON.parse(localStorage.getItem(key) ?? 'null') as T | null) ?? first;
    } catch {
      return first;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // The page also works without saving them
    }
  }, [key, value]);
  return [value, setValue] as const;
}

export default function App() {
  const computer = useComputer();
  if (!computer.shell) return <p className="starting">Starting…</p>;
  return <Desktop key={computer.boots} {...computer} shell={computer.shell} />;
}

interface Tab {
  id: number;
  visits: { list: string[]; at: number }; // places visited, for back and forward
}

const nameOfPlace = (path: string) => (PLACES.find((place) => place[1] === path)?.[0] ?? baseName(path));

type Window = { kind: 'help' } | { kind: 'properties'; item: Item } | { kind: 'question'; title: string; text: string; yes: string; run: () => void };

function Desktop({ shell, lines, run, print, changed, undo, canUndo, reset, opened, close }: ReturnType<typeof useComputer> & { shell: Shell }) {
  const { cwd, fs } = shell;
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [cursor, setCursor] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [clipboard, setClipboard] = useState<{ paths: string[]; cut: boolean } | null>(null);
  const [menu, setMenu] = useState<{ at: { x: number; y: number }; entries: MenuEntry[] } | null>(null);
  const [window_, setWindow] = useState<Window | null>(null);
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null);
  const [view, setView] = useSaved<'grid' | 'list'>('view', 'grid');
  const [hidden, setHidden] = useSaved('hidden', false);
  const [size, setSize] = useSaved<Size>('terminal', 'normal');
  const [height, setHeight] = useSaved('terminal-height', innerWidth < 736 ? 180 : Math.round(Math.min(260, innerHeight * 0.32)));
  const [details, setDetails] = useSaved('details', true);
  const [theme, setTheme] = useSaved<'light' | 'dark' | null>('files-theme', null); // null follows the computer
  const [colour, setColour] = useSaved<Colour>('files-colour', 'orange');
  const [colours, setColours] = useState<HTMLElement | null>(null); // the button, while its panel is open
  const closeColours = useCallback(() => setColours(null), []);
  const [pulling, setPulling] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const upload = useRef<HTMLInputElement>(null);
  const main = useRef<HTMLElement>(null);

  const inTrash = cwd === TRASHED;
  let items: Item[] = [];
  let problem = '';
  try {
    items = query.trim() ? searchItems(shell, query, hidden) : listItems(shell, hidden);
  } catch (error) {
    problem = error instanceof FsError ? error.reason : 'This folder cannot be shown';
  }
  const chosen = items.filter((item) => selected.has(item.path));

  // ---------- light or dark

  const [systemDark, setSystemDark] = useState(() => matchMedia('(prefers-color-scheme: dark)').matches);
  useEffect(() => {
    const query = matchMedia('(prefers-color-scheme: dark)');
    const listen = () => setSystemDark(query.matches);
    query.addEventListener('change', listen);
    return () => query.removeEventListener('change', listen);
  }, []);
  const dark = theme ? theme === 'dark' : systemDark;
  useEffect(() => {
    Object.assign(document.documentElement.dataset, { theme: dark ? 'dark' : 'light', colour });
  }, [dark, colour]);

  // ---------- tabs. Each one remembers the places visited. A cd in the terminal counts too.

  const [tabs, setTabs] = useState<Tab[]>(() => [{ id: 0, visits: { list: [cwd], at: 0 } }]);
  const [tabId, setTabId] = useState(0);
  const nextTab = useRef(1);
  const { visits } = tabs.find((tab) => tab.id === tabId) ?? tabs[0];
  const setVisits = (next: Tab['visits'], id = tabId) => setTabs((all) => all.map((tab) => (tab.id === id ? { ...tab, visits: next } : tab)));
  useEffect(() => {
    setTabs((all) =>
      all.map((tab) => {
        const { list, at } = tab.visits;
        return tab.id !== tabId || list[at] === cwd ? tab : { ...tab, visits: { list: [...list.slice(0, at + 1), cwd], at: at + 1 } };
      }),
    );
  }, [cwd, tabId]);
  useEffect(() => {
    setQuery('');
    setSelected(new Set());
    setCursor(null);
    setDraft(null);
    setRenaming(null);
  }, [cwd, tabId]);

  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => setMessage(null), message.bad ? 7000 : 4000);
    return () => window.clearTimeout(timer);
  }, [message]);

  // ---------- actions. All of them are Linux commands.

  const act = (line: string, done?: string) => {
    const errors = run(line, true);
    if (errors) setMessage({ text: errors.split('\n')[0], bad: true });
    else setMessage(done ? { text: done, bad: false } : null);
    return !errors;
  };
  // Short names for things in the current folder, ~/… for the rest of the home folder.
  const nameOf = (path: string) => {
    if (parentOf(path) === cwd) return quote(baseName(path));
    if (path === HOME) return '~';
    return path.startsWith(`${HOME}/`) ? `~/${quote(path.slice(HOME.length + 1))}` : quote(path);
  };
  const count = (paths: string[]) => (paths.length === 1 ? `"${baseName(paths[0])}"` : `${paths.length} items`);

  const select = useCallback((paths: string[], to: string | null = null) => {
    setSelected(new Set(paths));
    setCursor(to);
  }, []);

  const goTo = (path: string) => {
    if (path === TRASHED && !fs.exists(TRASHED)) shell.makeParents(TRASHED);
    if (path === cwd) return setQuery('');
    act(`cd ${path === parentOf(cwd) && path !== HOME ? '..' : nameOf(path)}`);
  };
  const goBack = (steps: number) => {
    const { list, at } = visits;
    const next = at + steps;
    if (next < 0 || next >= list.length) return;
    if (list[next] === cwd || act(`cd ${nameOf(list[next])}`)) setVisits({ list, at: next });
  };
  const showTab = (id: number, path: string) => {
    // The folder of a tab can be gone. Then the tab goes home.
    const place = fs.exists(path) ? path : HOME;
    if (place !== cwd && !act(`cd ${nameOf(place)}`)) return;
    setTabId(id);
  };
  const openTab = (path: string) => {
    if (path !== cwd && !act(`cd ${nameOf(path)}`)) return;
    const id = nextTab.current++;
    setTabs((all) => [...all, { id, visits: { list: [path], at: 0 } }]);
    setTabId(id);
  };
  const closeTab = (id: number) => {
    const at = tabs.findIndex((tab) => tab.id === id);
    const beside = tabs[at + 1] ?? tabs[at - 1];
    if (!beside) return;
    if (id === tabId) showTab(beside.id, beside.visits.list[beside.visits.at]);
    setTabs((all) => all.filter((tab) => tab.id !== id));
  };
  const takeBack = () => {
    const name = undo();
    select([]);
    setMessage({ text: name ? `Undone: ${name}` : 'Nothing to undo', bad: false });
  };
  const open = (item: Item) => (item.info.type === 'directory' ? goTo(item.path) : void act(`xdg-open ${nameOf(item.path)}`));

  const startNew = (kind: Draft) => {
    setQuery('');
    select([]);
    setDraft(kind);
  };
  const nameNew = (name: string | null) => {
    const kind = draft;
    setDraft(null);
    main.current?.focus();
    if (!name || !kind) return;
    if (name.includes('/')) return setMessage({ text: 'A name cannot contain /', bad: true });
    if (kind === 'file' && fs.exists(join(cwd, name))) return setMessage({ text: `"${name}" already exists here`, bad: true });
    if (act(`${kind === 'folder' ? 'mkdir' : 'touch'} ${quote(name)}`)) select([join(cwd, name)], join(cwd, name));
  };
  const rename = (item: Item, name: string | null) => {
    setRenaming(null);
    main.current?.focus();
    if (!name || name === baseName(item.path) || name === item.name) return;
    const folder = parentOf(item.path);
    if (name.includes('/')) return setMessage({ text: 'A name cannot contain /', bad: true });
    if (fs.exists(join(folder, name))) return setMessage({ text: `"${name}" already exists here`, bad: true });
    if (act(`mv ${nameOf(item.path)} ${nameOf(join(folder, name))}`)) select([join(folder, name)], join(folder, name));
  };

  // Copies or moves into a folder. A name that is taken there gets a number instead of replacing anything.
  const bring = (command: 'cp -r' | 'mv', paths: string[], folder: string) => {
    const moving = command === 'mv';
    const list = moving ? paths.filter((path) => parentOf(path) !== folder && path !== folder) : paths;
    if (list.length === 0) return;
    const taken = new Set<string>();
    const plain: string[] = [];
    const numbered: string[] = [];
    const here = folder === cwd;
    for (const path of list) {
      const name = baseName(path);
      if (fs.exists(join(folder, name)) || taken.has(name)) {
        const free = shell.freeName(folder, name);
        numbered.push(`${command} ${nameOf(path)} ${here ? quote(free) : nameOf(join(folder, free))}`);
      } else plain.push(nameOf(path));
      taken.add(name);
    }
    const first = plain.length > 0 ? [`${command} ${plain.join(' ')} ${here ? '.' : nameOf(folder)}`] : [];
    act([...first, ...numbered].join(' && '), `${moving ? 'Moved' : 'Copied'} ${count(list)}`);
    select([]);
  };
  const keep = (cut: boolean) => {
    if (chosen.length === 0) return;
    const paths = chosen.map((item) => item.path);
    setClipboard({ paths, cut });
    setMessage({ text: `${count(paths)} ready to paste`, bad: false });
  };
  const paste = () => {
    const paths = clipboard?.paths.filter((path) => fs.exists(path)) ?? [];
    if (!clipboard || paths.length === 0) return setMessage({ text: 'Nothing to paste', bad: false });
    bring(clipboard.cut ? 'mv' : 'cp -r', paths, cwd);
    if (clipboard.cut) setClipboard(null);
  };

  const remove = (forEver: boolean) => {
    if (chosen.length === 0) return;
    const paths = chosen.map((item) => item.path);
    const names = paths.map(nameOf).join(' ');
    if (!forEver && !inTrash) {
      if (act(`gio trash ${names}`, `Moved ${count(paths)} to the trash`)) select([]);
      return;
    }
    const notes = inTrash ? paths.map((path) => quote(`../info/${baseName(path)}.trashinfo`)) : [];
    setWindow({
      kind: 'question', title: 'Delete for ever?', text: `${count(paths)} cannot be brought back.`, yes: 'Delete',
      run: () => act(`rm -rf ${[names, ...notes].join(' ')}`, `Deleted ${count(paths)}`) && select([]),
    });
  };
  const restore = () => {
    const paths = chosen.map((item) => item.path);
    act(`gio trash --restore ${paths.map((path) => quote(`trash:///${baseName(path)}`)).join(' ')}`, `Put back ${count(paths)}`);
  };
  const emptyTrash = () =>
    setWindow({
      kind: 'question', title: 'Empty the trash?', text: 'Everything in it is deleted for ever.', yes: 'Empty the trash',
      run: () => act('gio trash --empty', 'The trash is empty'),
    });

  const addFiles = async (files: FileList, folder = cwd) => {
    for (const file of [...files]) {
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const name = shell.freeName(folder, file.name);
        fs.writeFile(join(folder, name), bytes);
        print({ kind: 'note', text: `Added ${name} from your computer (${sizeLabel(bytes.length)})` });
        setMessage({ text: `Added "${name}"`, bad: false });
      } catch (error) {
        const reason = error instanceof FsError ? error.reason : 'it could not be read';
        setMessage({ text: `${file.name}: ${reason}${reason === 'File too large' ? '. The limit is 524 KB' : ''}`, bad: true });
      }
    }
    changed(`add ${files.length === 1 ? files[0].name : `${files.length} files`}`);
  };

  // ---------- menu and keyboard

  const showMenu = (at: { x: number; y: number }, item: Item | null) => {
    const one = item && (selected.size <= 1 || !selected.has(item.path));
    const entries: MenuEntry[] = !item
      ? inTrash
        ? [{ name: 'Empty the trash', run: emptyTrash, off: items.length === 0 }]
        : [
            { name: 'New folder', keys: 'F7', run: () => startNew('folder') },
            { name: 'New file', keys: 'F8', run: () => startNew('file') },
            '-',
            { name: 'Paste', keys: 'Ctrl+V', run: () => later.current.paste(), off: !clipboard },
            { name: 'Add files from your computer', run: () => upload.current?.click() },
            '-',
            { name: hidden ? 'Hide hidden files' : 'Show hidden files', keys: 'Ctrl+H', run: () => setHidden(!hidden) },
          ]
      : inTrash
        ? [
            { name: 'Put back', run: () => later.current.restore() },
            { name: 'Delete for ever', keys: 'Del', run: () => later.current.remove(true) },
          ]
        : [
            { name: 'Open', keys: 'Enter', run: () => open(item) },
            ...(item.info.type === 'directory' ? [{ name: 'Open in a new tab', run: () => later.current.openTab(item.path) }] : []),
            '-',
            { name: 'Cut', keys: 'Ctrl+X', run: () => later.current.keep(true) },
            { name: 'Copy', keys: 'Ctrl+C', run: () => later.current.keep(false) },
            { name: 'Rename', keys: 'F2', run: () => setRenaming(item.path), off: !one },
            { name: 'Move to the trash', keys: 'Del', run: () => later.current.remove(false) },
            '-',
            { name: 'Download', run: () => download(baseName(item.path), fs.readFile(item.path)), off: !one || item.info.type === 'directory' },
            { name: 'Properties', keys: 'Alt+Enter', run: () => setWindow({ kind: 'properties', item }), off: !one },
          ];
    setMenu({ at, entries });
  };
  // The menu is built before the click has selected its file, so it uses the actions of the next drawing.
  const later = useRef({ paste, restore, remove, keep, openTab });
  later.current = { paste, restore, remove, keep, openTab };

  const moveCursor = (key: string, extend: boolean) => {
    if (items.length === 0) return;
    const at = items.findIndex((item) => item.path === cursor);
    const boxes = [...document.querySelectorAll<HTMLElement>('[data-path]')];
    const top = boxes[0]?.offsetTop;
    const perRow = view === 'list' ? 1 : Math.max(1, boxes.findIndex((box) => box.offsetTop !== top) === -1 ? boxes.length : boxes.findIndex((box) => box.offsetTop !== top));
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -perRow, ArrowDown: perRow }[key];
    let next = at === -1 ? 0 : at + (step ?? 0);
    if (key === 'Home') next = 0;
    if (key === 'End') next = items.length - 1;
    if (next < 0 || next >= items.length) next = at;
    const path = items[next].path;
    select(extend ? [...selected, path] : [path], path);
  };

  const typed = useRef({ text: '', at: 0 });
  const jumpToName = (letter: string) => {
    const now = Date.now();
    const starting = (text: string) => items.find((item) => item.name.toLowerCase().startsWith(text.toLowerCase()));
    const longer = typed.current.text + letter;
    const text = now - typed.current.at < 800 && starting(longer) ? longer : letter;
    typed.current = { text, at: now };
    const hit = starting(text);
    if (hit) select([hit.path], hit.path);
  };

  const onKey = (event: globalThis.KeyboardEvent) => {
    const control = event.ctrlKey || event.metaKey;
    if (event.defaultPrevented || window_ || opened || menu) return;
    if (control && event.key === '`') {
      event.preventDefault();
      if (document.activeElement === input.current) return main.current?.focus();
      if (size === 'closed') setSize('normal');
      return void window.setTimeout(() => input.current?.focus());
    }
    const focus = document.activeElement;
    if (focus instanceof HTMLInputElement || focus instanceof HTMLTextAreaElement) return;
    const onButton = focus instanceof HTMLButtonElement || focus instanceof HTMLAnchorElement;
    if (size === 'full') return;

    const one = chosen.length === 1 ? chosen[0] : undefined;
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    if (control && !event.shiftKey && !event.altKey) {
      const action = {
        a: () => select(items.map((item) => item.path), cursor), c: () => keep(false), x: () => keep(true), v: paste, z: takeBack,
        f: () => search.current?.focus(), h: () => setHidden(!hidden),
      }[key];
      // Copying marked text, for example from the terminal, stays possible.
      if (!action || (key === 'c' && window.getSelection()?.toString())) return;
      action();
    } else if (event.altKey) {
      if (key === 'ArrowLeft') goBack(-1);
      else if (key === 'ArrowRight') goBack(1);
      else if (key === 'ArrowUp') goTo(parentOf(cwd));
      else if (key === 'Enter' && one) setWindow({ kind: 'properties', item: one });
      else return;
    } else if (key === 'F2' && one && !inTrash) setRenaming(one.path);
    else if (key === 'F7' && !inTrash) startNew('folder');
    else if (key === 'F8' && !inTrash) startNew('file');
    else if (key === 'Delete') remove(event.shiftKey);
    else if (key === 'Backspace') goTo(parentOf(cwd));
    else if (key === 'Escape') select([]);
    else if (key === 'Enter' && one && !onButton) open(one);
    else if (/^(Arrow|Home$|End$)/.test(key)) moveCursor(key, event.shiftKey);
    else if (event.key.length === 1 && event.key !== ' ' && !control) jumpToName(event.key);
    else return;
    event.preventDefault();
  };
  const listener = useRef(onKey);
  listener.current = onKey;
  useEffect(() => {
    const listen = (event: globalThis.KeyboardEvent) => listener.current(event);
    window.addEventListener('keydown', listen);
    return () => window.removeEventListener('keydown', listen);
  }, []);

  // ---------- the bar between the terminal and the files

  const limit = (value: number) => Math.round(Math.max(90, Math.min(value, window.innerHeight - 200)));
  const pullBar = (event: PointerEvent<HTMLDivElement>) => {
    const bar = event.currentTarget;
    const start = { y: event.clientY, height: size === 'closed' ? 40 : height };
    bar.setPointerCapture(event.pointerId);
    setPulling(true);
    const pull = (e: globalThis.PointerEvent) => {
      const next = start.height - (e.clientY - start.y);
      setSize(next < 70 ? 'closed' : 'normal');
      if (next >= 70) setHeight(limit(next));
    };
    const stop = () => {
      setPulling(false);
      bar.removeEventListener('pointermove', pull);
      bar.removeEventListener('pointerup', stop);
      bar.removeEventListener('pointercancel', stop);
    };
    bar.addEventListener('pointermove', pull);
    bar.addEventListener('pointerup', stop);
    bar.addEventListener('pointercancel', stop);
  };
  const barKey = (event: KeyboardEvent) => {
    const step = { ArrowUp: 24, ArrowDown: -24 }[event.key];
    if (!step) return;
    event.preventDefault();
    event.stopPropagation();
    setSize('normal');
    setHeight(limit(height + step));
  };

  // ---------- drawing

  const usage = fs.usage();
  const used = usage.usedBlocks / usage.totalBlocks;
  const { list, at } = visits;
  const crumbs = cwd === HOME || cwd.startsWith(`${HOME}/`)
    ? [{ name: 'Home', path: HOME }, ...splitPath(cwd.slice(HOME.length)).map((name, i, all) => ({ name, path: join(HOME, all.slice(0, i + 1).join('/')) }))]
    : [{ name: 'Computer', path: '/' }, ...splitPath(cwd).map((name, i, all) => ({ name, path: `/${all.slice(0, i + 1).join('/')}` }))];
  const shownCrumbs = inTrash ? [{ name: 'Trash', path: TRASHED }] : crumbs;

  const dropOn = (folder: string) => ({
    onDragOver: (event: DragEvent) => event.preventDefault(),
    onDrop: (event: DragEvent) => {
      event.preventDefault();
      const paths = event.dataTransfer.getData(DRAG_TYPE);
      if (!paths) return void addFiles(event.dataTransfer.files, folder);
      if (folder === TRASHED) act(`gio trash ${(JSON.parse(paths) as string[]).map(nameOf).join(' ')}`, 'Moved to the trash');
      else bring('mv', JSON.parse(paths) as string[], folder);
    },
  });
  const tool = (label: string, icon: ReactNode, action: () => void, off = false, text = false) => (
    <button type="button" onClick={action} disabled={off} aria-label={label} title={label} className={text ? 'has-text' : undefined}>
      {icon}
      {text && <span>{label}</span>}
    </button>
  );

  const total = chosen.reduce((sum, item) => sum + (item.info.type === 'file' ? item.info.size : 0), 0);
  const summary =
    chosen.length > 0
      ? `${chosen.length} of ${items.length} selected${total > 0 ? `, ${sizeLabel(total)}` : ''}`
      : `${items.length} ${items.length === 1 ? 'item' : 'items'}`;

  return (
    <div className={`desktop terminal-${size}${pulling ? ' is-pulled' : ''}`}>
      {size !== 'full' && (
        <>
          <div className="manager">
            <nav aria-label="Places">
              <h1 className="unseen">Linux File Manager</h1>
              {PLACES.map(([name, path, Icon]) => (
                <button key={path} type="button" aria-current={cwd === path ? 'page' : undefined} onClick={() => goTo(path)} {...dropOn(path)}>
                  <Icon size={18} aria-hidden />
                  {name}
                </button>
              ))}
              <div className="disk">
                <meter value={used} max={1} aria-label="Space used on the disk" />
                {sizeLabel(usage.usedBlocks * BLOCK_SIZE)} of {sizeLabel(usage.totalBlocks * BLOCK_SIZE)} used
              </div>
            </nav>
            <main ref={main} tabIndex={-1} aria-label="Files">
              <ul className={`tabs${tabs.length === 1 ? ' is-single' : ''}`} aria-label="Open folders">
                {tabs.map((tab) => {
                  const path = tab.id === tabId ? cwd : tab.visits.list[tab.visits.at];
                  const name = nameOfPlace(path);
                  return (
                    <li key={tab.id} className={tab.id === tabId ? 'is-open' : undefined} onAuxClick={(event) => event.button === 1 && closeTab(tab.id)}>
                      <button type="button" aria-current={tab.id === tabId ? 'true' : undefined} onClick={() => tab.id !== tabId && showTab(tab.id, path)} {...dropOn(path)}>
                        {name}
                      </button>
                      {tabs.length > 1 && (
                        <button type="button" className="close" aria-label={`Close the tab ${name}`} onClick={() => closeTab(tab.id)}>
                          <X size={15} />
                        </button>
                      )}
                    </li>
                  );
                })}
                <li className="add">
                  <button type="button" aria-label="New tab" title="New tab" onClick={() => openTab(HOME)}>
                    <Plus size={17} />
                  </button>
                </li>
              </ul>
              <div className="path-row">
                {tool('Back', <ArrowLeft size={19} />, () => goBack(-1), at === 0)}
                {tool('Forward', <ArrowRight size={19} />, () => goBack(1), at >= list.length - 1)}
                {tool('One folder up', <ArrowUp size={19} />, () => goTo(parentOf(cwd)), cwd === '/')}
                <ol aria-label="Current folder">
                  {shownCrumbs.map((crumb, i) => (
                    <Fragment key={crumb.path}>
                      <li>
                        <button type="button" onClick={() => goTo(crumb.path)} aria-current={i === shownCrumbs.length - 1 ? 'location' : undefined} {...dropOn(crumb.path)}>
                          {crumb.name}
                        </button>
                      </li>
                    </Fragment>
                  ))}
                </ol>
                <label className="search">
                  <Search size={17} aria-hidden />
                  <input
                    ref={search} type="search" value={query} placeholder="Search this folder" aria-label="Search this folder"
                    onChange={(event) => setQuery(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Escape') setQuery('');
                      if (event.key === 'Escape' || event.key === 'Enter' || event.key === 'ArrowDown') {
                        main.current?.focus();
                        if (event.key !== 'Escape' && items[0]) select([items[0].path], items[0].path);
                        event.preventDefault();
                      }
                    }}
                  />
                </label>
              </div>
              <div className="tools" role="toolbar" aria-label="Actions">
                {inTrash ? (
                  <>
                    {tool('Put back', <ArrowUp size={18} />, restore, chosen.length === 0, true)}
                    {tool('Empty the trash', <Trash2 size={18} />, emptyTrash, items.length === 0, true)}
                  </>
                ) : (
                  <>
                    {tool('New folder', <FolderPlus size={18} />, () => startNew('folder'), false, true)}
                    {tool('New file', <FilePlus size={18} />, () => startNew('file'), false, true)}
                    <i />
                    {tool('Cut', <Scissors size={18} />, () => keep(true), chosen.length === 0)}
                    {tool('Copy', <Copy size={18} />, () => keep(false), chosen.length === 0)}
                    {tool('Paste', <ClipboardPaste size={18} />, paste, !clipboard)}
                    {tool('Rename', <Pencil size={18} />, () => setRenaming(chosen[0].path), chosen.length !== 1)}
                    {tool('Move to the trash', <Trash2 size={18} />, () => remove(false), chosen.length === 0)}
                    <i />
                    {tool(canUndo ? `Undo: ${canUndo.length > 60 ? `${canUndo.slice(0, 60)}…` : canUndo}` : 'Undo', <Undo2 size={18} />, takeBack, !canUndo)}
                    {tool('Add files from your computer', <Upload size={18} />, () => upload.current?.click())}
                  </>
                )}
                <span />
                {tool(view === 'grid' ? 'Show as a list' : 'Show as icons', view === 'grid' ? <List size={19} /> : <LayoutGrid size={18} />, () => setView(view === 'grid' ? 'list' : 'grid'))}
                <span className="only-wide">{tool(details ? 'Hide the details' : 'Show the details', <PanelRight size={18} />, () => setDetails(!details))}</span>
                <button type="button" aria-label="Colours" title="Colours" aria-expanded={Boolean(colours)} onClick={(event) => setColours(colours ? null : event.currentTarget)}>
                  <Palette size={18} />
                </button>
                {tool(dark ? 'Use light colours' : 'Use dark colours', dark ? <Sun size={18} /> : <Moon size={18} />, () => setTheme(dark ? 'light' : 'dark'))}
                {tool('Help', <CircleHelp size={18} />, () => setWindow({ kind: 'help' }))}
              </div>
              <div className="beside">
                <Files
                  shell={shell} items={items} place={`${tabId} ${query.trim() ? 'search' : cwd}`} openInTab={openTab}
                  view={view} selected={selected} cursor={cursor} cut={new Set(clipboard?.cut ? clipboard.paths : [])} draft={draft}
                  renaming={renaming} select={select} open={open} menu={showMenu} nameNew={nameNew} rename={rename} addFiles={addFiles}
                  move={(paths, folder) => bring('mv', paths, folder)}
                  emptyText={problem || (query ? `Nothing here has "${query.trim()}" in its name` : inTrash ? 'The trash is empty' : 'This folder is empty. Right-click to make something.')}
                />
                {details && <Details shell={shell} chosen={chosen} />}
              </div>
              <footer>
                <span>{summary}</span>
                <span role="status" className={message?.bad ? 'is-bad' : undefined}>
                  {message?.text}
                </span>
              </footer>
            </main>
          </div>
          <div
            className="bar" role="separator" tabIndex={0} aria-orientation="horizontal" aria-label="Size of the terminal" aria-valuenow={size === 'closed' ? 0 : height}
            aria-valuemin={0} aria-valuemax={innerHeight - 200} onPointerDown={pullBar} onKeyDown={barKey} onDoubleClick={() => setSize(size === 'closed' ? 'normal' : 'closed')}
          />
        </>
      )}
      <Terminal
        shell={shell} lines={lines} run={(line) => run(line)} print={print} clear={() => shell.clear()} size={size} setSize={setSize} height={limit(height)}
        inputRef={input}
      />

      <input ref={upload} type="file" multiple hidden onChange={(event) => { if (event.target.files) void addFiles(event.target.files); event.target.value = ''; }} />
      {colours && <Colours button={colours} colour={colour} choose={setColour} close={closeColours} />}
      {menu && <Menu {...menu} close={() => { setMenu(null); main.current?.focus(); }} />}
      {opened && <FileWindow key={opened} shell={shell} path={opened} close={close} saved={() => changed(`edit ${baseName(opened)}`)} />}
      {window_?.kind === 'help' && (
        <Help
          close={() => setWindow(null)}
          reset={() => setWindow({ kind: 'question', title: 'Start with a new disk?', text: 'All files you made here are deleted.', yes: 'Start again', run: reset })}
        />
      )}
      {window_?.kind === 'properties' && fs.exists(window_.item.path) && <Properties shell={shell} item={window_.item} run={(command) => act(`${command} ${nameOf(window_.item.path)}`)} close={() => setWindow(null)} />}
      {window_?.kind === 'question' && (
        <Question
          {...window_}
          answer={(yes) => {
            setWindow(null);
            if (yes) window_.run();
          }}
        />
      )}
    </div>
  );
}
