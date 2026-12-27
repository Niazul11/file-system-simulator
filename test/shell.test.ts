import { test } from 'node:test';
import assert from 'node:assert/strict';
import { check } from '../src/fs/check';
import { FileSystem } from '../src/fs/file-system';
import { newDisk } from '../src/seed';
import { quote } from '../src/shell/parse';
import { Shell } from '../src/shell/shell';

const start = () => new Shell(new FileSystem(newDisk()));
const plain = (text: string) => text.replace(/\x1b\[[\d;]*m/g, '');

// Runs the lines one after another and returns what the last one printed.
function run(shell: Shell, ...commands: string[]): string {
  let last = '';
  for (const line of commands) {
    const { output, errors } = shell.run(line);
    last = plain(output + errors);
  }
  assert.deepEqual(check(shell.fs), []);
  return last;
}

test('starts in the home folder with the usual folders', () => {
  const shell = start();
  assert.equal(run(shell, 'pwd'), '/home/user\n');
  assert.equal(shell.place, '~');
  assert.equal(run(shell, 'ls'), 'Desktop  Documents  Downloads  Pictures  Welcome.txt\n');
  assert.equal(run(shell, 'ls /'), 'etc  home  root  tmp  usr  var\n');
});

test('folders and files are made, moved, copied and removed', () => {
  const shell = start();
  run(shell, 'mkdir -p work/2026/reports', 'cd work/2026', 'echo "first line" > a.txt', 'echo second >> a.txt');
  assert.equal(shell.place, '~/work/2026');
  assert.equal(run(shell, 'cat a.txt'), 'first line\nsecond\n');
  run(shell, 'cp a.txt reports', 'mv a.txt "my notes.txt"', 'cp -r reports copy');
  assert.equal(run(shell, 'find . -type f | sort'), './copy/a.txt\n./my notes.txt\n./reports/a.txt\n');
  assert.equal(run(shell, 'rm reports'), "rm: cannot remove 'reports': Is a directory\n");
  run(shell, 'rm -r reports copy "my notes.txt"', 'cd ../..', 'rmdir work/2026');
  assert.equal(run(shell, 'ls work'), '');
});

test('mistakes are reported the way Linux does it', () => {
  const shell = start();
  assert.equal(run(shell, 'cat nothing'), 'cat: nothing: No such file or directory\n');
  assert.equal(shell.code, 1);
  assert.equal(run(shell, 'mkdir Documents'), "mkdir: cannot create directory 'Documents': File exists\n");
  assert.equal(run(shell, 'cat ../user/none/x'), 'cat: ../user/none/x: No such file or directory\n');
  assert.match(run(shell, 'cd Welcome.txt'), /Not a directory/);
  assert.match(run(shell, 'rmdir Documents'), /Directory not empty/);
  assert.match(run(shell, 'nonsense'), /command not found/);
  assert.equal(shell.code, 127);
  assert.match(run(shell, 'ls -Z'), /invalid option -- 'Z'/);
  assert.match(run(shell, 'echo "open'), /unexpected end of line/);
  assert.match(run(shell, 'ls |'), /unexpected end of line/);
  assert.match(run(shell, 'mv Documents Documents/inside'), /into itself/);
  assert.match(run(shell, 'cp -r Documents Documents/inside'), /into itself/);
  assert.match(run(shell, 'rm -r /home/user'), /you are inside it/);
});

test('a missing file does not stop the others', () => {
  const shell = start();
  run(shell, 'echo one > a', 'echo two > b');
  const { output, errors, code } = shell.run('cat a missing b');
  assert.equal(output, 'one\ntwo\n');
  assert.match(errors, /missing/);
  assert.equal(code, 1);
});

test('pipes, ; && and || work as in bash', () => {
  const shell = start();
  assert.equal(run(shell, 'sort Documents/shopping.txt | uniq -c | sort -rn | head -1'), '      2 eggs\n');
  assert.equal(run(shell, 'cat Documents/shopping.txt | grep -n egg'), '2:eggs\n5:eggs\n');
  assert.equal(run(shell, 'grep -ri LINUX Documents | wc -l'), '1\n');
  assert.equal(run(shell, 'false && echo no; true && echo yes; false || echo rescued'), 'yes\nrescued\n');
  assert.equal(run(shell, 'cat missing 2>/dev/null || echo "status $?"'), 'status 1\n');
  assert.equal(run(shell, 'wc -l < Documents/shopping.txt'), '6\n');
});

test('quotes, variables and patterns', () => {
  const shell = start();
  run(shell, 'mkdir p', 'cd p', 'touch a.txt b.txt c.md .hidden "with space.txt" "star*.txt"');
  assert.equal(run(shell, 'echo *.txt'), 'a.txt b.txt star*.txt with space.txt\n');
  assert.equal(run(shell, "echo '*.txt' \"*.md\" \\*.md"), '*.txt *.md *.md\n');
  assert.equal(run(shell, 'echo [ab].txt ?.md *.none'), 'a.txt b.txt c.md *.none\n');
  run(shell, 'rm "star*.txt"');
  assert.equal(run(shell, 'ls -1'), "a.txt\nb.txt\nc.md\n'with space.txt'\n");
  assert.equal(run(shell, 'NAME=Naim; echo "Hi $NAME" \'$NAME\' ${NAME}!'), 'Hi Naim $NAME Naim!\n');
  assert.equal(run(shell, 'echo ~ ~/p "~"'), '/home/user /home/user/p ~\n');
  assert.equal(run(shell, 'ls ../*/a.txt'), '../p/a.txt\n');
  assert.equal(run(shell, 'echo done # not this'), 'done\n');
});

test('only sudo may change the system', () => {
  const shell = start();
  assert.match(run(shell, 'touch /etc/new'), /Permission denied/);
  assert.match(run(shell, 'ls /root'), /Permission denied/);
  assert.match(run(shell, 'cd /root'), /Permission denied/);
  assert.match(run(shell, 'sudo echo x > /etc/new'), /Permission denied/); // the user opens the file, not sudo
  assert.equal(run(shell, 'sudo touch /etc/new'), '');
  assert.match(run(shell, 'ls -l /etc/new'), /^-rw-r--r-- 1 root root 0 /);
  run(shell, 'sudo chown user /etc/new', 'echo mine > /etc/new');
  assert.equal(run(shell, 'cat /etc/new'), 'mine\n');
  assert.equal(run(shell, 'whoami; sudo whoami; whoami'), 'user\nroot\nuser\n');
});

test('permissions can be changed with numbers and letters', () => {
  const shell = start();
  run(shell, 'echo x > f');
  for (const [mode, shown] of [['600', '-rw-------'], ['u+x', '-rwx------'], ['go=r', '-rwxr--r--'], ['a-r', '--wx------'], ['755', '-rwxr-xr-x']]) {
    run(shell, `chmod ${mode} f`);
    assert.equal(run(shell, 'ls -l f').slice(0, 10), shown, mode);
  }
  assert.match(run(shell, 'chmod 000 f; cat f'), /Permission denied/);
  assert.match(run(shell, 'chmod rubbish f'), /invalid mode/);
});

test('the trash keeps files until it is emptied', () => {
  const shell = start();
  run(shell, 'cd Documents', 'mkdir sub', 'echo 1 > sub/a', 'gio trash sub ideas.md', 'echo new > ideas.md', 'gio trash ideas.md');
  assert.equal(shell.fs.exists('/home/user/Documents/sub'), false);
  assert.equal(run(shell, 'gio trash --list | wc -l'), '3\n');
  run(shell, 'gio trash --restore trash:///sub', 'gio trash --restore "trash:///ideas (2).md"');
  assert.equal(run(shell, 'cat sub/a ideas.md'), '1\nnew\n');
  assert.match(run(shell, 'gio trash --restore trash:///ideas.md'), /File exists/);
  run(shell, 'gio trash --empty');
  assert.equal(run(shell, 'gio trash --list'), '');
  assert.match(run(shell, 'gio trash /home/user'), /holds the trash/);
});

test('the page can put any file name into a command', () => {
  const shell = start();
  run(shell, 'mkdir q', 'cd q');
  const names = ['simple.txt', 'two words', "it's", '-rf', '$HOME', 'a"b', '*', 'a;b', 'ছবি.txt', 'back\\slash', '~', '#tag', '(1)', 'a=b'];
  for (const name of names) run(shell, `touch ${quote(name)}`);
  assert.deepEqual(shell.fs.list('/home/user/q').map((e) => e.name).sort(), [...names].sort());
  for (const name of names) run(shell, `mv ${quote(name)} ${quote(`${name}2`)}`, `rm ${quote(`${name}2`)}`);
  assert.equal(run(shell, 'ls -A'), '');
});

test('Tab completes commands and names', () => {
  const shell = start();
  const complete = (line: string) => shell.complete(line);
  assert.equal(complete('whoa').line, 'whoami ');
  assert.equal(complete('cat We').line, 'cat Welcome.txt ');
  assert.equal(complete('cd Pic').line, 'cd Pictures/');
  assert.equal(complete('cat Documents/sh').line, 'cat Documents/shopping.txt ');
  assert.equal(complete('cat ~/Doc').line, 'cat ~/Documents/');
  assert.equal(complete('ls | gre').line, 'ls | grep ');
  assert.deepEqual(complete('cd D'), { line: 'cd D', choices: ['Desktop/', 'Documents/', 'Downloads/'] });
  run(shell, 'touch "two words.txt"');
  assert.equal(complete('cat two').line, 'cat two\\ words.txt ');
  assert.equal(run(shell, 'ls two\\ words.txt'), "'two words.txt'\n");
});

test('the terminal and the page stay in the same folder when it is renamed', () => {
  const shell = start();
  run(shell, 'mkdir -p a/b', 'cd a/b', 'mv ~/a ~/c');
  assert.equal(shell.cwd, '/home/user/c/b');
});

test('nano and xdg-open ask the page to open a file', () => {
  const shell = start();
  const opened: string[] = [];
  shell.onOpen = (path) => opened.push(path);
  run(shell, 'nano new.txt', 'xdg-open Pictures/boat.svg', 'xdg-open Documents');
  assert.deepEqual(opened, ['/home/user/new.txt', '/home/user/Pictures/boat.svg']);
  assert.equal(shell.place, '~/Documents');
  assert.match(run(shell, 'nano missing/new.txt'), /No such file/);
});
