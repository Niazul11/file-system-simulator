// The file system itself. All its state is on the disk: this class only reads and writes blocks.
import { BLOCK_COUNT, BLOCK_SIZE, Disk } from './disk';
import {
  BLOCK_BITMAP, DATA_BLOCKS, DATA_START, decodeEntry, decodeInode, decodeNumbers, DIRECT, emptyInode, encodeEntry, encodeInode, encodeNumbers,
  ENTRIES_PER_BLOCK, Entry, ENTRY_SIZE,
  getBit, Inode, INODE_BITMAP, INODE_COUNT, INODE_SIZE, INODE_TABLE, MAGIC, MAX_FILE_BLOCKS, MAX_NAME, PER_INDIRECT, ROOT, setBit, SUPERBLOCK,
} from './layout';
import { Changes, MAX_JOURNALED, recover, Recovery, writeThroughJournal } from './journal';

// A normal mistake such as "file not found". Nothing has been written when it is thrown.
export class FsError extends Error {
  constructor(
    readonly path: string,
    readonly reason: string,
  ) {
    super(path ? `${path}: ${reason}` : reason);
  }
}

export const NOT_FOUND = 'No such file or directory';
export const NOT_DIRECTORY = 'Not a directory';
export const IS_DIRECTORY = 'Is a directory';
export const EXISTS = 'File exists';
export const DENIED = 'Permission denied';
export const NOT_PERMITTED = 'Operation not permitted';

const READ = 4;
const WRITE = 2;
const ENTER = 1; // the x bit of a directory

export const splitPath = (path: string) => path.split('/').filter(Boolean);

export class FileSystem {
  // Blocks changed by the running operation. They reach the disk together, in commit().
  private metadata: Changes = new Map();
  private contents: Changes = new Map();

  user = 0; // who is asking: root (0) may do everything

  constructor(
    readonly disk: Disk,
    public useJournal = true,
    private now = () => Math.floor(Date.now() / 1000),
  ) {}

  static format(disk: Disk) {
    const block = (...bytes: number[]) => {
      const data = new Uint8Array(BLOCK_SIZE);
      data.set(bytes);
      return data;
    };
    for (let i = 0; i < BLOCK_COUNT; i++) disk.write(i, block(), 'empty block');

    const blocks = block();
    for (let i = 0; i < DATA_START; i++) setBit(blocks, i, true);
    disk.write(BLOCK_BITMAP, blocks, 'block bitmap');
    disk.write(INODE_BITMAP, block(0b11), 'inode bitmap'); // inode 0 (never used) and the root directory
    const table = block();
    table.set(encodeInode({ ...emptyInode(), type: 'directory', mode: 0o755, links: 1, modified: Math.floor(Date.now() / 1000) }), ROOT * INODE_SIZE);
    disk.write(INODE_TABLE, table, 'inode table');
    disk.write(SUPERBLOCK, block(...MAGIC), 'superblock');
  }

  // Must run once after every start, before anything else.
  mount(): Recovery {
    if (!MAGIC.every((byte, i) => this.disk.read(SUPERBLOCK)[i] === byte)) throw new FsError('', 'This disk is not formatted');
    return recover(this.disk);
  }

  // ---------- operations

  list(path: string): (Entry & { info: Inode })[] {
    const { number, inode } = this.find(path);
    if (inode.type !== 'directory') throw new FsError(path, NOT_DIRECTORY);
    this.need(inode, READ, path);
    return this.entries(number)
      .map((e) => ({ inode: e.inode, name: e.name, info: this.inode(e.inode) }))
      .sort((a, b) => (a.name < b.name ? -1 : 1));
  }

  stat(path: string) {
    const { number, inode } = this.find(path);
    return { number, ...inode, blocks: this.blocksOf(inode) };
  }

  exists(path: string): boolean {
    try {
      this.find(path);
      return true;
    } catch {
      return false;
    }
  }

  readFile(path: string): Uint8Array {
    const { inode } = this.find(path);
    if (inode.type === 'directory') throw new FsError(path, IS_DIRECTORY);
    this.need(inode, READ, path);
    const bytes = new Uint8Array(inode.size);
    this.blocksOf(inode).forEach((block, i) => bytes.set(this.read(block).subarray(0, inode.size - i * BLOCK_SIZE), i * BLOCK_SIZE));
    return bytes;
  }

  // Creates the file, or replaces all of its content.
  writeFile(path: string, content: Uint8Array) {
    this.change(() => {
      const { parent, name, number } = this.locate(path, false);
      if (number && this.inode(number).type === 'directory') throw new FsError(path, IS_DIRECTORY);
      // An existing file needs its own permission, a new one needs the permission of its directory.
      this.need(this.inode(number || parent), number ? WRITE : WRITE | ENTER, path);
      const target = number || this.create('file', parent, name);
      this.replaceContent(target, content);
    });
  }

