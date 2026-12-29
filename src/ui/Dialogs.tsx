import { X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { dateLabel, download, imageType, isText, kindOf, sizeLabel, type Item } from '../files';
import { modeText, userName } from '../shell/format';
import { baseName, parentOf } from '../shell/paths';
import type { Shell } from '../shell/shell';

function Dialog({ title, close, children, wide }: { title: string; close: () => void; children: ReactNode; wide?: boolean }) {
  const box = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = box.current!;
    if (!dialog.open) dialog.showModal();
    dialog.querySelector<HTMLElement>('textarea, .is-main:enabled')?.focus();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={box}
      className={wide ? 'is-wide' : undefined}
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <header>
        <h2>{title}</h2>
        <button type="button" onClick={close} aria-label="Close">
          <X size={18} />
        </button>
      </header>
      {children}
    </dialog>
  );
}

export function Question({ title, text, yes, answer }: { title: string; text: string; yes: string; answer: (yes: boolean) => void }) {
  return (
    <Dialog title={title} close={() => answer(false)}>
      <p>{text}</p>
      <footer>
        <button type="button" onClick={() => answer(false)}>
          Cancel
        </button>
        <button type="button" className="is-main" onClick={() => answer(true)}>
          {yes}
        </button>
      </footer>
    </Dialog>
  );
}

// Shows a picture, or opens a text file for editing.
export function FileWindow({ shell, path, close, saved }: { shell: Shell; path: string; close: () => void; saved: () => void }) {
  const name = baseName(path);
  const [content] = useState(() => {
    try {
      return { bytes: shell.fs.readFile(path), writable: shell.fs.allows(shell.fs.stat(path), 2) };
    } catch {
      return { bytes: new Uint8Array(), writable: false };
    }
  });
  const type = imageType(path);
  const url = useMemo(() => (type ? URL.createObjectURL(new Blob([content.bytes.slice()], { type })) : ''), [type, content]);
  useEffect(() => () => URL.revokeObjectURL(url), [url]);

  const [before, setBefore] = useState(() => new TextDecoder().decode(content.bytes));
  const [text, setText] = useState(before);
  const [message, setMessage] = useState(content.writable ? '' : 'You can only read this file.');
  const [asking, setAsking] = useState(false);
  const save = () => {
    try {
      shell.writeText(path, text);
      setBefore(text);
      setMessage('Saved');
      saved();
    } catch (problem) {
      setMessage(problem instanceof Error ? problem.message : 'It could not be saved');
    }
  };

  if (type || !isText(content.bytes)) {
    return (
      <Dialog title={name} close={close} wide={Boolean(type)}>
        {type ? <img className="photo" src={url} alt={name} /> : <p>This kind of file cannot be shown here. You can download it.</p>}
        <footer>
          <button type="button" onClick={() => download(name, content.bytes)}>
            Download
          </button>
        </footer>
      </Dialog>
    );
  }
  return (
    <Dialog title={text === before ? name : `${name} (not saved)`} close={() => (text === before ? close() : setAsking(true))} wide>
      <textarea
        value={text}
        readOnly={!content.writable}
        aria-label={`Content of ${name}`}
        spellCheck={false}
        onChange={(event) => {
          setText(event.target.value);
          setMessage('');
        }}
        onKeyDown={(event) => {
          if ((event.ctrlKey || event.metaKey) && event.key === 's') {
            event.preventDefault();
            if (content.writable) save();
          }
        }}
      />
      <footer>
        {asking ? (
          <>
            <p role="alert">Close without saving?</p>
            <button type="button" onClick={() => setAsking(false)}>
              Keep writing
            </button>
            <button type="button" className="is-main" onClick={close}>
              Close anyway
            </button>
          </>
        ) : (
          <>
            <p role="status">{message}</p>
            <button type="button" className="is-main" onClick={save} disabled={!content.writable || text === before}>
              Save
            </button>
          </>
        )}
      </footer>
    </Dialog>
  );
}

export function Properties({ shell, item, run, close }: { shell: Shell; item: Item; run: (command: string) => void; close: () => void }) {
  const info = shell.fs.stat(item.path);
  const mine = info.owner !== 0;
  const isFolder = info.type === 'directory';
  const blocks = info.blocks.length + (info.indirect ? 1 : 0);
  const rows: [string, ReactNode][] = [
    ['Kind', kindOf(item).name],
    ['Folder', <code>{parentOf(item.path)}</code>],
    ['Size', `${sizeLabel(info.size)}, ${blocks} ${blocks === 1 ? 'block' : 'blocks'} on the disk`],
    ['Changed', dateLabel(info.modified)],
    ['Owner', userName(info.owner)],
    ['Inode', `${info.number}, with ${info.links} ${info.links === 1 ? 'name' : 'names'}`],
    ['Permissions', <code>{`${modeText(info)}  ${info.mode.toString(8).padStart(3, '0')}`}</code>],
  ];
  const rights: [string, number][] = [['Read', 4], ['Write', 2], [isFolder ? 'Go inside' : 'Run as a program', 1]];
  return (
    <Dialog title={baseName(item.path)} close={close}>
      <dl>
        {rows.map(([term, value]) => (
          <div key={term}>
            <dt>{term}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <table>
        <thead>
          <tr>
            <th scope="col">Who may</th>
            {rights.map(([name]) => (
              <th scope="col" key={name}>
                {name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {([['Owner', 'u', 6], ['Everyone else', 'go', 0]] as const).map(([who, letter, shift]) => (
            <tr key={who}>
              <th scope="row">{who}</th>
              {rights.map(([name, bit], i) => {
                const on = ((info.mode >> shift) & bit) !== 0;
                return (
                  <td key={name}>
                    <input
                      type="checkbox"
                      checked={on}
                      disabled={!mine}
                      aria-label={`${who}: ${name}`}
                      onChange={() => run(`chmod ${letter}${on ? '-' : '+'}${'rwx'[i]}`)}
                    />
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {!mine && <p className="quiet">This belongs to the system. Only root can change it, with sudo in the terminal.</p>}
    </Dialog>
  );
}

const KEYS: [string, string][] = [
  ['Enter', 'Open'],
  ['Backspace', 'Go one folder up'],
  ['Alt + ← →', 'Back and forward'],
  ['F7', 'New folder'],
  ['F8', 'New file'],
  ['F2', 'Rename'],
  ['Ctrl + C, X, V', 'Copy, cut, paste'],
  ['Ctrl + Z', 'Undo the last change'],
  ['Ctrl + A', 'Select everything'],
  ['Delete', 'Move to the trash'],
  ['Shift + Delete', 'Delete for ever'],
  ['Middle click', 'Open a folder in a new tab'],
  ['Ctrl + F', 'Search'],
  ['Ctrl + H', 'Show hidden files'],
  ['Ctrl + `', 'Go to the terminal and back'],
];

export function Help({ close, reset }: { close: () => void; reset: () => void }) {
  return (
    <Dialog title="Help" close={close}>
      <p>
        A small Linux computer that runs in your browser. Whatever you do with the mouse appears in the terminal as a Linux command, so it is also a way to learn them. Your files stay in this browser and are never sent anywhere.
      </p>
      <dl className="keys">
        {KEYS.map(([keys, what]) => (
          <div key={keys}>
            <dt>
              <kbd>{keys}</kbd>
            </dt>
            <dd>{what}</dd>
          </div>
        ))}
      </dl>
      <footer>
        <a href="https://github.com/Niazul11/file-system-simulator">Code on GitHub</a>
        <button type="button" onClick={reset}>
          Start with a new disk
        </button>
      </footer>
    </Dialog>
  );
}
