/**
 * Strict FIFO mutex: every BLE operation (and every multi-step VFS transaction)
 * runs alone, in submission order. The tail promise never rejects, so one failed
 * command can never poison the queue.
 */
export class SerialMutex {
  private tail: Promise<void> = Promise.resolve();
  private pending = 0;

  get busy(): boolean {
    return this.pending > 0;
  }

  run<T>(task: () => Promise<T>): Promise<T> {
    this.pending += 1;
    const previous = this.tail;
    let release!: () => void;
    this.tail = new Promise<void>((resolve) => {
      release = resolve;
    });
    return previous.then(async () => {
      try {
        return await task();
      } finally {
        this.pending -= 1;
        release();
      }
    });
  }
}