  makeDirectory(path: string) {
    this.change(() => {
      const { parent, name, number } = this.locate(path);
      if (number) throw new FsError(path, EXISTS);
      this.create('directory', parent, name);
    });
  }

  // A second name for the same file. The content stays until the last name is removed.
  link(from: string, to: string) {
    this.change(() => {
      const { number, inode } = this.find(from);
      if (inode.type === 'directory') throw new FsError(from, 'hard link not allowed for directory');
      const { parent, name, number: taken } = this.locate(to);
      if (taken) throw new FsError(to, EXISTS);
      this.addEntry(parent, { inode: number, name });
      this.saveInode(number, { ...inode, links: inode.links + 1 });
    });
  }

  removeFile(path: string) {
    this.change(() => {
      const { parent, name, number } = this.locate(path);
      if (!number) throw new FsError(path, NOT_FOUND);
      if (this.inode(number).type === 'directory') throw new FsError(path, IS_DIRECTORY);
      this.removeEntry(parent, name);
      this.dropLink(number);
    });
  }

  removeDirectory(path: string) {
    this.change(() => {
      const { parent, name, number } = this.locate(path);
      if (!number) throw new FsError(path, NOT_FOUND);
      if (this.inode(number).type !== 'directory') throw new FsError(path, NOT_DIRECTORY);
      if (this.entries(number).length > 0) throw new FsError(path, 'Directory not empty');
      this.removeEntry(parent, name);
      this.dropLink(number);
    });
  }

  // Removes a directory with everything in it, as one change: after a power cut it is all there or all gone.
  removeTree(path: string) {
    this.change(() => {
      const { parent, name, number } = this.locate(path);
      if (!number) throw new FsError(path, NOT_FOUND);
      this.removeEntry(parent, name);
      this.dropTree(number, path);
    });
  }

  // Moves or renames. An existing file at the new place is replaced in the same step, so one of the two always exists.
  rename(from: string, to: string) {
    this.change(() => {
      const source = this.locate(from);
      if (!source.number) throw new FsError(from, NOT_FOUND);
      const target = this.locate(to);
      if (target.number === source.number) return;
      const isDirectory = this.inode(source.number).type === 'directory';
      if (isDirectory && splitPath(from).every((part, i) => part === splitPath(to)[i])) throw new FsError(from, 'cannot move a directory into itself');
      if (target.number) {
        if (isDirectory || this.inode(target.number).type === 'directory') throw new FsError(to, EXISTS);
        this.removeEntry(target.parent, target.name);
        this.dropLink(target.number);
      }
      this.removeEntry(source.parent, source.name);
      this.addEntry(target.parent, { inode: source.number, name: target.name });
    });
  }

  setMode(path: string, mode: number) {
    this.change(() => {
      const { number, inode } = this.find(path);
      if (this.user !== 0 && this.user !== inode.owner) throw new FsError(path, NOT_PERMITTED);
      this.saveInode(number, { ...inode, mode: mode & 0o777 });
    });
  }

  setOwner(path: string, owner: number) {
    this.change(() => {
      const { number, inode } = this.find(path);
      if (this.user !== 0) throw new FsError(path, NOT_PERMITTED);
      this.saveInode(number, { ...inode, owner });
    });
  }

  // Sets the "last changed" time to now.
  touch(path: string) {
    this.change(() => {
      const { number, inode } = this.find(path);
      this.need(inode, WRITE, path);
      this.saveInode(number, { ...inode, modified: this.now() });
    });
  }

  usage() {
    const blocks = this.read(BLOCK_BITMAP);
    const inodes = this.read(INODE_BITMAP);
    let usedBlocks = 0;
    let usedInodes = 0;
    for (let i = DATA_START; i < BLOCK_COUNT; i++) if (getBit(blocks, i)) usedBlocks++;
    for (let i = ROOT; i < INODE_COUNT; i++) if (getBit(inodes, i)) usedInodes++;
    return { usedBlocks, totalBlocks: DATA_BLOCKS, usedInodes, totalInodes: INODE_COUNT - 1 };
  }

  // ---------- one operation = one change on the disk

  // Runs the operation in memory first. If it fails (no space, bad path), the disk has not been touched.
  change(work: () => void) {
    this.metadata = new Map();
    this.contents = new Map();
    try {
      work();
      this.commit();
    } finally {
      this.metadata = new Map();
      this.contents = new Map();
    }
  }

