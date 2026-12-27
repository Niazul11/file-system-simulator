import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BLOCK_SIZE, Disk, PowerCut } from '../src/fs/disk';
import { FileSystem } from '../src/fs/file-system';
import { check, repair } from '../src/fs/check';
import { BLOCK_BITMAP, DATA_BLOCKS, DATA_START, DIRECT, ENTRIES_PER_BLOCK, INODE_BITMAP, INODE_COUNT, JOURNAL_START, MAX_FILE_BLOCKS, setBit } from '../src/fs/layout';

const bytes = (length: number, seed = 1) => Uint8Array.from({ length }, (_, i) => (i * 7 + seed * 31) % 251);
const text = (value: string) => new TextEncoder().encode(value);

function freshFs(useJournal = true) {
  const disk = new Disk();
  FileSystem.format(disk);
  disk.log = [];
  return new FileSystem(disk, useJournal);
}

// Everything a user can see: each path with its content.
function contents(fs: FileSystem, path = ''): Record<string, string> {
  return Object.assign({}, ...fs.list(path || '/').map((e) => {
    const child = `${path}/${e.name}`;
    return e.info.type === 'directory' ? { [child]: 'directory', ...contents(fs, child) } : { [child]: String(fs.readFile(child)) };
  }));
}

test('content is read back exactly, also around the edges of blocks and of the indirect block', () => {
  const edge = DIRECT * BLOCK_SIZE;
  for (const size of [0, 1, BLOCK_SIZE - 1, BLOCK_SIZE, BLOCK_SIZE + 1, edge, edge + 1, MAX_FILE_BLOCKS * BLOCK_SIZE]) {
    const fs = freshFs();
    fs.writeFile('/a', bytes(size));
    assert.deepEqual(fs.readFile('/a'), bytes(size), `${size} bytes`);
    assert.deepEqual(check(fs), []);
  }
});

test('removing everything gives back every block and inode', () => {
  const fs = freshFs();
  fs.makeDirectory('/docs');
  const before = fs.usage();
  for (let i = 0; i < 10; i++) fs.writeFile(`/docs/${i}`, bytes(4000, i));
  for (let i = 0; i < 10; i++) fs.removeFile(`/docs/${i}`);
  // The directory keeps its blocks for later names, as it does on ext4.
  assert.equal(fs.usage().usedInodes, before.usedInodes);
  fs.removeDirectory('/docs');
  assert.equal(fs.usage().usedBlocks, 1);
  assert.deepEqual(check(fs), []);
});

test('a hard link keeps the content until the last name is gone', () => {
  const fs = freshFs();
  fs.writeFile('/a', text('hello'));
  fs.link('/a', '/b');
  fs.removeFile('/a');
  assert.deepEqual(fs.readFile('/b'), text('hello'));
  assert.equal(fs.stat('/b').links, 1);
  assert.deepEqual(check(fs), []);
});

test('removing a full tree fits in one change and spares a file that has another name outside', () => {
  const fs = freshFs();
  fs.makeDirectory('/d');
  fs.makeDirectory('/d/e');
  fs.writeFile('/d/e/kept', text('hello'));
  fs.link('/d/e/kept', '/outside');
  for (let i = fs.usage().usedInodes; i < INODE_COUNT - 1; i++) fs.writeFile(`/d/${i % 2 ? 'e/' : ''}f${i}`, bytes(1500, i));
  fs.removeTree('/d');
  assert.deepEqual(contents(fs), { '/outside': String(text('hello')) });
  assert.equal(fs.stat('/outside').links, 1);
  assert.deepEqual(fs.usage(), { usedBlocks: 2, totalBlocks: DATA_BLOCKS, usedInodes: 2, totalInodes: INODE_COUNT - 1 });
  assert.deepEqual(check(fs), []);
});

test('rename moves, replaces an old file, and refuses to put a directory into itself', () => {
  const fs = freshFs();
  fs.makeDirectory('/d');
  fs.writeFile('/a', text('new'));
  fs.writeFile('/d/b', text('old'));
  fs.rename('/a', '/d/b');
  assert.deepEqual(contents(fs), { '/d': 'directory', '/d/b': String(text('new')) });
  assert.throws(() => fs.rename('/d', '/d/e'), /into itself/);
  fs.makeDirectory('/dd');
  fs.rename('/d', '/dd/d'); // "/dd" only starts with the same letters
  assert.deepEqual(fs.readFile('/dd/d/b'), text('new'));
  assert.deepEqual(check(fs), []);
});

