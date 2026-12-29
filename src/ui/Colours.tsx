import { useEffect, useRef } from 'react';
import { FolderPicture } from './icons';

// Each one is a folder colour with a background that suits it, light and dark. They are in index.css.
const COLOURS = [['orange', 'Black + orange'], ['yellow', 'Black + yellow'], ['red', 'Black + red'], ['green', 'Black + green'], ['blue', 'Black + blue'], ['purple', 'Black + purple']] as const;

export type Colour = (typeof COLOURS)[number][0];

interface Props {
  button: HTMLElement; // the panel opens below it
  colour: Colour;
  choose: (colour: Colour) => void;
  close: () => void;
}

export function Colours({ button, colour, choose, close }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const place = button.getBoundingClientRect();

  useEffect(() => {
    box.current?.querySelector<HTMLElement>('input:checked')?.focus();
  }, []);
  useEffect(() => {
    const outside = (event: Event) => !box.current?.contains(event.target as Node) && !button.contains(event.target as Node) && close();
    window.addEventListener('pointerdown', outside, true);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('resize', close);
    };
  }, [button, close]);

  return (
    <div
      ref={box}
      className="colours"
      role="dialog"
      aria-label="Colours"
      style={{ top: place.bottom + 6, right: window.innerWidth < 736 ? 8 : window.innerWidth - place.right - 40 }}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key !== 'Escape') return;
        close();
        button.focus();
      }}
    >
      {COLOURS.map(([id, name]) => (
        <label key={id} data-colour={id}>
          <input type="radio" name="colour" checked={colour === id} onChange={() => choose(id)} />
          <span>
            <FolderPicture full />
          </span>
          {name}
        </label>
      ))}
    </div>
  );
}
