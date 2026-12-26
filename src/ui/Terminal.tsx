import { FormEvent, KeyboardEvent, useEffect, useRef, useState } from 'react';
import type { Line } from '../shell';

export default function Terminal({ lines, cwd, onRun }: { lines: Line[]; cwd: string; onRun: (command: string) => void }) {
  const [input, setInput] = useState('');
  const [history, setHistory] = useState<string[]>([]);
  const [position, setPosition] = useState(0); // how many commands back the arrow keys have gone
  const output = useRef<HTMLDivElement>(null);

  useEffect(() => {
    output.current!.scrollTop = output.current!.scrollHeight;
  }, [lines]);

  function submit(e: FormEvent) {
    e.preventDefault();
    if (input.trim()) setHistory([...history, input]);
    setPosition(0);
    setInput('');
    onRun(input);
  }

  function recall(e: KeyboardEvent) {
    const next = position + ({ ArrowUp: 1, ArrowDown: -1 }[e.key] ?? 0);
    if (next === position || next < 0 || next > history.length) return;
    e.preventDefault();
    setPosition(next);
    setInput(next === 0 ? '' : history[history.length - next]);
  }

  return (
    <div className="terminal">
      <div className="screen" ref={output} role="log" aria-label="Terminal output" tabIndex={0}>
        {lines.map((line, i) => (
          <pre key={i} className={line.kind}>
            {line.text}
          </pre>
        ))}
      </div>
      <form onSubmit={submit}>
        <label htmlFor="command">{cwd} $</label>
        <input id="command" value={input} onChange={(e) => setInput(e.target.value)} onKeyDown={recall} placeholder="Type a command, for example: ls"
          autoComplete="off" autoCapitalize="none" spellCheck={false} />
      </form>
    </div>
  );
}
