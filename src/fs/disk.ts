// A 2 MB disk: 2,048 blocks of 1 KB. The only thing it can do is read or write one whole block.
export const BLOCK_SIZE = 1024;
export const BLOCK_COUNT = 2048;

export class PowerCut extends Error {
  constructor() {
    super('The power went out');
  }
}

export interface Write {
  block: number;
  what: string;
}

export class Disk {
  readonly bytes: Uint8Array;
  private writesLeft = Infinity;
  isOff = false;
  log: Write[] = []; // every write since the log was last cleared, oldest first

  constructor(saved?: Uint8Array) {
    this.bytes = new Uint8Array(BLOCK_SIZE * BLOCK_COUNT);
    if (saved) this.bytes.set(saved.subarray(0, this.bytes.length));
  }

  read(block: number): Uint8Array {
    return this.bytes.slice(block * BLOCK_SIZE, (block + 1) * BLOCK_SIZE);
  }

  // One block is written completely or not at all. Real disks promise the same for one sector.
  write(block: number, data: Uint8Array, what: string) {
    if (this.isOff || this.writesLeft <= 0) {
      this.isOff = true;
      throw new PowerCut();
    }
    this.writesLeft--;
    this.bytes.set(data.subarray(0, BLOCK_SIZE), block * BLOCK_SIZE);
    this.log.push({ block, what });
  }

  // Lets the next few writes through and then cuts the power.
  cutPowerAfter(writes: number) {
    this.writesLeft = writes;
  }

  powerOn() {
    this.isOff = false;
    this.writesLeft = Infinity;
  }

  copy(): Disk {
    return new Disk(this.bytes);
  }
}