test('names can be in any language', () => {
  const fs = freshFs();
  fs.makeDirectory('/ছবি');
  fs.writeFile('/ছবি/my notes.txt', text('hi'));
  assert.deepEqual(contents(fs), { '/ছবি': 'directory', '/ছবি/my notes.txt': String(text('hi')) });
});

test('a normal user can only do what the permissions allow', () => {
  const fs = freshFs();
  fs.makeDirectory('/etc');
  fs.writeFile('/etc/hosts', text('localhost'));
  fs.writeFile('/etc/shadow', text('secret'));
  fs.setMode('/etc/shadow', 0o600);
  fs.makeDirectory('/home');
  fs.setOwner('/home', 1);

  fs.user = 1;
  assert.deepEqual(fs.readFile('/etc/hosts'), text('localhost'));
  for (const wrong of [
    () => fs.readFile('/etc/shadow'), () => fs.writeFile('/etc/hosts', text('x')), () => fs.writeFile('/etc/new', text('x')),
    () => fs.removeFile('/etc/hosts'), () => fs.removeTree('/etc'), () => fs.rename('/etc/hosts', '/home/hosts'), () => fs.makeDirectory('/x'),
  ]) assert.throws(wrong, /Permission denied/);
  assert.throws(() => fs.setMode('/etc/hosts', 0o777), /not permitted/);
  assert.throws(() => fs.setOwner('/home', 0), /not permitted/);

  fs.writeFile('/home/a', text('mine'));
  assert.deepEqual([fs.stat('/home/a').owner, fs.stat('/home/a').mode], [1, 0o644]);
  fs.setMode('/home/a', 0o400);
  assert.throws(() => fs.writeFile('/home/a', text('x')), /Permission denied/);
  fs.setMode('/home', 0o600); // without x nobody may go inside
  assert.throws(() => fs.readFile('/home/a'), /Permission denied/);
});

test('wrong commands are refused and write nothing', () => {
  const fs = freshFs();
  fs.makeDirectory('/d');
  fs.writeFile('/d/a', text('x'));
  const writes = fs.disk.log.length;
  for (const wrong of [
    () => fs.readFile('/none'), () => fs.makeDirectory('/d'), () => fs.makeDirectory('/none/x'), () => fs.removeFile('/d'),
    () => fs.removeDirectory('/d'), () => fs.removeDirectory('/d/a'), () => fs.writeFile('/d', text('x')), () => fs.writeFile('/d/a/b', text('x')),
    () => fs.link('/d', '/e'), () => fs.writeFile(`/${'long'.repeat(16)}`, text('x')), () => fs.writeFile('/a\nb', text('x')), () => fs.writeFile('/', text('x')),
  ]) assert.throws(wrong);
  assert.equal(fs.disk.log.length, writes);
});

test('when the disk or the inode table is full the failed command changes nothing', () => {
  const fs = freshFs();
  for (const name of ['/one', '/two', '/three']) fs.writeFile(name, bytes(500 * BLOCK_SIZE));
  const before = contents(fs);
  assert.throws(() => fs.writeFile('/more', bytes(500 * BLOCK_SIZE)), /No space left/);
  assert.deepEqual(contents(fs), before);

  for (let i = fs.usage().usedInodes; i < INODE_COUNT - 1; i++) fs.writeFile(`/f${i}`, text(''));
  assert.throws(() => fs.writeFile('/last', text('')), /no free inode/);
  assert.deepEqual(check(fs), []);
});

