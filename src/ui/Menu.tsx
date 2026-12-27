import { useEffect, useLayoutEffect, useRef, useState } from 'react';

export type MenuEntry = { name: string; keys?: string; run: () => void; off?: boolean } | '-';

export function Menu({ at, entries, close }: { at: { x: number; y: number }; entries: MenuEntry[]; close: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState(at);

  useLayoutEffect(() => {
    const { width, height } = box.current!.getBoundingClientRect();
    setPlace({ x: Math.max(8, Math.min(at.x, window.innerWidth - width - 8)), y: Math.max(8, Math.min(at.y, window.innerHeight - height - 8)) });
    box.current!.querySelector('button')?.focus();
  }, [at]);

  useEffect(() => {
    const outside = (event: Event) => !box.current?.contains(event.target as Node) && close();
    window.addEventListener('pointerdown', outside, true);
    window.addEventListener('blur', close);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('blur', close);
      window.removeEventListener('resize', close);
    };
  }, [close]);

  return (
    <div
      ref={box}
      className="menu"
      role="menu"
      style={{ left: place.x, top: place.y }}
      onContextMenu={(event) => event.preventDefault()}
      onKeyDown={(event) => {
        event.stopPropagation();
        const buttons = [...box.current!.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
        const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
        if (event.key === 'Escape' || event.key === 'Tab') close();
        else if (step) buttons.at((buttons.indexOf(document.activeElement as HTMLButtonElement) + step) % buttons.length)?.focus();
        else return;
        event.preventDefault();
      }}
    >
      {entries.map((entry, i) =>
        entry === '-' ? (
          <hr key={i} />
        ) : (
          <button
            key={entry.name}
            type="button"
            role="menuitem"
            disabled={entry.off}
            onClick={() => {
              close();
              entry.run();
            }}
          >
            {entry.name}
            {entry.keys && <kbd>{entry.keys}</kbd>}
          </button>
        ),
      )}
    </div>
  );
}
