import type {
  ActiveJobInfo,
  BatchProgressEvent,
  CiCheckLogResponse,
  DraftComment,
  HarnessInfo,
  HarnessModelOption,
  HarnessPrecisionStats,
  InboxScope,
  LocalDiffMode,
  LocalWorkspaceTarget,
  PrLocalState,
  PublishReviewAction,
  PublishReviewResult,
  PullRequestDetail,
  PullRequestDiff,
  PullRequestSummary,
  ResolvePrResponse,
  ReviewCapabilities,
  ReviewHubConfig,
  ReviewSession,
  ReviewSkillCatalogItem,
  ReviewSkillSelection,
  ReviewThread,
  SessionMessage,
  StreamEvent,
} from '@review-hub/shared';

import * as demoApi from './demo-api.js';

export function isStaticDemoMode(): boolean {
  if (import.meta.env.VITE_DEMO_MODE === 'true') {
    return true;
  }
  if (typeof window !== 'undefined') {
    return new URLSearchParams(window.location.search).get('demo') === '1';
  }
  return false;
}

export interface DeltaInfo {
  available: boolean;
  lastReviewedSha: string | null;
  headSha: string;
}

export interface InboxPullRequest extends PullRequestSummary {
  localState: PrLocalState | null;
  activeDraftCount: number;
  hasNewCommits?: boolean;
  isAuthoredByViewer?: boolean;
}

export interface HealthResponse {
  ok: boolean;
  version?: string;
  demoMode?: boolean;
  auth: { authenticated: boolean; username?: string; host: string; reason?: string };
  harnesses: HarnessInfo[];
  config: ReviewHubConfig;
  activeJobs?: ActiveJobInfo[];
}

export interface InboxLocalTarget extends LocalWorkspaceTarget {
  localState: PrLocalState | null;
  activeDraftCount: number;
  hasNewChanges: boolean;
  pinned: boolean;
}

export interface PullRequestBundleResponse {
  kind?: 'pr';
  pr: PullRequestDetail;
  diff: PullRequestDiff;
  threads: ReviewThread[];
  localState: PrLocalState | null;
  sessions: ReviewSession[];
  messagesBySession: Record<string, SessionMessage[]>;
  drafts: DraftComment[];
  deltaInfo?: DeltaInfo;
  suggestedResolveThreadIds?: string[];
  capabilities?: ReviewCapabilities;
  worktreePath?: string;
}

export interface LocalTargetBundleResponse {
  kind: 'local';
  target: LocalWorkspaceTarget;
  diff: PullRequestDiff;
  threads: ReviewThread[];
  localState: PrLocalState | null;
  sessions: ReviewSession[];
  messagesBySession: Record<string, SessionMessage[]>;
  drafts: DraftComment[];
  deltaInfo?: DeltaInfo;
  capabilities: ReviewCapabilities;
}

export type ReviewBundle = PullRequestBundleResponse | LocalTargetBundleResponse;

export function isLocalBundle(
  bundle: ReviewBundle,
): bundle is LocalTargetBundleResponse {
  return bundle.kind === 'local';
}

export type ServerStreamEvent =
  | StreamEvent
  | { type: 'job_failed'; jobId: string; prId: string; error: string }
  | BatchProgressEvent;

export function getAuthToken(): string {
  if (typeof document !== 'undefined') {
    const meta = document.querySelector('meta[name="review-hub-token"]');
    const content = meta?.getAttribute('content')?.trim();
    if (content) {
      return content;
    }
  }
  const win = globalThis as unknown as { __REVIEW_HUB_TOKEN__?: string };
  return win.__REVIEW_HUB_TOKEN__ ?? '';
}

export class ApiError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly data: Record<string, unknown>;

  constructor(message: string, status: number, data: Record<string, unknown> = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.data = data;
    this.code = typeof data.code === 'string' ? data.code : undefined;
  }
}