test('the check names each kind of damage, and repair keeps the healthy files', () => {
  const flip = (fs: FileSystem, bitmap: number, bit: number, on: boolean) => {
    const map = fs.disk.read(bitmap);
    setBit(map, bit, on);
    fs.disk.write(bitmap, map, 'damage');
  };
  const cases: [RegExp, (fs: FileSystem) => void][] = [
    [/Block 1500 is marked used but no file has it/, (fs) => flip(fs, BLOCK_BITMAP, 1500, true)],
    [/Block \d+ is in use but marked free/, (fs) => flip(fs, BLOCK_BITMAP, fs.stat('/a').blocks[0], false)],
    [/Inode 20 is marked used but nothing uses it/, (fs) => flip(fs, INODE_BITMAP, 20, true)],
    [/Inode \d+ is in use but marked free/, (fs) => flip(fs, INODE_BITMAP, fs.stat('/a').number, false)],
    [/says it has 5 names, but there are 1/, (fs) => fs.change(() => fs.saveInode(fs.stat('/a').number, { ...fs.inode(fs.stat('/a').number), links: 5 }))],
    [/\/ghost is a name without a file/, (fs) => fs.change(() => fs.writeEntry({ block: DATA_START, offset: 192 }, { inode: 25, name: 'ghost' }))],
    [/holds a file that has no name/, (fs) => fs.change(() => fs.saveInode(20, { ...fs.inode(fs.stat('/a').number), size: 0 }))],
  ];
  for (const [message, damage] of cases) {
    const fs = freshFs();
    fs.writeFile('/a', bytes(3000));
    const before = contents(fs);
    damage(fs);
    assert.match(check(fs).join('\n'), message);
    repair(fs);
    assert.deepEqual(check(fs), []);
    assert.deepEqual(contents(fs), before);
  }
});

// ---------- power cuts

const scenarios: Record<string, (fs: FileSystem) => void> = {
  'create a file': (fs) => fs.writeFile('/new', bytes(14_000)),
  'replace a file': (fs) => fs.writeFile('/docs/a', bytes(5000, 5)),
  'make a directory': (fs) => fs.makeDirectory('/docs/inner'),
  'remove a file': (fs) => fs.removeFile('/docs/a'),
  'remove a directory': (fs) => fs.removeDirectory('/empty'),
  'remove a directory with everything in it': (fs) => fs.removeTree('/docs'),
  'change the permissions': (fs) => fs.setMode('/docs/a', 0o600),
  'add a hard link': (fs) => fs.link('/docs/a', '/again'),
  'move over another file': (fs) => fs.rename('/docs/a', '/b'),
};

function prepared(useJournal: boolean) {
  const fs = freshFs(useJournal);
  fs.makeDirectory('/docs');
  fs.makeDirectory('/empty');
  fs.writeFile('/docs/a', bytes(3000));
  fs.makeDirectory('/docs/sub');
  fs.writeFile('/docs/sub/x', bytes(1100, 6));
  fs.writeFile('/b', bytes(1500, 3));
  for (let i = fs.list('/').length; i < ENTRIES_PER_BLOCK; i++) fs.writeFile(`/c${i}`, bytes(10, i)); // the first block of / is full
  return fs;
}

// The content together with the permissions.
const visible = (fs: FileSystem) => ({ ...contents(fs), mode: fs.exists('/docs/a') ? fs.stat('/docs/a').mode : 0 });

// Runs the scenario once for every possible moment of the power cut and hands over the disk after each crash.
function forEveryCrash(run: (fs: FileSystem) => void, useJournal: boolean, inspect: (disk: Disk, at: number, total: number) => void) {
  const start = prepared(useJournal).disk;
  const whole = start.copy();
  run(new FileSystem(whole, useJournal));
  const total = whole.log.length;
  assert.ok(total >= 1);
  for (let at = 0; at < total; at++) {
    const disk = start.copy();
    disk.cutPowerAfter(at);
    assert.throws(() => run(new FileSystem(disk, useJournal)), PowerCut);
    disk.powerOn();
    inspect(disk, at, total);
  }
}

for (const [name, run] of Object.entries(scenarios)) {
  test(`with the journal, "${name}" is complete or did not happen, wherever the power goes out`, () => {
    const before = visible(prepared(true));
    const done = prepared(true);
    run(done);
    const after = visible(done);
    let finished = 0;

    forEveryCrash(run, true, (disk, at) => {
      const fs = new FileSystem(disk);
      if (fs.mount() === 'finished') finished++;
      assert.deepEqual(check(fs), [], `cut after write ${at}`);
      const now = visible(fs);
      const committed = JSON.stringify(now) === JSON.stringify(after);
      if (!committed) assert.deepEqual(now, before, `cut after write ${at}`);
    });
    assert.ok(finished > 0); // some of the cuts came after the commit, so recovery had real work to do
  });
}

