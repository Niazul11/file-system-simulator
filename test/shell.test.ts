import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Disk } from '../src/fs/disk';
import { FileSystem } from '../src/fs/file-system';
import { Shell } from '../src/shell';

function start() {
  const disk = new Disk();
  FileSystem.format(disk);
  const shell = new Shell(disk);
  // Runs a command and returns what it printed.
  return (command: string) => shell.run(command).slice(1).map((line) => line.text).join('\n');
}

test('files and directories work from the terminal', () => {
  const run = start();
  run('mkdir docs');
  run('cd docs');
  assert.equal(run('pwd'), '/docs');
  run('echo "hello  world" > a.txt');
  run('echo again>>a.txt');
  assert.equal(run('cat a.txt'), 'hello  world\nagain\n');
  run('cp a.txt ..');
  run('mv a.txt b.txt');
  assert.equal(run('ls'), 'b.txt');
  assert.equal(run('ls /'), 'a.txt  docs/');
  assert.match(run('rmdir /docs'), /inside this directory/);
  assert.match(run('cat a.txt'), /not found/);
  assert.match(run('rm'), /name is missing/);
  assert.match(run('dance'), /unknown command/);
});

test('tree, find, rm -r and Tab work on nested directories', () => {
  const disk = new Disk();
  FileSystem.format(disk);
  const shell = new Shell(disk);
  const run = (command: string) => shell.run(command).slice(1).map((line) => line.text).join('\n');
  for (const command of ['mkdir docs', 'mkdir docs/old', 'touch docs/old/Note.txt', 'touch docs/notes', 'touch a']) run(command);
  assert.equal(run('tree'), '/\n  a\n  docs/\n    notes\n    old/\n      Note.txt');
  assert.equal(run('find note'), '/docs/notes\n/docs/old/Note.txt');
  assert.match(run('find zzz'), /Nothing below/);

  assert.equal(shell.complete('tr'), 'tree ');
  assert.equal(shell.complete('cat d'), 'cat docs/');
  assert.equal(shell.complete('cat docs/n'), 'cat docs/notes ');
  assert.equal(shell.complete('echo hi >docs/o'), 'echo hi >docs/old/');
  assert.equal(shell.complete('cat nothing'), 'cat nothing');

  run('cd docs/old');
  assert.match(run('rm -r /docs'), /inside this directory/);
  run('cd /');
  run('rm -r docs');
  assert.equal(run('ls'), 'a');
  assert.equal(run('fsck'), 'The disk is consistent.');
});

test('a power cut turns the computer off until reboot, and the journal saves the file', () => {
  const run = start();
  run('echo safe > a.txt');
  run('crash 6');
  assert.match(run('echo changed > a.txt'), /Power cut after 6 writes/);
  assert.match(run('ls'), /computer is off/);
  assert.match(run('reboot'), /Started/);
  assert.match(run('cat a.txt'), /^(safe|changed)\n$/);
  assert.equal(run('fsck'), 'The disk is consistent.');
});

test('without the journal the same power cut leaves problems that fsck finds and repairs', () => {
  const run = start();
  run('echo safe > a.txt');
  run('journal off');
  run('crash 2');
  run('rm a.txt');
  run('reboot');
  assert.match(run('fsck'), /problems? found/);
  assert.match(run('fsck -y'), /repaired/);
  assert.equal(run('fsck'), 'The disk is consistent.');
});
