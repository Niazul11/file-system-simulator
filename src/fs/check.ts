// Checks that everything on the disk agrees, and repairs it when it does not (like fsck on Linux).
// It walks the tree from the root and compares what it finds with the two bitmaps and the link counts.
import { BLOCK_COUNT, BLOCK_SIZE } from './disk';
import { FileSystem } from './file-system';
import { BLOCK_BITMAP, DATA_START, emptyInode, getBit, INODE_BITMAP, INODE_COUNT, MAX_FILE_BLOCKS, ROOT } from './layout';

const validBlock = (block: number) => block >= DATA_START && block < BLOCK_COUNT;

export function check(fs: FileSystem): string[] {
  return inspect(fs, false);
}

// Without a journal the lost information cannot be brought back. Repair only makes the disk consistent again:
// names without a file are removed, files without a name are deleted, and the bitmaps are rebuilt.
export function repair(fs: FileSystem): string[] {
  let problems: string[] = [];
  fs.change(() => {
    problems = inspect(fs, true);
  });
  return problems;
}

function inspect(fs: FileSystem, fix: boolean): string[] {
  const problems: string[] = [];
  const names = new Map<number, number>([[ROOT, 1]]); // inode -> how many names point to it
  const owner = new Map<number, number>(); // block -> inode

  const visit = (number: number, path: string) => {
    let inode = fs.inode(number);

    // Collect the blocks, and stop at the first one that is impossible or belongs to another file.
    const count = Math.ceil(inode.size / BLOCK_SIZE);
    const claim = (block: number) => {
      if (!validBlock(block) || owner.has(block)) return false;
      owner.set(block, number);
      return true;
    };
    const indirectFine = !inode.indirect || claim(inode.indirect);
    const blocks = count > MAX_FILE_BLOCKS || !indirectFine ? [] : fs.blocksOf(inode);
    const good = blocks.findIndex((block) => !claim(block));
    if (!indirectFine || count > MAX_FILE_BLOCKS || good !== -1) {
      problems.push(`${path || '/'} points to a block that is invalid or belongs to another file`);
      if (fix) {
        inode = { ...inode, size: Math.max(good, 0) * BLOCK_SIZE, indirect: indirectFine ? inode.indirect : 0 };
        fs.saveInode(number, inode);
      }
    }
    if (inode.type !== 'directory' || (!fix && good !== -1)) return;

    for (const entry of fs.entries(number)) {
      const child = `${path}/${entry.name}`;
      const target = entry.inode < INODE_COUNT ? fs.inode(entry.inode) : emptyInode();
      const seen = names.get(entry.inode) ?? 0;
      if (target.type === 'free' || (target.type === 'directory' && seen > 0)) {
        problems.push(`${child} is a name without a file`);
        if (fix) fs.writeEntry(entry, { inode: 0, name: '' });
        continue;
      }
      names.set(entry.inode, seen + 1);
      if (seen === 0) visit(entry.inode, child);
    }
  };
  visit(ROOT, '');

  const inodeMap = fs.read(INODE_BITMAP);
  for (let i = ROOT; i < INODE_COUNT; i++) {
    const inode = fs.inode(i);
    const links = names.get(i) ?? 0;
    if (links === 0 && inode.type !== 'free') {
      problems.push(`Inode ${i} holds a ${inode.type} that has no name`);
      if (fix) fs.saveInode(i, emptyInode());
    } else if (links !== inode.links) {
      problems.push(`Inode ${i} says it has ${inode.links} names, but there are ${links}`);
      if (fix) fs.saveInode(i, { ...inode, links });
    }
    if (getBit(inodeMap, i) !== links > 0) {
      problems.push(links > 0 ? `Inode ${i} is in use but marked free` : `Inode ${i} is marked used but nothing uses it`);
      if (fix) fs.markInode(i, links > 0);
    }
  }

  const blockMap = fs.read(BLOCK_BITMAP);
  for (let i = DATA_START; i < BLOCK_COUNT; i++) {
    if (getBit(blockMap, i) === owner.has(i)) continue;
    problems.push(owner.has(i) ? `Block ${i} is in use but marked free, so it could be overwritten` : `Block ${i} is marked used but no file has it`);
    if (fix) fs.markBlock(i, owner.has(i));
  }
  return problems;
}

