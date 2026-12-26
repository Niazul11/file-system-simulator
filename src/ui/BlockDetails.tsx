// Shows one block twice: what the bytes mean, and the bytes themselves.
import type { BlockInfo } from '../fs/block-map';
import { BLOCK_COUNT, BLOCK_SIZE } from '../fs/disk';
import {
  BLOCK_BITMAP, decodeEntry, decodeInode, ENTRIES_PER_BLOCK, ENTRY_SIZE, getBit, INODE_COUNT, INODE_SIZE, INODE_TABLE, JOURNAL_START,
} from '../fs/layout';
import { KIND_NAMES } from './DiskMap';

function meaning(block: number, info: BlockInfo, data: Uint8Array): string[] {
  const parts = (size: number) => Array.from({ length: BLOCK_SIZE / size }, (_, i) => data.subarray(i * size, (i + 1) * size));
  switch (info.kind) {
    case 'superblock':
      return [`Magic number "${String.fromCharCode(...data.subarray(0, 3))}": this disk is formatted.`];
    case 'bitmap': {
      const total = block === BLOCK_BITMAP ? BLOCK_COUNT : INODE_COUNT;
      const used = Array.from({ length: total }, (_, i) => i).filter((i) => getBit(data, i));
      return [`One bit for each ${block === BLOCK_BITMAP ? 'block' : 'inode'}. ${used.length} of ${total} are marked used.`];
    }
    case 'inodes':
      return parts(INODE_SIZE).map((bytes, i) => {
        const inode = decodeInode(bytes);
        const number = (block - INODE_TABLE) * (BLOCK_SIZE / INODE_SIZE) + i;
        if (inode.type === 'free') return `inode ${number}: free`;
        const pointers = [...inode.direct.filter(Boolean), ...(inode.indirect ? [`${inode.indirect} (indirect)`] : [])];
        return `inode ${number}: ${inode.type}, ${inode.size} bytes, ${inode.links} ${inode.links === 1 ? 'name' : 'names'}, blocks ${pointers.join(' ') || 'none'}`;
      });
    case 'directory':
      return Array.from({ length: ENTRIES_PER_BLOCK }, (_, i) => decodeEntry(data.subarray(i * ENTRY_SIZE, (i + 1) * ENTRY_SIZE))).map((e) =>
        e.inode ? `${e.name} is inode ${e.inode}` : 'empty slot',
      );
    case 'indirect':
      return [`More blocks of this file: ${[...data].filter(Boolean).join(' ')}`];
    case 'journal':
      if (data.every((b) => b === 0)) return ['Empty.'];
      return [data[0] === 0x4a && block === JOURNAL_START ? `Header: copies of ${data[1]} blocks follow, for blocks ${[...data.subarray(2, 2 + data[1])].join(' ')}.` : 'Left from an earlier change. The journal header decides whether it counts.'];
    case 'lost':
      return ['The bitmap says this block is used, but no file or directory points to it. fsck -y gives it back.'];
    case 'free':
      return [data.some(Boolean) ? 'Free, but the old bytes are still here. Deleting a file does not erase it.' : 'Free and never used.'];
    default:
      return ['Part of the content of the file.'];
  }
}

export default function BlockDetails({ block, info, data }: { block: number; info: BlockInfo; data: Uint8Array }) {
  const rows = Array.from({ length: 4 }, (_, i) => data.subarray(i * 16, i * 16 + 16));
  return (
    <section aria-live="polite">
      <h2>
        Block {block}: {KIND_NAMES[info.kind].replace(/ \(.*/, '')}
        {info.owner && <span className="owner"> of {info.owner}</span>}
      </h2>
      <ul className="meaning">
        {meaning(block, info, data).map((line, i) => (
          <li key={i}>{line}</li>
        ))}
      </ul>
      <pre className="hex">
        {rows.map((row) => {
          const hex = [...row].map((b) => b.toString(16).padStart(2, '0')).join(' ');
          const text = [...row].map((b) => (b >= 32 && b < 127 ? String.fromCharCode(b) : '·')).join('');
          return `${hex}  ${text}\n`;
        })}
      </pre>
    </section>
  );
}
