/** The page's side of the Web Worker. */
import type { OutputName, Tensor } from "./trace";
import type { Reply, Request } from "./worker";

type Result = { outputs: Record<OutputName, Tensor>; ms: number };

export class ModelClient {
  private worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  private pending = new Map<number, { resolve(reply: Reply): void; reject(error: Error): void }>();
  private progress: (received: number) => void = () => {};
  private nextId = 0;

  constructor() {
    this.worker.onmessage = ({ data }: MessageEvent<Reply>) => {
      if (data.type === "progress") return this.progress(data.received);
      const waiting = this.pending.get(data.id);
      this.pending.delete(data.id);
      if (data.type === "error") waiting?.reject(new Error(data.message));
      else waiting?.resolve(data);
    };
    this.worker.onerror = (event) => {
      const error = new Error(event.message || "The model worker stopped.");
      this.pending.forEach((waiting) => waiting.reject(error));
      this.pending.clear();
    };
  }

  private send(request: Request): Promise<Reply> {
    return new Promise((resolve, reject) => {
      this.pending.set(request.id, { resolve, reject });
      this.worker.postMessage(request);
    });
  }

  async load(url: string, onProgress: (received: number) => void, sha256?: string): Promise<void> {
    this.progress = onProgress;
    // A worker resolves relative addresses against its own folder, so send a full one.
    await this.send({ type: "load", id: this.nextId++, url: new URL(url, document.baseURI).href, sha256 });
  }

  async run(ids: number[]): Promise<Result> {
    const reply = await this.send({ type: "run", id: this.nextId++, ids });
    return reply as Extract<Reply, { type: "result" }>;
  }
}
