# Linux File Manager

[![CI](https://github.com/Niazul11/file-system-simulator/actions/workflows/ci.yml/badge.svg)](https://github.com/Niazul11/file-system-simulator/actions/workflows/ci.yml)

**A file manager with a Linux terminal, on a file system written from scratch**

**[Open the live demo](https://niazul11.github.io/file-system-simulator/)**

Folders and files at the top, a terminal at the bottom. Every click runs an ordinary Linux command, and the terminal shows which one: a new folder is `mkdir`, dragging a file is `mv`, the trash is `gio trash`. It works the other way round too, so what you type changes the folder above.

![The Documents folder, and below it the terminal with three commands](docs/preview.png)

## What you can do

- **With the mouse:** right-click menu, drag files into folders, select with a frame, Ctrl or Shift, rename in place, add files from your computer and download them again.
- **With the keyboard:** arrow keys, Enter, Backspace, F2, Delete, Ctrl+C, X, V and A. The help button lists all shortcuts.
- **With the terminal:** about 50 commands, with pipes, `>`, `>>`, `<`, `&&`, `||`, `*`, `?`, quotes, variables, history and Tab. For example: `sort shopping.txt | uniq -c | sort -rn`
- **Permissions:** `/etc` belongs to root. Changing it needs `sudo`, as on a real computer.
- **Undo:** Ctrl+Z takes back the last change, also one that was typed in the terminal.
- **Tabs and a side panel:** keep several folders open, and see a picture or the beginning of a text file without opening it.
- **Colours:** six sets, each in light and dark.
- **The terminal can be resized,** closed or opened over the whole page.

Files are stored in the browser and are still there after a reload. On a phone, tap to open and hold for the menu.

## How it works

The file manager does not have its own way to change files. It writes a command and gives it to the same shell that the terminal uses.

```text
mouse and keyboard ─┐
                    ├─> shell ─> file system ─> journal ─> disk (2 MB of bytes)
terminal ───────────┘
```

The disk is a list of 2,048 blocks of 1 KB, and only whole blocks can be read or written.

| Blocks | Content |
|---|---|
| 0 | Superblock |
| 1 and 2 | Block bitmap and inode bitmap |
| 3 to 34 | 512 inodes of 64 bytes: type, owner, permissions, size, time and block numbers |
| 35 to 98 | Journal |
| 99 to 2047 | File content, directories and indirect blocks |

### When the power goes out

Creating one file changes the bitmaps, the inode table and a directory. If the power goes out between two of those writes, they no longer agree. The journal prevents this, with the same idea as ext4 in its default mode:

1. File content is written to blocks that are still free.
2. The changed bitmaps, inodes and directories are copied to the journal.
3. A commit block with a checksum is written. From this moment the change counts.
4. The copies are written to their real places, and the journal is cleared.

When the disk is opened again, a journal with a valid commit block is finished, and any other journal is thrown away. The code is in [`src/fs/journal.ts`](src/fs/journal.ts).

### Undo

The disk already keeps a list of the blocks it has written. Before a changed block is forgotten, its old content is kept, so undo only has to put those blocks back. It works for every command without knowing what the command did. The last 50 changes can be taken back until the page is reloaded. The code is in [`src/fs/history.ts`](src/fs/history.ts).

## Tests

```bash
npm install
npm test
npm run dev
```

- **Every possible power cut:** each operation is interrupted after every single block write. Afterwards it must be complete or must not have happened, and the check must find no problem.
- **5,000 random commands** with power cuts in between must always match a simple in-memory model.
- **Undo** must bring the disk back byte for byte after each command.
- **The shell:** pipes, quotes, patterns, permissions, the trash, Tab, error messages, and file names such as `it's`, `-rf`, `$HOME` or `ছবি.txt`.

## Limits

This is a simulation in the browser. It does not run real Linux programs or touch the files of your computer. There are no symbolic links or background jobs, scripts cannot be run, a file can have at most 524 KB, and the disk holds 512 files and folders. With the page open in two tabs, the tab that saves last wins.

## Project structure

```text
src/
├── fs/              # disk, layout, journal, undo, files and folders, fsck
├── shell/           # reads the command line, runs the commands
├── ui/              # terminal, files, details, colours, menu and windows
├── App.tsx          # turns mouse and keyboard into commands
├── useComputer.ts   # starts the disk and the shell, saves the disk
└── seed.ts          # the first files
test/                # file system, undo and shell tests
```
