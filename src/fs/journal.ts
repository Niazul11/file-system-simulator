// The write-ahead journal. A change to the file system usually touches several blocks, and the power can go out
// between any two writes. So the new blocks are first written to the journal, then a commit block, and only then to
// their real places:
//
//   header (number of the change, which blocks) | copy 1 | copy 2 | ... | commit block (checksum)
//
// After a crash there are two cases. The commit block is there and matches: copy the blocks to their places again.
// It is not there: the change never happened, and the real places have not been touched yet.
import { BLOCK_SIZE, Disk } from './disk';
import { decodeNumbers, encodeNumbers, JOURNAL_BLOCKS, JOURNAL_START } from './layout';

const HEADER = 0x4a; // "J"
const COMMIT = 0x43; // "C"
export const MAX_JOURNALED = JOURNAL_BLOCKS - 2; // minus the header and the commit block

export type Changes = Map<number, { data: Uint8Array; what: string }>;

export function writeThroughJournal(disk: Disk, changes: Changes) {
  const list = [...changes];
  const number = decodeNumbers(disk.read(JOURNAL_START), 3)[2];
  const header = encodeNumbers([HEADER, list.length, number, ...list.map(([block]) => block)]);

  disk.write(JOURNAL_START, header, 'journal header');
  list.forEach(([, { data, what }], i) => disk.write(JOURNAL_START + 1 + i, data, `journal copy of ${what}`));
  disk.write(JOURNAL_START + 1 + list.length, commitBlock(disk, list.length), 'journal commit');

  // From here on the change is safe: a crash now is repaired by recover().
  for (const [block, { data, what }] of list) disk.write(block, data, what);
  clear(disk, number);
}

// The empty journal keeps the number of the next change. Two changes to the same blocks would otherwise have the same
// header, and the old commit block would still fit when the power goes out right after the new header.
function clear(disk: Disk, number: number) {
  disk.write(JOURNAL_START, encodeNumbers([0, 0, (number + 1) & 0xffff]), 'journal cleared');
}

export type Recovery = 'nothing to do' | 'finished' | 'discarded';

// Runs when the computer starts. It can itself be interrupted: running it again gives the same result.
export function recover(disk: Disk): Recovery {
  const header = decodeNumbers(disk.read(JOURNAL_START), 3 + MAX_JOURNALED);
  const count = header[1];
  if (header[0] !== HEADER || count > MAX_JOURNALED) return 'nothing to do';

  const saved = disk.read(JOURNAL_START + 1 + count);
  const committed = commitBlock(disk, count).every((byte, i) => byte === saved[i]);
  if (committed) {
    for (let i = 0; i < count; i++) disk.write(header[3 + i], disk.read(JOURNAL_START + 1 + i), 'recovered from the journal');
  }
  clear(disk, header[2]);
  return committed ? 'finished' : 'discarded';
}

// The checksum covers the header and all copies, so an old commit block can never approve a half-written journal.
function commitBlock(disk: Disk, count: number): Uint8Array {
  let hash = 0x811c9dc5; // FNV-1a
  for (let i = 0; i <= count; i++) {
    for (const byte of disk.read(JOURNAL_START + i)) hash = Math.imul(hash ^ byte, 0x01000193) >>> 0;
  }
  const block = new Uint8Array(BLOCK_SIZE);
  block.set([COMMIT, hash & 0xff, (hash >> 8) & 0xff, (hash >> 16) & 0xff, hash >>> 24]);
  return block;
}