  private commit() {
    for (const [block, { data }] of this.metadata) {
      if (data.every((byte, i) => byte === this.disk.read(block)[i])) this.metadata.delete(block);
    }
    // Writes go out sorted by position, as a disk would do it.
    const changes: Changes = new Map([...this.metadata].sort(([a], [b]) => a - b));
    if (this.useJournal && changes.size > MAX_JOURNALED) throw new FsError('', 'This change is too large for the journal');

    // File content is written first and straight to its place. That is safe, because replaceContent() only uses
    // blocks that are free on the disk: until the metadata is saved, nothing points to them.
    for (const [block, { data, what }] of this.contents) this.disk.write(block, data, what);
    if (changes.size === 0) return;
    if (this.useJournal) writeThroughJournal(this.disk, changes);
    else for (const [block, { data, what }] of changes) this.disk.write(block, data, what);
  }

  // ---------- blocks and inodes

  read(block: number): Uint8Array {
    return (this.metadata.get(block) ?? this.contents.get(block))?.data.slice() ?? this.disk.read(block);
  }

  private save(block: number, data: Uint8Array, what: string) {
    this.metadata.set(block, { data, what });
  }

  inode(number: number): Inode {
    const at = number * INODE_SIZE;
    const block = this.read(INODE_TABLE + Math.floor(at / BLOCK_SIZE));
    return decodeInode(block.subarray(at % BLOCK_SIZE, (at % BLOCK_SIZE) + INODE_SIZE));
  }

  saveInode(number: number, inode: Inode) {
    const at = number * INODE_SIZE;
    const block = INODE_TABLE + Math.floor(at / BLOCK_SIZE);
    const data = this.read(block);
    data.set(encodeInode(inode), at % BLOCK_SIZE);
    this.save(block, data, 'inode table');
  }

  // The data blocks of a file or directory, in order.
  blocksOf(inode: Inode): number[] {
    const count = Math.ceil(inode.size / BLOCK_SIZE);
    const blocks = inode.direct.slice(0, count);
    return count > DIRECT ? [...blocks, ...decodeNumbers(this.read(inode.indirect), Math.min(count - DIRECT, PER_INDIRECT))] : blocks;
  }

  private takeBlock(): number {
    const map = this.read(BLOCK_BITMAP);
    for (let i = DATA_START; i < BLOCK_COUNT; i++) {
      if (getBit(map, i)) continue;
      this.markBlock(i, true);
      return i;
    }
    throw new FsError('', 'No space left on device');
  }

  markBlock(block: number, used: boolean) {
    const map = this.read(BLOCK_BITMAP);
    setBit(map, block, used);
    this.save(BLOCK_BITMAP, map, 'block bitmap');
  }

  markInode(number: number, used: boolean) {
    const map = this.read(INODE_BITMAP);
    setBit(map, number, used);
    this.save(INODE_BITMAP, map, 'inode bitmap');
  }

  // Points the inode to these blocks: four directly, the rest through the indirect block.
  private pointTo(inode: Inode, blocks: number[]): Inode {
    if (blocks.length > MAX_FILE_BLOCKS) throw new FsError('', 'File too large');
    const direct = Array.from({ length: DIRECT }, (_, i) => blocks[i] ?? 0);
    let indirect = 0;
    if (blocks.length > DIRECT) {
      indirect = inode.indirect || this.takeBlock();
      this.save(indirect, encodeNumbers(blocks.slice(DIRECT)), 'indirect block');
    }
    return { ...inode, direct, indirect };
  }

  private freeContent(inode: Inode) {
    for (const block of this.blocksOf(inode)) this.markBlock(block, false);
    if (inode.indirect) this.markBlock(inode.indirect, false);
  }

  // Writes the new content to new blocks and then switches the inode over. The old blocks are never overwritten,
  // so after a crash the file has either all of the old content or all of the new one.
  private replaceContent(number: number, content: Uint8Array) {
    const old = this.inode(number);
    const count = Math.ceil(content.length / BLOCK_SIZE);
    if (count > MAX_FILE_BLOCKS) throw new FsError('', 'File too large');
    const blocks = Array.from({ length: count }, (_, i) => {
      const block = this.takeBlock();
      const data = new Uint8Array(BLOCK_SIZE);
      data.set(content.subarray(i * BLOCK_SIZE, (i + 1) * BLOCK_SIZE));
      this.contents.set(block, { data, what: 'file content' });
      return block;
    });
    const next = this.pointTo({ ...old, indirect: 0 }, blocks);
    this.freeContent(old); // only now, so the new content cannot land on the old blocks
    this.saveInode(number, { ...next, size: content.length, modified: this.now() });
  }

