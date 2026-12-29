// Undo for the whole disk. Before a changed block is forgotten, its old content is kept,
// so taking a step back means writing those blocks again.
import { BLOCK_SIZE, type Disk } from './disk';

interface Step {
  name: string;
  blocks: Map<number, Uint8Array>; // the content before the change
}

const MAX_STEPS = 50;

export class History {
  private steps: Step[] = [];
  private last: Uint8Array; // the disk after the newest step

  constructor(private readonly disk: Disk) {
    this.last = disk.bytes.slice();
  }

  // The name of the change that undo would take back.
  get next(): string | undefined {
    return this.steps.at(-1)?.name;
  }

  // Call after a change. Without a name the change stays, but cannot be undone by itself.
  add(name?: string) {
    const blocks = new Map<number, Uint8Array>();
    for (const { block } of this.disk.log) {
      if (blocks.has(block)) continue;
      const at = block * BLOCK_SIZE;
      const now = this.disk.bytes.subarray(at, at + BLOCK_SIZE);
      const old = this.last.slice(at, at + BLOCK_SIZE);
      if (old.some((byte, i) => byte !== now[i])) blocks.set(block, old);
      this.last.set(now, at);
    }
    if (blocks.size === 0) return;
    const newest = this.steps.at(-1);
    if (name) this.steps = [...this.steps, { name, blocks }].slice(-MAX_STEPS);
    else if (newest) for (const [block, old] of blocks) if (!newest.blocks.has(block)) newest.blocks.set(block, old);
  }

  undo(): string | undefined {
    const step = this.steps.pop();
    if (!step) return undefined;
    for (const [block, old] of step.blocks) {
      this.disk.bytes.set(old, block * BLOCK_SIZE);
      this.last.set(old, block * BLOCK_SIZE);
    }
    return step.name;
  }
}
