interface QueueItem<T = any> {
  jid: string;
  handler: () => Promise<T>;
  resolve: (value: T | null) => void;
  timestamp: number;
  retries: number;
  description: string;
}

class ConversationQueue {
  private queue: QueueItem[] = [];
  private processing = false;
  private currentJid: string | null = null;
  private maxWaitMs = 120000;
  private maxRetries = 1;
  private maxQueueSize = 100;
  private processedCount = 0;
  private errorCount = 0;
  private droppedCount = 0;

  async enqueue<T>(jid: string, handler: () => Promise<T>, description?: string): Promise<T | null> {
    if (this.queue.length >= this.maxQueueSize) {
      this.droppedCount++;
      console.error(`[ConvoQueue] Queue full (${this.maxQueueSize}), dropping message from ${jid}`);
      return null;
    }
    return new Promise<T | null>((resolve) => {
      this.queue.push({ jid, handler, resolve, timestamp: Date.now(), retries: 0, description: description || '' });
      if (!this.processing) {
        this.processLoop();
      }
    });
  }

  private findNextIndex(): number {
    if (this.currentJid) {
      const sameJidIdx = this.queue.findIndex(item => item.jid === this.currentJid);
      if (sameJidIdx >= 0) return sameJidIdx;
    }
    const firstNonStale = this.queue.findIndex(item => Date.now() - item.timestamp < this.maxWaitMs);
    return firstNonStale >= 0 ? firstNonStale : 0;
  }

  private async processLoop() {
    this.processing = true;
    while (this.queue.length > 0) {
      const idx = this.findNextIndex();
      const item = this.queue.splice(idx, 1)[0];
      this.currentJid = item.jid;

      const elapsed = Date.now() - item.timestamp;
      if (elapsed > this.maxWaitMs) {
        console.warn(`[ConvoQueue] Skipping stale item (${(elapsed / 1000).toFixed(0)}s old) from ${item.jid}`);
        item.resolve(null);
        this.droppedCount++;
        continue;
      }

      try {
        const timeout = new Promise<null>((_, reject) =>
          setTimeout(() => reject(new Error('Handler timed out')), this.maxWaitMs)
        );
        const result = await Promise.race([item.handler(), timeout]);
        item.resolve(result);
        this.processedCount++;
      } catch (err: any) {
        if (item.retries < this.maxRetries) {
          item.retries++;
          console.warn(`[ConvoQueue] Retry ${item.retries}/${this.maxRetries} for ${item.jid}: ${err.message || err}`);
          this.queue.unshift(item);
          continue;
        }
        console.error(`[ConvoQueue] Failed after ${this.maxRetries + 1} attempts for ${item.jid}: ${err.message || err}`);
        item.resolve(null);
        this.errorCount++;
      }
    }
    this.currentJid = null;
    this.processing = false;
  }

  get stats(): { queued: number; processed: number; errors: number; dropped: number; pending: number; processing: boolean } {
    return {
      queued: this.processedCount + this.errorCount + this.droppedCount,
      processed: this.processedCount,
      errors: this.errorCount,
      dropped: this.droppedCount,
      pending: this.queue.length,
      processing: this.processing,
    };
  }

  get queueLength(): number {
    return this.queue.length;
  }

  get isProcessing(): boolean {
    return this.processing;
  }
}

export const conversationQueue = new ConversationQueue();