  private create(type: 'file' | 'directory', parent: number, name: string): number {
    const map = this.read(INODE_BITMAP);
    let number = ROOT;
    while (number < INODE_COUNT && getBit(map, number)) number++;
    if (number === INODE_COUNT) throw new FsError('', 'No space left on device (no free inode)');
    this.markInode(number, true);
    this.saveInode(number, {
      ...emptyInode(), type, owner: this.user, mode: type === 'directory' ? 0o755 : 0o644, links: 1, modified: this.now(),
    });
    this.addEntry(parent, { inode: number, name });
    return number;
  }

  // Removes one name. When it was the last one, the file and its blocks are freed.
  private dropLink(number: number) {
    const inode = this.inode(number);
    if (inode.links > 1) return this.saveInode(number, { ...inode, links: inode.links - 1 });
    this.freeContent(inode);
    this.saveInode(number, emptyInode());
    this.markInode(number, false);
  }

  private dropTree(number: number, path: string) {
    const inode = this.inode(number);
    const inside = inode.type === 'directory' ? this.entries(number) : [];
    if (inside.length > 0) this.need(inode, WRITE | ENTER, path);
    for (const entry of inside) this.dropTree(entry.inode, `${path}/${entry.name}`);
    this.dropLink(number); // a file that also has a name outside this directory only loses one link
  }

  // ---------- directories

  // The used entries of a directory, each with the place where it is stored.
  entries(directory: number): (Entry & { block: number; offset: number })[] {
    return this.slots(directory).filter((slot) => slot.inode !== 0);
  }

  private slots(directory: number) {
    return this.blocksOf(this.inode(directory)).flatMap((block) => {
      const data = this.read(block);
      return Array.from({ length: ENTRIES_PER_BLOCK }, (_, i) => {
        const offset = i * ENTRY_SIZE;
        return { ...decodeEntry(data.subarray(offset, offset + ENTRY_SIZE)), block, offset };
      });
    });
  }

  private addEntry(directory: number, entry: Entry) {
    let slot: { block: number; offset: number } | undefined = this.slots(directory).find((s) => s.inode === 0);
    if (!slot) {
      const inode = this.inode(directory);
      const block = this.takeBlock();
      this.save(block, new Uint8Array(BLOCK_SIZE), 'directory');
      this.saveInode(directory, { ...this.pointTo(inode, [...this.blocksOf(inode), block]), size: inode.size + BLOCK_SIZE });
      slot = { block, offset: 0 };
    }
    this.writeEntry(slot, entry);
    this.saveInode(directory, { ...this.inode(directory), modified: this.now() });
  }

  private removeEntry(directory: number, name: string) {
    this.writeEntry(this.entries(directory).find((e) => e.name === name)!, { inode: 0, name: '' });
    this.saveInode(directory, { ...this.inode(directory), modified: this.now() });
  }

  writeEntry({ block, offset }: { block: number; offset: number }, entry: Entry) {
    const data = this.read(block);
    data.set(encodeEntry(entry), offset);
    this.save(block, data, 'directory');
  }

  // ---------- paths and permissions

  // May the current user do this? The first three bits are for the owner, the last three for everyone else.
  allows(inode: Inode, wanted: number): boolean {
    if (this.user === 0) return true;
    const bits = this.user === inode.owner ? inode.mode >> 6 : inode.mode;
    return (bits & wanted) === wanted;
  }

  private need(inode: Inode, wanted: number, path: string) {
    if (!this.allows(inode, wanted)) throw new FsError(path, DENIED);
  }

  private find(path: string): { number: number; inode: Inode } {
    let number = ROOT;
    for (const part of splitPath(path)) {
      const inode = this.inode(number);
      if (inode.type !== 'directory') throw new FsError(path, NOT_DIRECTORY);
      this.need(inode, ENTER, path);
      const inside = this.entries(number).find((e) => e.name === part);
      if (!inside) throw new FsError(path, NOT_FOUND);
      number = inside.inode;
    }
    return { number, inode: this.inode(number) };
  }

  // Used by every change: the directory that holds the path, the last name, and its inode number (0 when it is new).
  private locate(path: string, changesDirectory = true) {
    const parts = splitPath(path);
    const name = parts.pop();
    if (!name) throw new FsError('/', NOT_PERMITTED);
    if (new TextEncoder().encode(name).length > MAX_NAME) throw new FsError(path, 'File name too long');
    if (/[\x00-\x1f\x7f]/.test(name)) throw new FsError(path, 'Invalid file name');
    const { number: parent, inode } = this.find(`/${parts.join('/')}`);
    if (inode.type !== 'directory') throw new FsError(path, NOT_DIRECTORY);
    const number = this.entries(parent).find((e) => e.name === name)?.inode ?? 0;
    if (changesDirectory) this.need(inode, WRITE | ENTER, path);
    return { parent, name, number };
  }
}
