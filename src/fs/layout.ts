// Where everything lives on the disk, and how each structure is stored as bytes.
//
//   0        superblock      a magic number that says "this disk is formatted"
//   1        block bitmap    one bit per block: used or free
//   2        inode bitmap    one bit per inode: used or free
//   3 - 10   inode table     32 inodes of 16 bytes
//   11 - 26  journal         see journal.ts
//   27 - 127 data            file contents, directories and indirect blocks
import { BLOCK_COUNT, BLOCK_SIZE } from './disk';

export const SUPERBLOCK = 0;
export const BLOCK_BITMAP = 1;
export const INODE_BITMAP = 2;
export const INODE_TABLE = 3;
export const INODE_SIZE = 16;
export const INODE_COUNT = 32;
export const JOURNAL_START = 11;
export const JOURNAL_BLOCKS = 16;
export const DATA_START = JOURNAL_START + JOURNAL_BLOCKS;
export const DATA_BLOCKS = BLOCK_COUNT - DATA_START;

export const MAGIC = [0x46, 0x53, 0x31]; // "FS1"
export const ROOT = 1; // inode 0 is never used, so 0 can mean "nothing here"

export const DIRECT = 4; // block numbers kept in the inode itself
export const MAX_FILE_BLOCKS = DIRECT + BLOCK_SIZE; // the rest are listed in one indirect block, one byte each

export type InodeType = 'free' | 'file' | 'directory';
const TYPES: InodeType[] = ['free', 'file', 'directory'];

export interface Inode {
  type: InodeType;
  links: number; // how many directory entries point to it
  size: number; // in bytes
  direct: number[];
  indirect: number; // 0 when not needed
}

export const emptyInode = (): Inode => ({ type: 'free', links: 0, size: 0, direct: Array(DIRECT).fill(0), indirect: 0 });

// Inode bytes: type, links, size (2 bytes), 4 direct blocks, indirect block, 7 spare.
export function decodeInode(bytes: Uint8Array): Inode {
  return {
    type: TYPES[bytes[0]] ?? 'free',
    links: bytes[1],
    size: bytes[2] | (bytes[3] << 8),
    direct: [...bytes.subarray(4, 4 + DIRECT)],
    indirect: bytes[4 + DIRECT],
  };
}

export function encodeInode(inode: Inode): Uint8Array {
  const bytes = new Uint8Array(INODE_SIZE);
  bytes.set([TYPES.indexOf(inode.type), inode.links, inode.size & 0xff, inode.size >> 8, ...inode.direct, inode.indirect]);
  return bytes;
}

// A directory is a list of 16-byte entries: the inode number, then the name padded with zeros.
export const ENTRY_SIZE = 16;
export const ENTRIES_PER_BLOCK = BLOCK_SIZE / ENTRY_SIZE;
export const MAX_NAME = ENTRY_SIZE - 1;

export interface Entry {
  inode: number; // 0 marks an empty slot
  name: string;
}

export function decodeEntry(bytes: Uint8Array): Entry {
  return { inode: bytes[0], name: String.fromCharCode(...bytes.subarray(1).filter((b) => b !== 0)) };
}

export function encodeEntry({ inode, name }: Entry): Uint8Array {
  const bytes = new Uint8Array(ENTRY_SIZE);
  bytes[0] = inode;
  for (let i = 0; i < name.length; i++) bytes[i + 1] = name.charCodeAt(i);
  return bytes;
}

export const getBit = (map: Uint8Array, i: number) => (map[i >> 3] & (1 << (i & 7))) !== 0;

export function setBit(map: Uint8Array, i: number, on: boolean) {
  if (on) map[i >> 3] |= 1 << (i & 7);
  else map[i >> 3] &= ~(1 << (i & 7));
}
