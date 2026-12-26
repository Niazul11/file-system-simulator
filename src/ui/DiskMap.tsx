import { KeyboardEvent, useRef } from 'react';
import type { BlockInfo, BlockKind } from '../fs/block-map';
import type { Write } from '../fs/disk';

const COLUMNS = 16;

export const KIND_NAMES: Record<BlockKind, string> = {
  superblock: 'Superblock',
  bitmap: 'Bitmaps',
  inodes: 'Inode table',
  journal: 'Journal',
  directory: 'Directory',
  file: 'File content',
  indirect: 'Indirect block',
  lost: 'Lost (used, but no file has it)',
  free: 'Free',
};

interface Props {
  blocks: BlockInfo[];
  writes: Write[];
  changeId: number; // a new number starts the flashes again
  selected: number;
  onSelect: (block: number) => void;
}

export default function DiskMap({ blocks, writes, changeId, selected, onSelect }: Props) {
  const grid = useRef<HTMLDivElement>(null);
  // For each written block, the position of its last write. The flashes play in that order.
  const written = new Map(writes.map((w, i) => [w.block, i]));
  // One set of writes always takes about a second and a half, however many there are.
  const pause = Math.min(120, 1500 / Math.max(1, writes.length));
  const owner = blocks[selected].owner;

  // The map is one tab stop; the arrow keys move inside it.
  function move(e: KeyboardEvent) {
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: COLUMNS, ArrowUp: -COLUMNS }[e.key];
    if (!step) return;
    e.preventDefault();
    const next = selected + step;
    if (next < 0 || next >= blocks.length) return;
    onSelect(next);
    (grid.current!.children[next] as HTMLElement).focus();
  }

  return (
    <>
      <div className="disk" ref={grid} role="group" aria-label="Blocks of the disk" onKeyDown={move}>
        {blocks.map(({ kind, owner: path }, i) => (
          <button
            key={i}
            className={`block ${kind}${written.has(i) ? ' written' : ''}${owner && owner === path ? ' same-owner' : ''}`}
            aria-label={`Block ${i}, ${KIND_NAMES[kind]}${path ? ` of ${path}` : ''}${written.has(i) ? ', just written' : ''}`}
            aria-pressed={i === selected}
            tabIndex={i === selected ? 0 : -1}
            onClick={() => onSelect(i)}
          >
            {i}
            {written.has(i) && <span key={changeId} className="flash" style={{ animationDelay: `${written.get(i)! * pause}ms` }} aria-hidden />}
          </button>
        ))}
      </div>
      <ul className="legend">
        {(Object.keys(KIND_NAMES) as BlockKind[]).map((kind) => (
          <li key={kind}>
            <span className={`swatch ${kind}`} aria-hidden /> {KIND_NAMES[kind]}
          </li>
        ))}
        <li>
          <span className="swatch written" aria-hidden /> Written by the last change
        </li>
      </ul>
    </>
  );
}
