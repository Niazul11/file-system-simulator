import assert from 'node:assert/strict';
import test from 'node:test';
import { check } from '../src/fs/check';
import { FileSystem } from '../src/fs/file-system';
import { History } from '../src/fs/history';
import { newDisk } from '../src/seed';
import { Shell } from '../src/shell/shell';

const start = () => {
  const disk = newDisk();
  disk.log = [];
  const shell = new Shell(new FileSystem(disk));
  const history = new History(disk);
  const run = (line: string) => {
    assert.equal(shell.run(line).errors, '');
    history.add(line);
    disk.log = [];
  };
  return { disk, shell, history, run };
};

test('undo brings the disk back step by step, byte for byte', () => {
  const { disk, history, run } = start();
  const lines = [
    'mkdir Photos', 'cp Welcome.txt Photos', 'mv Documents/ideas.md Photos', 'echo hello > note.txt', 'echo again >> note.txt',
    'rm -rf Photos', 'gio trash Welcome.txt', 'gio trash --empty', 'chmod 600 note.txt', 'sudo touch /etc/new',
  ];
  const before = lines.map((line) => {
    const bytes = disk.bytes.slice();
    run(line);
    return bytes;
  });
  for (const line of [...lines].reverse()) {
    assert.equal(history.next, line);
    assert.equal(history.undo(), line);
    assert.ok(Buffer.from(disk.bytes).equals(Buffer.from(before.pop()!)), `the disk before "${line}"`);
    assert.deepEqual(check(new FileSystem(disk)), []);
  }
  assert.equal(history.undo(), undefined);
});

test('looking around is not a step', () => {
  const { history, run } = start();
  run('ls -la');
  run('cat Welcome.txt');
  assert.equal(history.next, undefined);
});

test('a change after an undo is undone correctly', () => {
  const { shell, history, run } = start();
  run('mkdir a');
  history.undo();
  run('mkdir b');
  run('touch b/c');
  history.undo();
  history.undo();
  assert.equal(shell.run('ls').output, start().shell.run('ls').output);
});
