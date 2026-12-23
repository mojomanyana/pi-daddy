// Append-only local journals use separate directories. A usage row can never be read as a dispatch control.
import { join } from "node:path";
import { privateArtifactDirectory, publishArtifact, readArtifactText } from "./operation-artifact-io.ts";
const errno = (e: unknown, code: string) => (e as NodeJS.ErrnoException)?.code === code;
export abstract class TaskJournal<T> {
  readonly projectId: string;
  readonly taskId: string;
  protected readonly root: string;
  protected revision = 0;
  constructor(root: string, projectId: string, taskId: string) {
    this.root = root;
    this.projectId = projectId;
    this.taskId = taskId;
  }
  protected abstract apply(event: T): void;
  protected recordAt(seq: number): { at: string; event: T } | undefined {
    let text: string;
    try {
      text = readArtifactText(join(this.root, seq + ".json"), { maxBytes: 16_384, confinedRoot: this.root }).text;
    } catch (error) {
      if (errno(error, "ENOENT")) return;
      throw error;
    }
    const record = JSON.parse(text);
    if (
      record?.version !== 1 ||
      record.seq !== seq ||
      record.taskId !== this.taskId ||
      record.projectId !== this.projectId ||
      typeof record.at !== "string" ||
      !Number.isFinite(Date.parse(record.at)) ||
      new Date(record.at).toISOString() !== record.at ||
      !record.event
    )
      throw Error("Task dispatch history is unavailable or incompatible");
    return { at: record.at, event: record.event as T };
  }

  protected readable(): boolean {
    try {
      privateArtifactDirectory(this.root);
      return true;
    } catch (error) {
      if (errno(error, "ENOENT") && this.revision === 0) return false;
      throw error;
    }
  }

  protected catchUp() {
    if (!this.readable()) return;
    for (;;) {
      const event = this.recordAt(this.revision + 1)?.event;
      if (!event) return;
      this.apply(event);
      this.revision++;
    }
  }

  protected append(event: T, admit: () => void | boolean) {
    privateArtifactDirectory(this.root, true);
    for (;;) {
      this.catchUp();
      if (admit() === false) return;
      const seq = this.revision + 1;
      const entry = {
        version: 1,
        seq,
        projectId: this.projectId,
        taskId: this.taskId,
        at: new Date().toISOString(),
        event,
      };
      const data = JSON.stringify(entry) + "\n";
      if (Buffer.byteLength(data) > 16_384) throw Error("Task record exceeds its size bound");
      try {
        publishArtifact(this.root, seq + ".json", data, false);
      } catch (error) {
        if (errno(error, "EEXIST")) continue;
        throw error;
      }
      this.apply(event);
      this.revision = seq;
      return;
    }
  }
}
