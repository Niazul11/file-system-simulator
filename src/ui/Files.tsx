import { useEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent, type MouseEvent, type PointerEvent } from 'react';
import { dateLabel, imageType, kindOf, sizeLabel, type Item } from '../files';
import { modeText, userName } from '../shell/format';
import type { Shell } from '../shell/shell';
import { FilePicture, FolderPicture } from './icons';

export type Draft = 'folder' | 'file';

interface Props {
  shell: Shell;
  items: Item[];
  place: string; // changes when another folder or a search is shown
  view: 'grid' | 'list';
  selected: ReadonlySet<string>; // paths
  cursor: string | null; // the path that the arrow keys start from
  cut: ReadonlySet<string>;
  draft: Draft | null; // a new file or folder that still needs its name
  renaming: string | null;
  emptyText: string;
  select: (paths: string[], cursor?: string | null) => void;
  open: (item: Item) => void;
  openInTab: (path: string) => void;
  menu: (at: { x: number; y: number }, item: Item | null) => void;
  nameNew: (name: string | null) => void; // null when it was cancelled
  rename: (item: Item, name: string | null) => void;
  move: (paths: string[], folder: string) => void;
  addFiles: (files: FileList, folder?: string) => void;
}

export const DRAG_TYPE = 'application/x-paths';

// A new file starts with the whole name marked. When renaming, the ending such as .txt stays.
function NameField({ value, label, isNew, done }: { value: string; label: string; isNew?: boolean; done: (name: string | null) => void }) {
  const field = useRef<HTMLInputElement>(null);
  const finished = useRef(false);
  const finish = (name: string | null) => {
    if (finished.current) return;
    finished.current = true;
    done(name?.trim() || null);
  };
  useEffect(() => {
    const dot = isNew ? 0 : value.lastIndexOf('.');
    field.current?.focus();
    field.current?.setSelectionRange(0, dot > 0 ? dot : value.length);
  }, [value, isNew]);
  return (
    <input
      ref={field}
      className="name-field"
      defaultValue={value}
      aria-label={label}
      autoComplete="off"
      spellCheck={false}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Enter') finish(event.currentTarget.value);
        if (event.key === 'Escape') finish(null);
      }}
      onBlur={(event) => finish(event.currentTarget.value)}
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
    />
  );
}

// Pictures show themselves, everything else shows what kind of file it is.
export function Preview({ shell, item }: { shell: Shell; item: Item }) {
  const type = imageType(item.path);
  const { info, path } = item;
  const url = useMemo(() => {
    if (!type || info.size === 0) return null;
    try {
      return URL.createObjectURL(new Blob([shell.fs.readFile(path).slice()], { type }));
    } catch {
      return null; // not allowed to read it
    }
    // A changed file has a new size or time
  }, [shell, type, path, info.size, info.modified]);
  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url]);
  const [broken, setBroken] = useState(false);

  if (info.type === 'directory') return <FolderPicture full={info.size > 0} />;
  if (url && !broken) return <img src={url} alt="" className="picture is-photo" draggable={false} onError={() => setBroken(true)} />;
  return <FilePicture {...kindOf(item)} />;
}

const touches = (a: DOMRect, b: { left: number; top: number; right: number; bottom: number }) =>
  a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

const canDrag = typeof matchMedia === 'function' && matchMedia('(pointer: fine)').matches;

