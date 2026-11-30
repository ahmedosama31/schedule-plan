/**
 * Serializes schedule writes so that an older copy can never overwrite a newer one.
 *
 * Writes are debounced per (student, schedule name), run one at a time, and retries
 * always send the newest data. A write that keeps failing is held until the next edit
 * or `flush()`, so it is not silently lost.
 */

export interface SaveJob {
    studentId: string;
    scheduleName: string;
    scheduleJson: string;
    source: 'autosave' | 'manual_save';
}

export interface SaveResult {
    success: boolean;
    message?: string;
    schedule_name?: string;
    updated_at?: number;
}

export type SaveEvent =
    | { type: 'saving'; job: SaveJob }
    /** `remaining` counts other schedules still waiting to be written. */
    | { type: 'saved'; job: SaveJob; result: SaveResult; remaining: number }
    | { type: 'failed'; job: SaveJob; result: SaveResult }
    | { type: 'discarded'; job: SaveJob };

interface Options {
    debounceMs?: number;
    retryDelayMs?: number;
    maxAttempts?: number;
    /** Write immediately once this many edits have piled up during the debounce. */
    maxPendingEdits?: number;
}

interface Entry {
    job: SaveJob;
    waiters: Array<(result: SaveResult) => void>;
    edits: number;
    ready: boolean;
    timer?: ReturnType<typeof setTimeout>;
}

export const createSaveQueue = (
    write: (job: SaveJob) => Promise<SaveResult>,
    { debounceMs = 600, retryDelayMs = 1200, maxAttempts = 3, maxPendingEdits = 5 }: Options = {}
) => {
    const pending = new Map<string, Entry>();
    const failed = new Map<string, Entry>();
    const listeners = new Set<(event: SaveEvent) => void>();
    let active: { key: string; done: Promise<void> } | null = null;
    const discarded = new Set<string>();

    const keyOf = (studentId: string, scheduleName: string) => `${studentId}\u0000${scheduleName}`;
    const emit = (event: SaveEvent) => listeners.forEach(listener => listener(event));
    const settle = (entry: Entry, result: SaveResult) => entry.waiters.splice(0).forEach(resolve => resolve(result));

    const attempt = async (job: SaveJob): Promise<SaveResult> => {
        try {
            return await write(job);
        } catch (error) {
            return { success: false, message: error instanceof Error ? error.message : String(error) };
        }
    };

    /** Writes one entry and returns the notifications to send once the queue is idle again. */
    const process = async (key: string, entry: Entry): Promise<(() => void) | undefined> => {
        emit({ type: 'saving', job: entry.job });
        let result: SaveResult = { success: false };
        for (let count = 1; count <= maxAttempts; count++) {
            result = await attempt(entry.job);
            if (result.success) break;
            if (count < maxAttempts && !pending.has(key) && !discarded.has(key)) {
                await new Promise(resolve => setTimeout(resolve, count * retryDelayMs));
            }
            // A newer edit supersedes this one; hand its waiters over and stop retrying stale data.
            const newer = pending.get(key);
            if (newer) {
                newer.waiters.push(...entry.waiters.splice(0));
                return;
            }
            if (discarded.has(key)) break;
        }

        return () => {
            if (result.success) {
                emit({ type: 'saved', job: entry.job, result, remaining: pending.size + failed.size });
            } else if (discarded.has(key)) {
                emit({ type: 'discarded', job: entry.job });
            } else {
                failed.set(key, entry);
                emit({ type: 'failed', job: entry.job, result });
            }
            settle(entry, result);
        };
    };

    const drain = () => {
        if (active) return;
        const next = Array.from(pending).find(([, entry]) => entry.ready);
        if (!next) return;
        const [key, entry] = next;
        pending.delete(key);
        discarded.delete(key);
        const done = process(key, entry).then(finish => {
            active = null;
            finish?.();
            drain();
        });
        active = { key, done };
    };

    const release = (entry: Entry) => {
        clearTimeout(entry.timer);
        entry.ready = true;
    };

    const enqueue = (job: SaveJob, { immediate = false }: { immediate?: boolean } = {}): Promise<SaveResult> => {
        const key = keyOf(job.studentId, job.scheduleName);
        const previous = pending.get(key) || failed.get(key);
        if (previous) clearTimeout(previous.timer);
        failed.delete(key);

        const entry: Entry = {
            job,
            waiters: previous?.waiters || [],
            edits: (previous?.edits || 0) + 1,
            ready: false,
        };
        pending.set(key, entry);
        const promise = new Promise<SaveResult>(resolve => entry.waiters.push(resolve));

        if (immediate || entry.edits >= maxPendingEdits) {
            release(entry);
            drain();
        } else {
            entry.timer = setTimeout(() => {
                release(entry);
                drain();
            }, debounceMs);
        }
        return promise;
    };

    /** Writes everything outstanding now, including saves that failed earlier. */
    const flush = async () => {
        for (const [key, entry] of failed) {
            if (!pending.has(key)) pending.set(key, entry);
        }
        failed.clear();
        pending.forEach(release);
        drain();
        while (active) await active.done;
    };

    /** Drops unsaved edits for a schedule (before deleting it) and waits out any write in progress. */
    const discard = async (studentId: string, scheduleName: string) => {
        const key = keyOf(studentId, scheduleName);
        for (const store of [pending, failed]) {
            const entry = store.get(key);
            if (!entry) continue;
            clearTimeout(entry.timer);
            store.delete(key);
            settle(entry, { success: false, message: 'Discarded' });
            emit({ type: 'discarded', job: entry.job });
        }
        if (active?.key === key) {
            discarded.add(key);
            await active.done;
        }
    };

    return {
        enqueue,
        flush,
        discard,
        hasUnsaved: () => active !== null || pending.size > 0 || failed.size > 0,
        subscribe: (listener: (event: SaveEvent) => void) => {
            listeners.add(listener);
            return () => {
                listeners.delete(listener);
            };
        },
    };
};
