import { HarnessInfo } from '@review-hub/shared';

export type HarnessEvent =
  | { type: 'session_id'; sessionId: string }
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

  startSession(opts: HarnessStartSessionOptions): AsyncIterable<HarnessEvent>;

  sendFollowUp(opts: HarnessFollowUpOptions): AsyncIterable<HarnessEvent>;
}

export class HarnessRegistry {
  private readonly drivers = new Map<string, HarnessDriver>();

  register(driver: HarnessDriver): void {
    this.drivers.set(driver.id, driver);
  }

  get(id: string): HarnessDriver | undefined {
    return this.drivers.get(id);
  }

  list(): HarnessDriver[] {
    return Array.from(this.drivers.values());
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