export function Files(props: Props) {
  const { shell, items, view, selected, cursor, cut, draft, renaming, select, open, menu } = props;
  const box = useRef<HTMLDivElement>(null);
  const [frame, setFrame] = useState<{ left: number; top: number; width: number; height: number } | null>(null);
  const [target, setTarget] = useState<string | null>(null); // the folder under the dragged files
  const pressTimer = useRef(0);

  // What was already here when the folder was opened comes in one after the other, new things appear on their own.
  const first = useRef({ place: '', paths: new Map<string, number>() });
  if (first.current.place !== props.place) first.current = { place: props.place, paths: new Map(items.map((item, i) => [item.path, Math.min(i, 24)])) };

  useEffect(() => {
    if (cursor) box.current?.querySelector(`[data-path="${CSS.escape(cursor)}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [cursor]);

  const click = (event: MouseEvent, item: Item) => {
    event.stopPropagation();
    if ((event.nativeEvent as globalThis.PointerEvent).pointerType === 'touch') return open(item);
    if (event.shiftKey && cursor) {
      const [from, to] = [items.findIndex((i) => i.path === cursor), items.indexOf(item)].sort((a, b) => a - b);
      return select(items.slice(Math.max(0, from), to + 1).map((i) => i.path), cursor);
    }
    if (event.ctrlKey || event.metaKey) {
      const next = new Set(selected);
      if (!next.delete(item.path)) next.add(item.path);
      return select([...next], item.path);
    }
    select([item.path], item.path);
  };

  const showMenu = (at: { x: number; y: number }, item: Item | null) => {
    if (item && !selected.has(item.path)) select([item.path], item.path);
    if (!item) select([], null);
    menu(at, item);
  };

  // A finger that rests on something opens its menu.
  const touchStart = (event: PointerEvent, item: Item | null) => {
    if (event.pointerType !== 'touch') return;
    event.stopPropagation();
    const at = { x: event.clientX, y: event.clientY };
    window.clearTimeout(pressTimer.current);
    pressTimer.current = window.setTimeout(() => {
      // Lifting the finger must not press what is now below it.
      const swallow = (e: Event) => e.stopPropagation();
      window.addEventListener('click', swallow, true);
      window.addEventListener('pointerup', () => window.setTimeout(() => window.removeEventListener('click', swallow, true), 60), { once: true });
      showMenu(at, item);
    }, 480);
  };
  const touchEnd = () => window.clearTimeout(pressTimer.current);

  // Pulling a frame over the files with the mouse
  const pullFrame = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'touch') return touchStart(event, null);
    if (event.button !== 0 || (event.target as Element).closest('[data-path], input')) return;
    const area = event.currentTarget;
    const edge = area.getBoundingClientRect();
    if (event.clientX > edge.left + area.clientWidth) return; // the scroll bar
    const start = { x: event.clientX, y: event.clientY + area.scrollTop };
    const before = event.ctrlKey || event.metaKey ? [...selected] : [];
    select(before, null);
    const pull = (e: globalThis.PointerEvent) => {
      const y = start.y - area.scrollTop;
      const rect = { left: Math.min(start.x, e.clientX), right: Math.max(start.x, e.clientX), top: Math.min(y, e.clientY), bottom: Math.max(y, e.clientY) };
      if (rect.right - rect.left < 4 && rect.bottom - rect.top < 4) return;
      setFrame({ left: rect.left - edge.left, top: rect.top - edge.top + area.scrollTop, width: rect.right - rect.left, height: rect.bottom - rect.top });
      const inside = [...area.querySelectorAll<HTMLElement>('[data-path]')].filter((node) => touches(node.getBoundingClientRect(), rect));
      select([...new Set([...before, ...inside.map((node) => node.dataset.path!)])], null);
    };
    const stop = () => {
      setFrame(null);
      window.removeEventListener('pointermove', pull);
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
    };
    window.addEventListener('pointermove', pull);
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
  };

  const dragStart = (event: DragEvent, item: Item) => {
    const paths = selected.has(item.path) ? [...selected] : [item.path];
    if (!selected.has(item.path)) select(paths, item.path);
    event.dataTransfer.setData(DRAG_TYPE, JSON.stringify(paths));
    event.dataTransfer.effectAllowed = 'move';
  };
  const drop = (event: DragEvent, folder?: string) => {
    event.preventDefault();
    event.stopPropagation();
    setTarget(null);
    const paths = event.dataTransfer.getData(DRAG_TYPE);
    if (paths) {
      if (folder) props.move(JSON.parse(paths) as string[], folder);
    } else if (event.dataTransfer.files.length > 0) props.addFiles(event.dataTransfer.files, folder);
  };

  const describe = (item: Item) => `${item.name}, ${kindOf(item).name}`;

  return (
    <div
      ref={box}
      className={`files is-${view}`}
      onPointerDown={pullFrame}
      onPointerUp={touchEnd}
      onPointerMove={(event) => event.pointerType === 'touch' && (Math.abs(event.movementX) > 3 || Math.abs(event.movementY) > 3) && touchEnd()}
      onPointerCancel={touchEnd}
      onContextMenu={(event) => {
        if ((event.target as Element).closest('input')) return;
        event.preventDefault();
        touchEnd();
        const path = (event.target as Element).closest<HTMLElement>('[data-path]')?.dataset.path;
        showMenu({ x: event.clientX, y: event.clientY }, items.find((i) => i.path === path) ?? null);
      }}
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => drop(event)}
    >
      {view === 'list' && (
        <div className="columns" aria-hidden>
          <span>Name</span>
          <span>Size</span>
          <span>Changed</span>
          <span>Permissions</span>
          <span>Owner</span>
        </div>
      )}
      <div className="items" key={props.place} role="listbox" aria-multiselectable aria-label="Files and folders">
        {draft && (
          <div className="item is-selected">
            {draft === 'folder' ? <FolderPicture full={false} /> : <FilePicture />}
            <NameField isNew value={draft === 'folder' ? 'New folder' : 'New file.txt'} label={`Name of the new ${draft}`} done={props.nameNew} />
          </div>
        )}
        {items.map((item) => {
          const isFolder = item.info.type === 'directory';
          const classes = ['item', selected.has(item.path) && 'is-selected', cut.has(item.path) && 'is-cut', target === item.path && 'is-target', cursor === item.path && 'is-cursor'];
          const order = first.current.paths.get(item.path);
          classes.push(order === undefined ? 'is-new' : 'is-first');
          return (
            <div
              key={item.path}
              data-path={item.path}
              role="option"
              aria-selected={selected.has(item.path)}
              aria-label={describe(item)}
              className={classes.filter(Boolean).join(' ')}
              style={{ '--order': order ?? 0 } as CSSProperties}
              draggable={canDrag && renaming !== item.path}
              onClick={(event) => click(event, item)}
              onDoubleClick={() => open(item)}
              onAuxClick={(event) => {
                if (event.button === 1 && isFolder) props.openInTab(item.path);
              }}
              onPointerDown={(event) => touchStart(event, item)}
              onDragStart={(event) => dragStart(event, item)}
              onDragEnter={() => setTarget(isFolder && !selected.has(item.path) ? item.path : null)}
              onDragEnd={() => setTarget(null)}
              onDrop={isFolder ? (event) => drop(event, item.path) : undefined}
            >
              <Preview shell={shell} item={item} />
              {renaming === item.path ? (
                <NameField value={item.name} label={`New name for ${item.name}`} done={(name) => props.rename(item, name)} />
              ) : (
                <span className="name" title={item.name}>
                  {item.name}
                </span>
              )}
              {view === 'list' && (
                <>
                  <span>{isFolder ? '' : sizeLabel(item.info.size)}</span>
                  <span>{dateLabel(item.info.modified)}</span>
                  <code>{modeText(item.info)}</code>
                  <span>{userName(item.info.owner)}</span>
                </>
              )}
            </div>
          );
        })}
      </div>
      {items.length === 0 && !draft && <p className="empty">{props.emptyText}</p>}
      {frame && <div className="frame" style={frame} />}
    </div>
  );
}