test('a second power cut during the recovery does no harm', () => {
  const run = scenarios['move over another file'];
  const done = prepared(true);
  run(done);
  forEveryCrash(run, true, (crashed) => {
    const once = crashed.copy();
    new FileSystem(once).mount();
    const expected = contents(new FileSystem(once));
    for (let cut = 0; cut < once.log.length; cut++) {
      const disk = crashed.copy();
      disk.cutPowerAfter(cut);
      assert.throws(() => new FileSystem(disk).mount(), PowerCut);
      disk.powerOn();
      const fs = new FileSystem(disk);
      fs.mount();
      assert.deepEqual(contents(fs), expected);
      assert.deepEqual(check(fs), []);
    }
  });
});

test('a damaged journal is thrown away instead of being copied over good blocks', () => {
  const before = contents(prepared(true));
  const run = scenarios['create a file'];
  const whole = prepared(true);
  whole.disk.log = [];
  run(whole);
  const upToCommit = whole.disk.log.findIndex((w) => w.what === 'journal commit') + 1;

  const { disk } = prepared(true);
  disk.cutPowerAfter(upToCommit);
  assert.throws(() => run(new FileSystem(disk)), PowerCut);
  disk.powerOn();
  const damaged = disk.read(JOURNAL_START + 1);
  damaged[5] ^= 0xff;
  disk.write(JOURNAL_START + 1, damaged, 'damage');

  const fs = new FileSystem(disk);
  assert.equal(fs.mount(), 'discarded');
  assert.deepEqual(contents(fs), before);
});

test('without the journal some power cuts break the disk, and repair makes it consistent again', () => {
  let broken = 0;
  for (const run of Object.values(scenarios)) {
    forEveryCrash(run, false, (disk, at) => {
      const fs = new FileSystem(disk, false);
      fs.mount();
      if (check(fs).length > 0) broken++;
      repair(fs);
      assert.deepEqual(check(fs), [], `cut after write ${at}`);
      contents(fs); // everything that is still there can be read
    });
  }
  assert.ok(broken > 5, `only ${broken} cuts broke the disk`);
});

test('5,000 random commands with power cuts in between behave like a simple in-memory model', () => {
  let state = 42;
  const random = (n: number) => {
    state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;
    return (state >> 8) % n;
  };
  let fs = freshFs();
  let model: Record<string, string> = {};
  let cuts = 0;
  const names = ['/a', '/b', '/c', '/d', '/e', '/f'];
  for (let step = 0; step < 5000; step++) {
    const [one, two] = [names[random(6)], names[random(6)]];
    const next = { ...model };
    const content = bytes(random(9000), step);
    const action = random(4);
    if (random(5) === 0) fs.disk.cutPowerAfter(random(20));
    try {
      if (action <= 1) {
        next[one] = String(content);
        fs.writeFile(one, content);
      } else if (action === 2 && model[one] !== undefined) {
        delete next[one];
        fs.removeFile(one);
      } else if (action === 3 && model[one] !== undefined && one !== two) {
        next[two] = model[one];
        delete next[one];
        fs.rename(one, two);
      }
      model = next;
    } catch (error) {
      assert.ok(error instanceof PowerCut, String(error));
      cuts++;
      fs.disk.powerOn();
      fs = new FileSystem(fs.disk);
      // The interrupted command counts only if it had reached the commit.
      if (fs.mount() === 'finished' || JSON.stringify(contents(fs)) === sorted(next)) model = next;
      assert.equal(JSON.stringify(contents(fs)), sorted(model), `step ${step}`);
      assert.deepEqual(check(fs), [], `step ${step}`);
    }
    fs.disk.powerOn(); // forget a planned cut that did not happen
  }
  assert.ok(cuts > 300, `only ${cuts} cuts`);
  assert.equal(JSON.stringify(contents(fs)), sorted(model));
  assert.deepEqual(check(fs), []);
});

const sorted = (model: Record<string, string>) => JSON.stringify(Object.fromEntries(Object.entries(model).sort(([a], [b]) => (a < b ? -1 : 1))));