async function apiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getAuthToken();
  const headers: Record<string, string> = {
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(init.body ? { 'Content-Type': 'application/json' } : {}),
    ...((init.headers as Record<string, string>) ?? {}),
  };

  const res = await fetch(path, { ...init, headers });
  const text = await res.text();
  let parsed: unknown = {};
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = { error: text };
    }
  }

  if (!res.ok) {
    const data =
      typeof parsed === 'object' && parsed !== null
        ? (parsed as Record<string, unknown>)
        : {};
    const errMsg =
      typeof data.error === 'string' ? data.error : `HTTP ${res.status}`;
    throw new ApiError(errMsg, res.status, data);
  }

  return parsed as T;
}

export function fetchHealth(): Promise<HealthResponse> {
  if (isStaticDemoMode()) return demoApi.demoFetchHealth();
  return apiRequest<HealthResponse>('/api/health');
}

export function updateConfigDefaults(patch: {
  defaultHarness?: string;
  defaultModels?: Record<string, string | null>;
}): Promise<{ config: ReviewHubConfig }> {
  if (isStaticDemoMode()) return demoApi.demoUpdateConfigDefaults(patch);
  return apiRequest<{ config: ReviewHubConfig }>('/api/config/defaults', {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

export function fetchActiveJobs(): Promise<{ jobs: ActiveJobInfo[] }> {
  if (isStaticDemoMode()) return demoApi.demoFetchActiveJobs();
  return apiRequest<{ jobs: ActiveJobInfo[] }>('/api/jobs');
}

export function fetchHarnessModels(
  harnessId: string,
  opts: { refresh?: boolean } = {},
): Promise<{ harnessId: string; models: HarnessModelOption[] }> {
  if (isStaticDemoMode()) return demoApi.demoFetchHarnessModels(harnessId);
  const qs = opts.refresh ? '?refresh=1' : '';
  return apiRequest(
    `/api/harnesses/${encodeURIComponent(harnessId)}/models${qs}`,
  );
}

export interface SkillsResponse {
  defaultReviewSkill: ReviewSkillSelection;
  repoReviewSkills: Record<string, ReviewSkillSelection>;
  extraSkillDirs: string[];
  skills: ReviewSkillCatalogItem[];
}

export type SkillsTarget =
  | { kind: 'pr'; owner: string; repo: string; number: number }
  | { kind: 'local'; workspaceId: string };

export function fetchSkills(target?: SkillsTarget): Promise<SkillsResponse> {
  if (isStaticDemoMode()) return demoApi.demoFetchSkills(target);
  const params = new URLSearchParams();
  if (target?.kind === 'pr') {
    params.set('owner', target.owner);
    params.set('repo', target.repo);
    params.set('number', String(target.number));
  } else if (target?.kind === 'local') {
    params.set('workspaceId', target.workspaceId);
  }
  const qs = params.toString();
  return apiRequest<SkillsResponse>(`/api/skills${qs ? `?${qs}` : ''}`);
}

export function updateSkillsConfig(patch: {
  defaultReviewSkill?: ReviewSkillSelection;
  extraSkillDirs?: string[];
  repoReviewSkill?: { repoKey: string; skill: ReviewSkillSelection | null };
}): Promise<SkillsResponse> {
  if (isStaticDemoMode()) return demoApi.demoUpdateSkillsConfig(patch);
  return apiRequest<SkillsResponse>('/api/skills', {
    method: 'PUT',
    body: JSON.stringify(patch),
  });
}

export function fetchInbox(
  limit = 30,
  scope: InboxScope = 'all',
): Promise<{
  prs: InboxPullRequest[];
  scope?: InboxScope;
  watchedRepos?: string[];
  limit?: number;
  truncated?: boolean;
}> {
  if (isStaticDemoMode()) return demoApi.demoFetchInbox(limit, scope);
  return apiRequest(
    `/api/inbox?limit=${limit}&scope=${encodeURIComponent(scope)}`,
  );
}

export function fetchLocalTargets(): Promise<{
  targets: InboxLocalTarget[];
  localRepos: string[];
}> {
  if (isStaticDemoMode()) return demoApi.demoFetchLocalTargets();
  return apiRequest('/api/local/targets');
}

export function addLocalRepo(repoPath: string): Promise<{
  added: string;
  workspaceId: string;
  targets: InboxLocalTarget[];
  localRepos: string[];
}> {
  if (isStaticDemoMode()) return demoApi.demoAddLocalRepo(repoPath);
  return apiRequest('/api/local/repos', {
    method: 'POST',
    body: JSON.stringify({ path: repoPath }),
  });
}

export function removeLocalRepo(workspaceId: string): Promise<{
  removed: string;
  localRepos: string[];
}> {
  if (isStaticDemoMode()) return demoApi.demoRemoveLocalRepo(workspaceId);
  return apiRequest(`/api/local/repos/${encodeURIComponent(workspaceId)}`, {
    method: 'DELETE',
  });
}

export function fetchLocalTargetRefs(
  workspaceId: string,
): Promise<{ refs: string[]; currentBaseRef: string }> {
  if (isStaticDemoMode()) return demoApi.demoFetchLocalTargetRefs();
  return apiRequest(
    `/api/local/targets/${encodeURIComponent(workspaceId)}/refs`,
  );
}

export function fetchLocalTargetBundle(
  workspaceId: string,
  opts: { mode?: LocalDiffMode; base?: string } = {},
): Promise<LocalTargetBundleResponse> {
  if (isStaticDemoMode()) return demoApi.demoFetchLocalTargetBundle();
  const params = new URLSearchParams();
  if (opts.mode) params.set('mode', opts.mode);
  if (opts.base) params.set('base', opts.base);
  const qs = params.toString();
  return apiRequest(
    `/api/local/targets/${encodeURIComponent(workspaceId)}${qs ? `?${qs}` : ''}`,
  );
}

export function setLocalTargetStarred(
  workspaceId: string,
  starred: boolean,
): Promise<{ localState: PrLocalState }> {
  if (isStaticDemoMode()) return demoApi.demoSetLocalTargetStarred();
  return apiRequest(
    `/api/local/targets/${encodeURIComponent(workspaceId)}/star`,
    {
      method: 'POST',
      body: JSON.stringify({ starred }),
    },
  );
}

export function triggerLocalReview(
  workspaceId: string,
  input: {
    mode?: LocalDiffMode;
    base?: string;
    harnessId?: string;
    model?: string;
    focus?: string;
    reviewSkill?: ReviewSkillSelection;
  },
): Promise<{ started: boolean; jobId: string; prId: string }> {
  if (isStaticDemoMode()) return demoApi.demoTriggerLocalReview();
  return apiRequest(
    `/api/local/targets/${encodeURIComponent(workspaceId)}/review`,
    {
      method: 'POST',
      body: JSON.stringify(input),
    },
  );
}

export function triggerLocalVerifyFixes(
  workspaceId: string,
  input: { mode?: LocalDiffMode; base?: string; harnessId?: string; model?: string } = {},
): Promise<{
  started: boolean;
  jobId: string;
  prId: string;
  fromSha: string;
  headSha: string;
}> {
  if (isStaticDemoMode()) return demoApi.demoTriggerLocalVerifyFixes();
  return apiRequest(
    `/api/local/targets/${encodeURIComponent(workspaceId)}/verify-fixes`,
    {
      method: 'POST',
      body: JSON.stringify(input),
    },
  );
}

export function triggerLocalCrossCheck(
  workspaceId: string,
  input: {
    mode?: LocalDiffMode;
    base?: string;
    harnessIds: string[];
    model?: string;
    models?: Record<string, string>;
    focus?: string;
    reviewSkill?: ReviewSkillSelection;
  },
): Promise<{ started: boolean; jobId: string; prId: string; harnessIds: string[] }> {
  if (isStaticDemoMode()) return demoApi.demoTriggerLocalCrossCheck();
  return apiRequest(
    `/api/local/targets/${encodeURIComponent(workspaceId)}/crosscheck`,
    {
      method: 'POST',
      body: JSON.stringify(input),
    },
  );
}

export function sendLocalChat(
  workspaceId: string,
  input: {
    mode?: LocalDiffMode;
    base?: string;
    question: string;
    harnessId?: string;
    model?: string;
  },
): Promise<{ started: boolean; jobId: string; prId: string }> {
  if (isStaticDemoMode()) return demoApi.demoSendLocalChat();
  return apiRequest(
    `/api/local/targets/${encodeURIComponent(workspaceId)}/chat`,
    {
      method: 'POST',
      body: JSON.stringify(input),
    },
  );
}

export function createLocalHumanDraft(
  workspaceId: string,
  input: {
    file: string;
    line: number;
    startLine?: number;
    side: 'LEFT' | 'RIGHT';
    severity: 'blocking' | 'nit' | 'style';
    body: string;
  },
): Promise<{ draft: DraftComment }> {
  if (isStaticDemoMode()) return demoApi.demoCreateLocalHumanDraft();
  return apiRequest(
    `/api/local/targets/${encodeURIComponent(workspaceId)}/drafts`,
    {
      method: 'POST',
      body: JSON.stringify(input),
    },
  );
}

export function addWatchedRepo(ref: string): Promise<{
  added: string;
  watchedRepos: string[];
}> {
  if (isStaticDemoMode()) return demoApi.demoAddWatchedRepo(ref);
  return apiRequest('/api/inbox/watched-repos', {
    method: 'POST',
    body: JSON.stringify({ ref }),
  });
}

export function removeWatchedRepo(
  owner: string,
  repo: string,
): Promise<{ removed: string; watchedRepos: string[] }> {
  if (isStaticDemoMode()) return demoApi.demoRemoveWatchedRepo(owner, repo);
  return apiRequest(
    `/api/inbox/watched-repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
    { method: 'DELETE' },
  );
}

export function resolvePrRef(ref: string): Promise<ResolvePrResponse> {
  if (isStaticDemoMode()) return demoApi.demoResolvePrRef(ref);
  return apiRequest('/api/inbox/resolve-pr', {
    method: 'POST',
    body: JSON.stringify({ ref }),
  });
}

export function triggerBatchReview(input: {
  prs: Array<{ owner: string; repo: string; number: number }>;
  harnessId?: string;
  model?: string;
}): Promise<{ started: boolean; batchId: string; count: number }> {
  if (isStaticDemoMode()) return demoApi.demoTriggerBatchReview(input);
  return apiRequest('/api/inbox/batch-review', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function fetchPullRequestBundle(
  owner: string,
  repo: string,
  number: number,
): Promise<PullRequestBundleResponse> {
  if (isStaticDemoMode()) return demoApi.demoFetchPullRequestBundle(owner, repo, number);
  return apiRequest(
    `/api/prs/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${number}`,
  );
}

export function setPrStarred(
  owner: string,
  repo: string,
  number: number,
  starred: boolean,
): Promise<{ localState: PrLocalState }> {
  if (isStaticDemoMode()) return demoApi.demoSetPrStarred(owner, repo, number, starred);
  return apiRequest(
    `/api/prs/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${number}/star`,
    {
      method: 'POST',
      body: JSON.stringify({ starred }),
    },
  );
}

export function triggerPrReview(
  owner: string,
  repo: string,
  number: number,
  input: {
    harnessId?: string;
    model?: string;
    focus?: string;
    reviewSkill?: ReviewSkillSelection;
  },
): Promise<{ started: boolean; jobId: string; prId: string }> {
  if (isStaticDemoMode()) return demoApi.demoTriggerPrReview(owner, repo, number, input);
  return apiRequest(
    `/api/prs/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${number}/review`,
    {
      method: 'POST',
      body: JSON.stringify(input),
    },
  );
}

export function fetchPrecisionStats(): Promise<{
  stats: HarnessPrecisionStats[];
}> {
  if (isStaticDemoMode()) return demoApi.demoFetchPrecisionStats();
  return apiRequest('/api/stats/precision');
}

export function triggerVerifyFixes(
  owner: string,
  repo: string,
  number: number,
  input: { baseSha?: string; harnessId?: string; model?: string } = {},
): Promise<{
  started: boolean;
  jobId: string;
  prId: string;
  fromSha: string;
  headSha: string;
}> {
  if (isStaticDemoMode()) return demoApi.demoTriggerVerifyFixes(owner, repo, number, input);
  return apiRequest(
    `/api/prs/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${number}/verify-fixes`,
    {
      method: 'POST',
      body: JSON.stringify(input),
    },
  );
}

export function triggerCrossCheck(
  owner: string,
  repo: string,
  number: number,
  input: {
    harnessIds: string[];
    model?: string;
    models?: Record<string, string>;
    focus?: string;
    reviewSkill?: ReviewSkillSelection;
  },
): Promise<{ started: boolean; jobId: string; prId: string; harnessIds: string[] }> {
  if (isStaticDemoMode()) return demoApi.demoTriggerCrossCheck(owner, repo, number, input);
  return apiRequest(
    `/api/prs/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${number}/crosscheck`,
    {
      method: 'POST',
      body: JSON.stringify(input),
    },
  );
}

export function sendSessionFollowUp(
  sessionId: string,
  input: { question: string; model?: string; harnessId?: string },
): Promise<{ started: boolean; jobId: string; sessionId: string }> {
  if (isStaticDemoMode()) return demoApi.demoSendSessionFollowUp(sessionId, input);
  return apiRequest(`/api/sessions/${encodeURIComponent(sessionId)}/followup`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function sendPrChat(
  owner: string,
  repo: string,
  number: number,
  input: { question: string; harnessId?: string; model?: string },
): Promise<{ started: boolean; jobId: string; prId: string }> {
  if (isStaticDemoMode()) return demoApi.demoSendPrChat(owner, repo, number, input);
  return apiRequest(
    `/api/prs/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${number}/chat`,
    {
      method: 'POST',
      body: JSON.stringify(input),
    },
  );
}

export function cancelSession(
  sessionId: string,
): Promise<{ cancelled: boolean }> {
  if (isStaticDemoMode()) return demoApi.demoCancel();
  return apiRequest(`/api/sessions/${encodeURIComponent(sessionId)}/cancel`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export function cancelJob(jobId: string): Promise<{ cancelled: boolean }> {
  if (isStaticDemoMode()) return demoApi.demoCancel();
  return apiRequest(`/api/jobs/${encodeURIComponent(jobId)}/cancel`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export function fetchCiCheckLog(
  owner: string,
  repo: string,
  number: number,
  checkId: string,
): Promise<CiCheckLogResponse> {
  if (isStaticDemoMode()) {
    return demoApi.demoFetchCiCheckLog(owner, repo, number, checkId);
  }
  return apiRequest<CiCheckLogResponse>(
    `/api/prs/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${number}/checks/${encodeURIComponent(checkId)}/log`,
  );
}

export function createHumanDraft(
  owner: string,
  repo: string,
  number: number,
  input: {
    file: string;
    line: number;
    startLine?: number;
    side: 'LEFT' | 'RIGHT';
    severity: 'blocking' | 'nit' | 'style';
    body: string;
  },
): Promise<{ draft: DraftComment }> {
  if (isStaticDemoMode()) return demoApi.demoCreateHumanDraft(owner, repo, number, input);
  return apiRequest(
    `/api/prs/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${number}/drafts`,
    {
      method: 'POST',
      body: JSON.stringify(input),
    },
  );
}

export function updateDraft(
  draftId: string,
  patch: Partial<
    Pick<DraftComment, 'body' | 'isNit' | 'enabled' | 'severity' | 'line' | 'side'>
  > & { startLine?: number | null },
): Promise<{ draft: DraftComment }> {
  if (isStaticDemoMode()) return demoApi.demoUpdateDraft(draftId, patch);
  return apiRequest(`/api/drafts/${encodeURIComponent(draftId)}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

export function deleteDraft(draftId: string): Promise<{ deleted: boolean }> {
  if (isStaticDemoMode()) return demoApi.demoDeleteDraft(draftId);
  return apiRequest(`/api/drafts/${encodeURIComponent(draftId)}`, {
    method: 'DELETE',
  });
}

export function savePendingReview(
  owner: string,
  repo: string,
  number: number,
  input: {
    body?: string;
    draftIds?: string[];
    expectedHeadSha?: string;
    replaceExistingPending?: boolean;
  },
): Promise<{ result: PublishReviewResult }> {
  if (isStaticDemoMode()) return demoApi.demoSavePendingReview(owner, repo, number, input);
  return apiRequest(
    `/api/prs/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${number}/pending-review`,
    {
      method: 'POST',
      body: JSON.stringify(input),
    },
  );
}

export function publishReview(
  owner: string,
  repo: string,
  number: number,
  input: {
    action: Exclude<PublishReviewAction, 'PENDING'>;
    body: string;
    draftIds?: string[];
    resolveThreadIds?: string[];
    expectedHeadSha?: string;
    replaceExistingPending?: boolean;
    keepUnpublishedDrafts?: boolean;
  },
): Promise<{ result: PublishReviewResult; drafts: DraftComment[] }> {
  if (isStaticDemoMode()) return demoApi.demoPublishReview(owner, repo, number, input);
  return apiRequest(
    `/api/prs/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${number}/publish-review`,
    {
      method: 'POST',
      body: JSON.stringify(input),
    },
  );
}

/**
 * Subscribes to `/api/events` over authenticated `fetch()` streaming
 * so the bearer token is sent in headers and never exposed in query URLs.
 */
export function subscribeEvents(
  onEvent: (event: ServerStreamEvent) => void,
  onStatus?: (connected: boolean) => void,
): () => void {
  if (isStaticDemoMode()) return demoApi.demoSubscribeEvents(onEvent, onStatus);
  let stopped = false;
  let activeController: AbortController | null = null;
  let retryDelayMs = 1000;

  const connect = async (): Promise<void> => {
    while (!stopped) {
      activeController = new AbortController();
      try {
        const token = getAuthToken();
        const res = await fetch('/api/events', {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
          signal: activeController.signal,
        });
        if (!res.ok || !res.body) {
          throw new Error(`SSE HTTP ${res.status}`);
        }
        if (!stopped) {
          onStatus?.(true);
        }
        retryDelayMs = 1000;

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (!stopped) {
          const { done, value } = await reader.read();
          if (done) {
            break;
          }
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split(/\r?\n\r?\n/);
          buffer = frames.pop() ?? '';

          for (const frame of frames) {
            const dataLines = frame
              .split(/\r?\n/)
              .filter((line) => line.startsWith('data:'))
              .map((line) => line.slice(5).trim());
            if (dataLines.length === 0) {
              continue;
            }
            const raw = dataLines.join('\n');
            try {
              const ev = JSON.parse(raw) as ServerStreamEvent;
              onEvent(ev);
            } catch {
              // Ignore non-JSON frames
            }
          }
        }
      } catch {
        // Reconnect below unless stopped
      }

      if (!stopped) {
        onStatus?.(false);
      }
      if (stopped) {
        break;
      }
      await new Promise((r) => setTimeout(r, retryDelayMs));
      retryDelayMs = Math.min(retryDelayMs * 2, 10_000);
    }
  };

  void connect();

  return () => {
    stopped = true;
    activeController?.abort();
  };
}
