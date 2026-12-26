// Says what each block of the disk is used for, so the page can colour and explain it.
import { BLOCK_COUNT, BLOCK_SIZE } from './disk';
import { FileSystem } from './file-system';
import { BLOCK_BITMAP, DATA_START, getBit, INODE_BITMAP, INODE_COUNT, INODE_TABLE, JOURNAL_START, ROOT, SUPERBLOCK } from './layout';

export type BlockKind = 'superblock' | 'bitmap' | 'inodes' | 'journal' | 'directory' | 'file' | 'indirect' | 'lost' | 'free';

export interface BlockInfo {
  kind: BlockKind;
  owner?: string; // the path it belongs to
}

export function mapBlocks(fs: FileSystem): BlockInfo[] {
  const used = fs.read(BLOCK_BITMAP);
  const map = Array.from({ length: BLOCK_COUNT }, (_, i): BlockInfo => {
    if (i === SUPERBLOCK) return { kind: 'superblock' };
    if (i === BLOCK_BITMAP || i === INODE_BITMAP) return { kind: 'bitmap' };
    if (i >= INODE_TABLE && i < JOURNAL_START) return { kind: 'inodes' };
    if (i >= JOURNAL_START && i < DATA_START) return { kind: 'journal' };
    return { kind: getBit(used, i) ? 'lost' : 'free' }; // "lost" stays only when no file claims the block below
  });

  // The disk may be damaged, so every block number and inode number is checked before it is followed.
  const claim = (block: number, info: BlockInfo) => {
    if (block >= DATA_START && block < BLOCK_COUNT) map[block] = info;
  };
  const seen = new Set<number>();
  const visit = (number: number, path: string) => {
    if (seen.has(number) || number >= INODE_COUNT) return;
    seen.add(number);
    const inode = fs.inode(number);
    if (inode.type === 'free' || inode.size > BLOCK_SIZE * BLOCK_COUNT) return;
    const owner = path || '/';
    for (const block of fs.blocksOf(inode)) claim(block, { kind: inode.type === 'directory' ? 'directory' : 'file', owner });
    if (inode.indirect) claim(inode.indirect, { kind: 'indirect', owner });
    if (inode.type === 'directory') for (const entry of fs.entries(number)) visit(entry.inode, `${path}/${entry.name}`);
  };
  visit(ROOT, '');
  return map;
}
