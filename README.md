# File System Simulator

[![CI](https://github.com/Niazul11/file-system-simulator/actions/workflows/ci.yml/badge.svg)](https://github.com/Niazul11/file-system-simulator/actions/workflows/ci.yml)

**A Unix-style file system on a simulated 8 KB disk, with inodes, a journal and crash recovery**

**[Open the live demo](https://niazul11.github.io/file-system-simulator/)**

Create files in a browser terminal, see every block they use, and cut the power in the middle of a write to see what a journal is for. The file system is written from scratch in TypeScript. All of its state is stored as bytes on the simulated disk, and only whole blocks can be read or written.

![The terminal on the left and the map of the disk on the right, after a power cut without the journal](docs/preview.png)

## Try it

| Type this | What it shows |
|---|---|
| `fill photo.jpg 900`, then `stat photo.jpg` | A file with more than four blocks needs an indirect block |
| `ln a.txt b.txt`, then `ls -l` | Two names for one inode |
| `crash 6`, then `echo new > a.txt`, then `reboot` | The journal finishes or discards the interrupted change |
| `journal off`, `crash 2`, `rm a.txt`, `reboot`, `fsck` | The damage that the same power cut does without a journal |

`help` lists all commands, including `tree`, `find` and `rm -r`. Tab completes names. The buttons above the terminal run three of these examples.

## Layout of the disk

The disk has 128 blocks of 64 bytes.

| Blocks | Content |
|---|---|
| 0 | Superblock |
| 1 and 2 | Block bitmap and inode bitmap |
| 3 to 10 | Inode table: 32 inodes of 16 bytes |
| 11 to 26 | Journal |
| 27 to 127 | File content, directories and indirect blocks |

An inode holds the type, the number of names, the size, four direct block numbers and one indirect block number. A directory is a list of names with their inode numbers.

## How a change survives a power cut

Creating one file changes the bitmaps, the inode table and a directory. If the power goes out between two of those writes, they no longer agree. The simulator uses the same idea as ext4 in its default mode:

1. File content is written to blocks that are still free.
2. The changed bitmaps, inodes and directories are copied to the journal.
3. A commit block with a checksum is written. From this moment the change counts.
4. The copies are written to their real places, and the journal is cleared.

When the computer starts again, a journal with a valid commit block is finished, and any other journal is thrown away. The code is in [`src/fs/journal.ts`](src/fs/journal.ts).

## Tests

```bash
npm test
```

- **Every possible power cut:** eight operations are interrupted after each single block write. After the restart the operation must be complete or must not have happened, and the check must find no problem.
- **A second power cut during recovery** must also do no harm.
- **5,000 random commands** with hundreds of power cuts in between must always match a simple in-memory model.
- **`rm -r` on a whole tree** is one change, so it is never half done.
- **Without the journal** the same cuts must damage the disk, and `fsck -y` must make it consistent again.

## Limits

One user and one process at a time, no permissions, no symbolic links, and at most 31 files and directories. A block is assumed to be written completely or not at all.

## Project structure

```text
src/
├── fs/
│   ├── disk.ts          # reads and writes blocks, and cuts the power
│   ├── layout.ts        # where everything is stored, and its byte format
│   ├── journal.ts       # write-ahead journal and recovery
│   ├── file-system.ts   # files, directories, links and free space
│   ├── check.ts         # fsck: finds and repairs damage
│   └── block-map.ts     # what each block is used for
├── shell.ts             # terminal commands
├── App.tsx
└── ui/                  # terminal, disk map and block details
test/                    # file system and shell tests
```

## Run locally

```bash
git clone https://github.com/Niazul11/file-system-simulator.git
cd file-system-simulator
npm install
npm run dev
```

## Author

**Md. Niazul Islam Naim** · [Portfolio](https://niazulnaimportfolio.vercel.app) · [GitHub](https://github.com/Niazul11)

## License

[MIT](LICENSE)
