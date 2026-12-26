import { useRef, useState } from 'react';
import { Disk, Write } from './fs/disk';
import { FileSystem } from './fs/file-system';
import { mapBlocks } from './fs/block-map';
import { DATA_START } from './fs/layout';
import { Line, Shell } from './shell';
import Terminal from './ui/Terminal';
import DiskMap from './ui/DiskMap';
import BlockDetails from './ui/BlockDetails';

const DEMOS = [
  {
    name: 'Power cut with the journal',
    commands: ['echo "first version" > note.txt', 'crash 6', 'echo "second version" > note.txt', 'reboot', 'cat note.txt', 'fsck'],
  },
  {
    name: 'Power cut without it',
    commands: ['echo "first version" > note.txt', 'journal off', 'crash 2', 'rm note.txt', 'reboot', 'ls', 'fsck'],
  },
  { name: 'A file that needs an indirect block', commands: ['mkdir photos', 'fill photos/trip.jpg 900', 'stat photos/trip.jpg'] },
];

const WELCOME: Line = { text: 'A new 8 KB disk is ready. Type help to see the commands.', kind: 'note' };

function newShell() {
  const disk = new Disk();
  FileSystem.format(disk);
  return new Shell(disk);
}

interface Change {
  command: string;
  writes: Write[];
  id: number;
}

export default function App() {
  // The shell and its disk change in place. Every command also changes "lines", which draws the page again.
  const [shell, setShell] = useState(newShell);
  const [lines, setLines] = useState<Line[]>([WELCOME]);
  const [change, setChange] = useState<Change | null>(null);
  const [selected, setSelected] = useState(DATA_START);
  const changes = useRef(0);

  function run(commands: string[], on: Shell, before: Line[]) {
    let next = before;
    for (const command of commands) {
      if (command.trim() === 'clear') {
        next = [];
        continue;
      }
      next = [...next, ...on.run(command)];
      // Keep showing the last change while commands that only read are typed.
      const writes = on.fs.disk.log;
      if (writes.length > 0) setChange({ command, writes, id: ++changes.current });
    }
    setLines(next);
  }

  function startAgain(commands: string[] = []) {
    const fresh = newShell();
    setShell(fresh);
    setChange(null);
    setSelected(DATA_START);
    run(commands, fresh, [WELCOME]);
  }

  const { fs } = shell;
  const blocks = mapBlocks(fs);
  const usage = fs.usage();
  const planned = fs.disk.powerCutPlanned;

  return (
    <div className="page">
      <header>
        <div>
          <h1>File System Simulator</h1>
          <p>Create files in the terminal, watch every block they use, and cut the power to see what the journal is for.</p>
        </div>
        <a href="https://github.com/Niazul11/file-system-simulator">Code on GitHub</a>
      </header>

      <main>
        <section className="left" aria-label="Terminal">
          <div className="demos">
            {DEMOS.map((demo) => (
              <button key={demo.name} onClick={() => startAgain(demo.commands)}>
                {demo.name}
              </button>
            ))}
            <button className="quiet" onClick={() => startAgain()}>
              New disk
            </button>
          </div>
          <Terminal lines={lines} cwd={shell.cwd} onRun={(command) => run([command], shell, lines)} complete={(input) => shell.complete(input)} />

          <section>
            <h2>Writes of the last change</h2>
            {change ? (
              <>
                <p className="command-name">{change.command}</p>
                <ol className="writes">
                  {change.writes.map((write, i) => (
                    <li key={i}>
                      <button onClick={() => setSelected(write.block)}>
                        <span>{write.what}</span> <span>block {write.block}</span>
                      </button>
                    </li>
                  ))}
                </ol>
              </>
            ) : (
              <p>Nothing has been written yet. Try: echo hello &gt; a.txt</p>
            )}
          </section>
        </section>

        <section className="right" aria-label="Disk">
          <dl className="status">
            <div>
              <dt>Power</dt>
              <dd className={fs.disk.isOff ? 'bad' : ''}>{fs.disk.isOff ? 'Off' : planned === null ? 'On' : `Cut after ${planned} writes`}</dd>
            </div>
            <div>
              <dt>Journal</dt>
              <dd className={fs.useJournal ? '' : 'bad'}>{fs.useJournal ? 'On' : 'Off'}</dd>
            </div>
            <div>
              <dt>Data blocks</dt>
              <dd>
                {usage.usedBlocks} of {usage.totalBlocks}
              </dd>
            </div>
            <div>
              <dt>Inodes</dt>
              <dd>
                {usage.usedInodes} of {usage.totalInodes}
              </dd>
            </div>
          </dl>
          <DiskMap blocks={blocks} writes={change?.writes ?? []} changeId={change?.id ?? 0} selected={selected} onSelect={setSelected} />
          <BlockDetails block={selected} info={blocks[selected]} data={fs.disk.read(selected)} />
        </section>
      </main>
    </div>
  );
}
