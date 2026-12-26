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
