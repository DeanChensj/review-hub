import { HarnessInfo, HarnessModelOption } from '@review-hub/shared';

export type HarnessEvent =
  | { type: 'session_id'; sessionId: string }
  | { type: 'model_resolved'; model: string }
  | { type: 'text_delta'; delta: string }
  | { type: 'tool_call'; toolName: string; inputSummary?: string }
  | {
      type: 'permission_request';
      toolName: string;
      granted: boolean;
      reason?: string;
    }
  | { type: 'done'; fullText: string; stopReason?: string }
  | { type: 'error'; error: string };

export interface HarnessDetectResult {
  available: boolean;
  authenticated?: boolean;
  version?: string;
  reason?: string;
}

export interface HarnessStartSessionOptions {
  cwd: string;
  prompt: string;
  readOnly: true;
  model?: string;
  signal?: AbortSignal;
}

export interface HarnessFollowUpOptions {
  sessionId: string;
  cwd: string;
  prompt: string;
  readOnly?: true;
  model?: string;
  signal?: AbortSignal;
}

export interface HarnessDriver {
  readonly id: string;
  readonly label: string;
  readonly kind: 'acp' | 'claude' | 'codex';

  detect(): Promise<HarnessDetectResult>;

  listModels?(): Promise<HarnessModelOption[]>;

  startSession(opts: HarnessStartSessionOptions): AsyncIterable<HarnessEvent>;

  sendFollowUp(opts: HarnessFollowUpOptions): AsyncIterable<HarnessEvent>;
}

const MODEL_CACHE_TTL_MS = 5 * 60 * 1000;

export function mergeModelOptions(
  discovered: HarnessModelOption[],
): HarnessModelOption[] {
  const seen = new Set<string>();
  const merged: HarnessModelOption[] = [];

  for (const item of discovered) {
    const id = item.id.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const label = item.label.trim() || id;
    merged.push({
      id,
      label,
      ...(item.description?.trim() ? { description: item.description.trim() } : {}),
    });
  }

  return merged;
}

export class HarnessRegistry {
  private readonly drivers = new Map<string, HarnessDriver>();
  private readonly modelCache = new Map<
    string,
    { models: HarnessModelOption[]; fetchedAt: number }
  >();
  private readonly inFlightModels = new Map<string, Promise<HarnessModelOption[]>>();

  register(driver: HarnessDriver): void {
    this.drivers.set(driver.id, driver);
  }

  get(id: string): HarnessDriver | undefined {
    return this.drivers.get(id);
  }

  list(): HarnessDriver[] {
    return Array.from(this.drivers.values());
  }

  async listModels(
    harnessId: string,
    opts: { refresh?: boolean } = {},
  ): Promise<HarnessModelOption[]> {
    const driver = this.drivers.get(harnessId);
    if (!driver) {
      return [];
    }

    const now = Date.now();

    if (opts.refresh) {
      this.modelCache.delete(harnessId);
    } else {
      const cached = this.modelCache.get(harnessId);
      if (cached && now - cached.fetchedAt < MODEL_CACHE_TTL_MS) {
        return cached.models;
      }
      const pending = this.inFlightModels.get(harnessId);
      if (pending) {
        return pending;
      }
    }

    if (!driver.listModels) {
      return [];
    }

    const listModelsFn = driver.listModels.bind(driver);
    const fetchPromise = (async (): Promise<HarnessModelOption[]> => {
      try {
        const discovered = await listModelsFn();
        const normalized = mergeModelOptions(discovered);
        if (normalized.length > 0) {
          this.modelCache.set(harnessId, {
            models: normalized,
            fetchedAt: Date.now(),
          });
        }
        return normalized;
      } catch {
        return [];
      }
    })();

    this.inFlightModels.set(harnessId, fetchPromise);
    void fetchPromise.finally(() => {
      if (this.inFlightModels.get(harnessId) === fetchPromise) {
        this.inFlightModels.delete(harnessId);
      }
    });
    return fetchPromise;
  }

  async detectAll(): Promise<HarnessInfo[]> {
    const all = this.list();
    return Promise.all(
      all.map(async (driver) => {
        const res = await driver.detect();
        return {
          id: driver.id,
          label: driver.label,
          kind: driver.kind,
          available: res.available,
          authenticated: res.authenticated,
          version: res.version,
          reason: res.reason,
        };
      }),
    );
  }

  async getDefaultAvailable(
    preferredId?: string,
  ): Promise<HarnessDriver | null> {
    if (preferredId) {
      const preferred = this.drivers.get(preferredId);
      if (preferred) {
        const res = await preferred.detect();
        if (res.available) {
          return preferred;
        }
      }
    }

    for (const driver of this.drivers.values()) {
      const res = await driver.detect();
      if (res.available) {
        return driver;
      }
    }

    return null;
  }
}
