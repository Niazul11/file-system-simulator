// Where everything lives on the disk, and how each structure is stored as bytes.
//
//   0         superblock      a magic number that says "this disk is formatted"
//   1         block bitmap    one bit per block: used or free
//   2         inode bitmap    one bit per inode: used or free
//   3 - 34    inode table     512 inodes of 64 bytes
//   35 - 98   journal         see journal.ts
//   99 - 2047 data            file contents, directories and indirect blocks
import { BLOCK_COUNT, BLOCK_SIZE } from './disk';

export const SUPERBLOCK = 0;
export const BLOCK_BITMAP = 1;
export const INODE_BITMAP = 2;
export const INODE_TABLE = 3;
export const INODE_SIZE = 64;
export const INODE_COUNT = 512;
export const JOURNAL_START = INODE_TABLE + (INODE_COUNT * INODE_SIZE) / BLOCK_SIZE;
export const JOURNAL_BLOCKS = 64;
export const DATA_START = JOURNAL_START + JOURNAL_BLOCKS;
export const DATA_BLOCKS = BLOCK_COUNT - DATA_START;

export const MAGIC = [0x46, 0x53, 0x32]; // "FS2"
export const ROOT = 1; // inode 0 is never used, so 0 can mean "nothing here"

export const DIRECT = 12; // block numbers kept in the inode itself
export const PER_INDIRECT = BLOCK_SIZE / 2; // the rest are listed in one indirect block, two bytes each
export const MAX_FILE_BLOCKS = DIRECT + PER_INDIRECT;

export type InodeType = 'free' | 'file' | 'directory';
const TYPES: InodeType[] = ['free', 'file', 'directory'];

export interface Inode {
  type: InodeType;
  owner: number; // user number, 0 is root
  mode: number; // permission bits, for example 0o644
  links: number; // how many directory entries point to it
  size: number; // in bytes
  modified: number; // seconds since 1970
  direct: number[];
  indirect: number; // 0 when not needed
}

export const emptyInode = (): Inode => ({
  type: 'free', owner: 0, mode: 0, links: 0, size: 0, modified: 0, direct: Array(DIRECT).fill(0), indirect: 0,
});

const view = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

export function decodeInode(bytes: Uint8Array): Inode {
  const data = view(bytes);
  return {
    type: TYPES[bytes[0]] ?? 'free',
    owner: bytes[1],
    mode: data.getUint16(2, true),
    links: data.getUint16(4, true),
    size: data.getUint32(8, true),
    modified: data.getUint32(12, true),
    direct: Array.from({ length: DIRECT }, (_, i) => data.getUint16(16 + i * 2, true)),
    indirect: data.getUint16(16 + DIRECT * 2, true),
  };
}

export function encodeInode(inode: Inode): Uint8Array {
  const bytes = new Uint8Array(INODE_SIZE);
  const data = view(bytes);
  bytes[0] = TYPES.indexOf(inode.type);
  bytes[1] = inode.owner;
  data.setUint16(2, inode.mode, true);
  data.setUint16(4, inode.links, true);
  data.setUint32(8, inode.size, true);
  data.setUint32(12, inode.modified, true);
  inode.direct.forEach((block, i) => data.setUint16(16 + i * 2, block, true));
  data.setUint16(16 + DIRECT * 2, inode.indirect, true);
  return bytes;
}

// Lists of block numbers, two bytes each: used by indirect blocks and the journal header.
export function decodeNumbers(bytes: Uint8Array, count: number): number[] {
  const data = view(bytes);
  return Array.from({ length: count }, (_, i) => data.getUint16(i * 2, true));
}

export function encodeNumbers(numbers: number[]): Uint8Array {
  const bytes = new Uint8Array(BLOCK_SIZE);
  const data = view(bytes);
  numbers.forEach((number, i) => data.setUint16(i * 2, number, true));
  return bytes;
}

// A directory is a list of 64-byte entries: the inode number (2 bytes), then the name in UTF-8, padded with zeros.
export const ENTRY_SIZE = 64;
export const ENTRIES_PER_BLOCK = BLOCK_SIZE / ENTRY_SIZE;
export const MAX_NAME = ENTRY_SIZE - 2;

export interface Entry {
  inode: number; // 0 marks an empty slot
  name: string;
}

const decoder = new TextDecoder();
const encoder = new TextEncoder();

export function decodeEntry(bytes: Uint8Array): Entry {
  const end = bytes.indexOf(0, 2);
  return { inode: bytes[0] | (bytes[1] << 8), name: decoder.decode(bytes.subarray(2, end === -1 ? ENTRY_SIZE : end)) };
}

export function encodeEntry({ inode, name }: Entry): Uint8Array {
  const bytes = new Uint8Array(ENTRY_SIZE);
  bytes.set([inode & 0xff, inode >> 8]);
  bytes.set(encoder.encode(name), 2);
  return bytes;
}

export const getBit = (map: Uint8Array, i: number) => (map[i >> 3] & (1 << (i & 7))) !== 0;

export function setBit(map: Uint8Array, i: number, on: boolean) {
  if (on) map[i >> 3] |= 1 << (i & 7);
  else map[i >> 3] &= ~(1 << (i & 7));
}
