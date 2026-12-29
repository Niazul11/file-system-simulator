import { ChevronDown, ChevronUp, Maximize2, Minimize2, SquareTerminal } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type RefObject } from 'react';
import type { Shell } from '../shell/shell';
import type { Line } from '../useComputer';

export type Size = 'closed' | 'normal' | 'full';

interface Props {
  shell: Shell;
  lines: Line[];
  run: (line: string) => void;
  print: (line: Omit<Line, 'id'>) => void;
  clear: () => void;
  size: Size;
  setSize: (size: Size) => void;
  height: number;
  inputRef: RefObject<HTMLInputElement | null>;
}

// Turns the colour codes of Linux programs into spans.
function Colored({ text }: { text: string }) {
  const parts = text.split(/\x1b\[([\d;]*)m/);
  return parts.map((part, i) => (i % 2 === 1 || part === '' ? null : <span key={i} className={i > 0 ? `color-${parts[i - 1].replace(/\D/g, '')}` : undefined}>{part}</span>));
}

function Prompt({ place }: { place: string }) {
  return (
    <span className="prompt">
      <b>user@linux</b>:<i>{place}</i>${' '}
    </span>
  );
}

export function Terminal({ shell, lines, run, print, clear, size, setSize, height, inputRef }: Props) {
  const [text, setText] = useState('');
  const [older, setOlder] = useState(0); // how many commands back the arrow keys went
  const draft = useRef('');
  const screen = useRef<HTMLDivElement>(null);
  const ruler = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    screen.current?.scrollTo(0, screen.current.scrollHeight);
  }, [lines, size]);

  // ls needs to know how many letters fit into one line
  useEffect(() => {
    if (!screen.current || !ruler.current) return;
    const letter = ruler.current;
    const box = screen.current;
    const observer = new ResizeObserver(() => {
      const width = letter.getBoundingClientRect().width / 10;
      if (width > 0) shell.columns = Math.max(20, Math.floor((box.clientWidth - 24) / width));
    });
    observer.observe(box);
    return () => observer.disconnect();
  }, [shell]);

  const show = (steps: number) => {
    const { history } = shell;
    const next = Math.max(0, Math.min(history.length, steps));
    if (older === 0) draft.current = text;
    setOlder(next);
    setText(next === 0 ? draft.current : history[history.length - next]);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const control = event.ctrlKey && !event.altKey && !event.metaKey;
    const input = event.currentTarget;
    if (event.key === 'Enter') {
      run(text);
      setText('');
      setOlder(0);
    } else if (event.key === 'ArrowUp') show(older + 1);
    else if (event.key === 'ArrowDown') show(older - 1);
    else if (event.key === 'Tab' && !event.shiftKey && text.trim()) {
      const { line, choices } = shell.complete(text.slice(0, input.selectionStart ?? text.length));
      if (choices.length > 0 && line === text) print({ kind: 'output', text: choices.join('  ') });
      setText(line + text.slice(input.selectionStart ?? text.length));
    } else if (control && event.key === 'l') clear();
    else if (control && event.key === 'u') setText('');
    else if (control && event.key === 'c' && input.selectionStart === input.selectionEnd && !window.getSelection()?.toString()) {
      print({ kind: 'command', text: `${text}^C`, place: shell.place });
      setText('');
      setOlder(0);
    } else return;
    event.preventDefault();
  };

  return (
    <section className={`terminal is-${size}`} style={size === 'normal' ? { height } : undefined} aria-label="Terminal">
      <header onDoubleClick={() => setSize(size === 'closed' ? 'normal' : 'closed')}>
        <SquareTerminal size={17} aria-hidden />
        <h2>Terminal</h2>
        <button type="button" onClick={() => setSize(size === 'full' ? 'normal' : 'full')} aria-label={size === 'full' ? 'Make the terminal smaller' : 'Fill the page with the terminal'}>
          {size === 'full' ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
        </button>
        <button type="button" onClick={() => setSize(size === 'closed' ? 'normal' : 'closed')} aria-label={size === 'closed' ? 'Open the terminal' : 'Close the terminal'}>
          {size === 'closed' ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
        </button>
      </header>
      <div className="screen" ref={screen} onClick={() => !window.getSelection()?.toString() && inputRef.current?.focus()}>
        <span className="ruler" ref={ruler} aria-hidden>
          0000000000
        </span>
        <div role="log" aria-live="polite">
          {lines.map((line) => (
            <pre key={line.id} className={`line is-${line.kind}`}>
              {line.place !== undefined && <Prompt place={line.place} />}
              {line.kind === 'command' ? <span className={line.byMouse ? 'by-mouse' : undefined} style={{ '--letters': line.text.length } as CSSProperties}>{line.text}</span> : <Colored text={line.text} />}
            </pre>
          ))}
        </div>
        <label className="entry">
          <Prompt place={shell.place} />
          <input
            ref={inputRef}
            value={text}
            onChange={(event) => {
              setText(event.target.value);
              setOlder(0);
            }}
            onKeyDown={onKeyDown}
            aria-label="Command"
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
          />
        </label>
      </div>
    </section>
  );
}
