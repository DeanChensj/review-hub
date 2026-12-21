import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  ActionPlanDraftComment,
  CommentSeverity,
  CommentSide,
  CrossCheckResult,
  CrossCheckResultSchema,
  DraftComment,
  DraftSource,
  DraftStatus,
  HarnessPrecisionStats,
  PrLocalState,
  PrecisionEventOutcome,
  ReviewActionPlan,
  ReviewActionPlanSchema,
  ReviewContextSource,
  ReviewContextSourceSchema,
  ReviewErrorKind,
  ReviewErrorKindSchema,
  ReviewSession,
  ReviewSessionMode,
  ReviewSessionStatus,
  ReviewVerdict,
  RiskLevel,
  SessionMessage,
  SessionMessageRole,
  ToolTraceEntry,
  ToolTraceEntrySchema,
} from '@review-hub/shared';
import { getReviewHubHome } from '../config.js';

export interface CreateSessionInput {
  id?: string;
  prId: string;
  headSha: string;
  harnessId: string;
  model?: string | null;
  externalSessionId?: string | null;
  mode: ReviewSessionMode;
  status?: ReviewSessionStatus;
  workspacePath?: string | null;
}

export interface UpdateSessionPatch {
  model?: string | null;
  externalSessionId?: string | null;
  status?: ReviewSessionStatus;
  verdict?: ReviewVerdict | null;
  risk?: RiskLevel | null;
  summary?: string | null;
  walkthroughMarkdown?: string;
  actionPlan?: ReviewActionPlan | null;
  toolTrace?: ToolTraceEntry[];
  contextSources?: ReviewContextSource[];
  errorMessage?: string | null;
  errorKind?: ReviewErrorKind | null;
  warnings?: string[] | null;
  filteredLowConfidenceCount?: number | null;
  fallbackToFullDiff?: boolean | null;
}

export interface UpsertPrStatePatch {
  starred?: boolean;
  lastReviewedSha?: string | null;
  lastReviewedAt?: string | null;
  latestVerdict?: ReviewVerdict | null;
  latestRisk?: RiskLevel | null;
  latestSummary?: string | null;
  crossCheckResult?: CrossCheckResult | null;
}

export interface CreateDraftInput {
  id?: string;
  prId: string;
  sessionId?: string | null;
  file: string;
  line: number;
  startLine?: number;
  side?: CommentSide;
  severity?: CommentSeverity;
  confidence?: number;
  body: string;
  originalBody?: string;
  isNit?: boolean;
  enabled?: boolean;
  source: DraftSource;
  harnessIds?: string[];
  harnessMessages?: Record<string, string>;
  status?: DraftStatus;
}

export interface UpdateDraftPatch {
  body?: string;
  isNit?: boolean;
  enabled?: boolean;
  severity?: CommentSeverity;
  status?: DraftStatus;
  line?: number;
  startLine?: number | null;
  side?: CommentSide;
}

export interface RecordPrecisionEventInput {
  prId: string;
  draftId: string | null;
  harnessId: string;
  outcome: PrecisionEventOutcome;
}

interface PrStateRow {
  pr_id: string;
  starred: number;
  last_reviewed_sha: string | null;
  last_reviewed_at: string | null;
  latest_verdict: string | null;
  latest_risk: string | null;
  latest_summary: string | null;
  cross_check_json?: string | null;
  updated_at: string;
}

interface ReviewSessionRow {
  id: string;
  pr_id: string;
  head_sha: string;
  harness_id: string;
  model?: string | null;
  external_session_id: string | null;
  mode: string;
  status: string;
  verdict: string | null;
  risk: string | null;
  summary: string | null;
  walkthrough_markdown: string;
  action_plan_json: string | null;
  tool_trace_json?: string | null;
  context_sources_json?: string | null;
  workspace_path?: string | null;
  error_message?: string | null;
  error_kind?: string | null;
  warnings_json?: string | null;
  filtered_low_confidence_count?: number | null;
  fallback_to_full_diff?: number | null;
  created_at: string;
  updated_at: string;
}

interface SessionMessageRow {
  id: string;
  session_id: string;
  role: string;
  content: string;
  created_at: string;
}

interface DraftCommentRow {
  id: string;
  pr_id: string;
  session_id: string | null;
  file: string;
  line: number;
  start_line?: number | null;
  side: string;
  severity: string;
  confidence?: number | null;
  body: string;
  original_body: string;
  is_nit: number;
  enabled: number;
  source: string;
  harness_ids_json: string;
  harness_messages_json?: string | null;
  status: string;
  created_at: string;
  updated_at: string;
}

interface PrecisionStatsRow {
  harness_id: string;
  kept_verbatim: number;
  edited: number;
  dropped: number;
}

function nowIso(): string {
  return new Date().toISOString();
}

const DRAFT_MATCH_STOPWORDS = new Set([
  'the',
  'and',
  'for',
  'this',
  'that',
  'with',
  'from',
  'into',
  'when',
  'where',
  'here',
  'there',
  'should',
  'could',
  'would',
  'have',
  'been',
  'will',
  'are',
  'was',
  'were',
  'not',
  'but',
  'can',
  'may',
  'also',
  'only',
  'add',
  'use',
  'fix',
  'check',
  'make',
  'avoid',
  'ensure',
  'consider',
  'to',
  'of',
  'in',
  'on',
  'is',
  'it',
  'be',
  'as',
  'at',
  'by',
  'or',
  'an',
  'if',
  'do',
  'no',
  'so',
  'up',
  'nit',
  'style',
  'line',
  'code',
  'file',
]);

const FUZZY_DRAFT_LINE_WINDOW = 5;
const FUZZY_DRAFT_SIMILARITY_THRESHOLD = 0.35;

function tokenizeDraftMessage(text: string): Set<string> {
  const lower = text.toLowerCase();
  const tokens = new Set<string>();

  for (const match of lower.matchAll(/[a-z0-9_]+/g)) {
    const word = match[0];
    if (word.length >= 2 && !DRAFT_MATCH_STOPWORDS.has(word)) {
      tokens.add(word);
    }
  }

  for (const match of lower.matchAll(/[\u4e00-\u9fff]+/g)) {
    const run = match[0];
    if (run.length >= 2) {
      for (let i = 0; i <= run.length - 2; i++) {
        tokens.add(run.slice(i, i + 2));
      }
    }
  }

  return tokens;
}

function computeDraftMessageSimilarity(a: string, b: string): number {
  const normA = a.trim().toLowerCase();
  const normB = b.trim().toLowerCase();
  if (!normA || !normB) {
    return 0;
  }
  if (normA === normB) {
    return 1;
  }

  const setA = tokenizeDraftMessage(normA);
  const setB = tokenizeDraftMessage(normB);
  if (setA.size === 0 || setB.size === 0) {
    return 0;
  }

  let intersection = 0;
  for (const token of setA) {
    if (setB.has(token)) {
      intersection += 1;
    }
  }
  if (intersection === 0) {
    return 0;
  }

  const union = setA.size + setB.size - intersection;
  const minSize = Math.min(setA.size, setB.size);
  const jaccard = union > 0 ? intersection / union : 0;
  const overlap = minSize > 0 ? intersection / minSize : 0;

  return intersection >= 2 ? Math.max(jaccard, overlap * 0.7) : jaccard;
}

function mapPrStateRow(row: PrStateRow): PrLocalState {
  let crossCheckResult: CrossCheckResult | null = null;
  if (row.cross_check_json) {
    try {
      const parsed: unknown = JSON.parse(row.cross_check_json);
      const checked = CrossCheckResultSchema.safeParse(parsed);
      crossCheckResult = checked.success ? checked.data : null;
    } catch {
      crossCheckResult = null;
    }
  }

  return {
    prId: row.pr_id,
    starred: row.starred === 1,
    lastReviewedSha: row.last_reviewed_sha,
    lastReviewedAt: row.last_reviewed_at,
    latestVerdict: row.latest_verdict as ReviewVerdict | null,
    latestRisk: row.latest_risk as RiskLevel | null,
    latestSummary: row.latest_summary,
    crossCheckResult,
    updatedAt: row.updated_at,
  };
}

function mapSessionRow(row: ReviewSessionRow): ReviewSession {
  let actionPlan: ReviewActionPlan | null = null;
  if (row.action_plan_json) {
    try {
      const parsed: unknown = JSON.parse(row.action_plan_json);
      const checked = ReviewActionPlanSchema.safeParse(parsed);
      actionPlan = checked.success ? checked.data : null;
    } catch {
      actionPlan = null;
    }
  }

  let toolTrace: ToolTraceEntry[] = [];
  if (row.tool_trace_json) {
    try {
      const parsedTrace: unknown = JSON.parse(row.tool_trace_json);
      if (Array.isArray(parsedTrace)) {
        toolTrace = parsedTrace
          .map((item) => ToolTraceEntrySchema.safeParse(item))
          .filter((res) => res.success)
          .map((res) => res.data);
      }
    } catch {
      toolTrace = [];
    }
  }

  let contextSources: ReviewContextSource[] = [];
  if (row.context_sources_json) {
    try {
      const parsedSources: unknown = JSON.parse(row.context_sources_json);
      if (Array.isArray(parsedSources)) {
        contextSources = parsedSources
          .map((item) => ReviewContextSourceSchema.safeParse(item))
          .filter((res) => res.success)
          .map((res) => res.data);
      }
    } catch {
      contextSources = [];
    }
  }

  const parsedErrorKind = row.error_kind
    ? ReviewErrorKindSchema.safeParse(row.error_kind)
    : null;

  let warnings: string[] | undefined;
  if (row.warnings_json) {
    try {
      const parsedWarnings: unknown = JSON.parse(row.warnings_json);
      if (Array.isArray(parsedWarnings)) {
        const clean = parsedWarnings.filter(
          (item): item is string =>
            typeof item === 'string' && item.trim().length > 0,
        );
        if (clean.length > 0) {
          warnings = clean;
        }
      }
    } catch {
      warnings = undefined;
    }
  }

  const filteredLowConfidenceCount =
    typeof row.filtered_low_confidence_count === 'number' &&
    Number.isInteger(row.filtered_low_confidence_count) &&
    row.filtered_low_confidence_count > 0
      ? row.filtered_low_confidence_count
      : undefined;

  const fallbackToFullDiff =
    row.fallback_to_full_diff === 1
      ? true
      : row.fallback_to_full_diff === 0
        ? false
        : undefined;

  return {
    id: row.id,
    prId: row.pr_id,
    headSha: row.head_sha,
    harnessId: row.harness_id,
    model: row.model ?? null,
    externalSessionId: row.external_session_id,
    mode: row.mode as ReviewSessionMode,
    status: row.status as ReviewSessionStatus,
    verdict: row.verdict as ReviewVerdict | null,
    risk: row.risk as RiskLevel | null,
    summary: row.summary,
    walkthroughMarkdown: row.walkthrough_markdown,
    actionPlan,
    toolTrace,
    contextSources,
    errorMessage: row.error_message ?? null,
    errorKind: parsedErrorKind?.success ? parsedErrorKind.data : null,
    ...(warnings ? { warnings } : {}),
    ...(filteredLowConfidenceCount !== undefined
      ? { filteredLowConfidenceCount }
      : {}),
    ...(fallbackToFullDiff !== undefined ? { fallbackToFullDiff } : {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapMessageRow(row: SessionMessageRow): SessionMessage {
  return {
    id: row.id,
    sessionId: row.session_id,
    role: row.role as SessionMessageRole,
    content: row.content,
    createdAt: row.created_at,
  };
}

function mapDraftRow(row: DraftCommentRow): DraftComment {
  let harnessIds: string[] = [];
  try {
    const parsedHarnesses = JSON.parse(row.harness_ids_json) as unknown;
    harnessIds = Array.isArray(parsedHarnesses)
      ? parsedHarnesses.filter((v): v is string => typeof v === 'string')
      : [];
  } catch {
    harnessIds = [];
  }

  let harnessMessages: Record<string, string> | undefined;
  if (row.harness_messages_json) {
    try {
      const parsed: unknown = JSON.parse(row.harness_messages_json);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const clean: Record<string, string> = {};
        for (const [k, v] of Object.entries(parsed)) {
          if (typeof v === 'string' && v.trim().length > 0) {
            clean[k] = v;
          }
        }
        if (Object.keys(clean).length > 0) {
          harnessMessages = clean;
        }
      }
    } catch {
      // Ignore malformed JSON from legacy rows
    }
  }

  const validStartLine =
    typeof row.start_line === 'number' &&
    Number.isInteger(row.start_line) &&
    row.start_line >= 1 &&
    row.start_line < row.line
      ? row.start_line
      : undefined;

  return {
    id: row.id,
    prId: row.pr_id,
    sessionId: row.session_id,
    file: row.file,
    line: row.line,
    ...(validStartLine !== undefined ? { startLine: validStartLine } : {}),
    side: row.side as CommentSide,
    severity: row.severity as CommentSeverity,
    ...(typeof row.confidence === 'number' ? { confidence: row.confidence } : {}),
    body: row.body,
    originalBody: row.original_body,
    isNit: row.is_nit === 1,
    enabled: row.enabled === 1,
    source: row.source as DraftSource,
    harnessIds,
    ...(harnessMessages ? { harnessMessages } : {}),
    status: row.status as DraftStatus,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/**
 * Local SQLite persistence store powered by Node 22's built-in `node:sqlite`.
 * Requires zero native compilation so `npx review-hub` works out of the box.
 */
export class ReviewHubStore {
  private readonly db: DatabaseSync;
  readonly dbPath: string;

  constructor(dbPath?: string) {
    this.dbPath = dbPath ?? path.join(getReviewHubHome(), 'review-hub.db');

    if (this.dbPath !== ':memory:') {
      const parent = path.dirname(this.dbPath);
      fs.mkdirSync(parent, { recursive: true, mode: 0o700 });
    }

    this.db = new DatabaseSync(this.dbPath);
    this.db.exec('PRAGMA busy_timeout = 5000;');
    if (this.dbPath !== ':memory:') {
      this.db.exec('PRAGMA journal_mode = WAL;');
    }
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.migrate();
  }

  private ensureColumn(
    table: 'pr_state' | 'review_sessions' | 'draft_comments',
    column: string,
    definition: string,
  ): void {
    const cols = this.db
      .prepare(`PRAGMA table_info(${table})`)
      .all() as Array<{ name?: string }>;
    if (!cols.some((c) => c.name === column)) {
      this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition};`);
    }
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS pr_state (
        pr_id TEXT PRIMARY KEY,
        starred INTEGER NOT NULL DEFAULT 0,
        last_reviewed_sha TEXT,
        last_reviewed_at TEXT,
        latest_verdict TEXT,
        latest_risk TEXT,
        latest_summary TEXT,
        cross_check_json TEXT,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS review_sessions (
        id TEXT PRIMARY KEY,
        pr_id TEXT NOT NULL,
        head_sha TEXT NOT NULL,
        harness_id TEXT NOT NULL,
        model TEXT,
        external_session_id TEXT,
        mode TEXT NOT NULL,
        status TEXT NOT NULL,
        verdict TEXT,
        risk TEXT,
        summary TEXT,
        walkthrough_markdown TEXT NOT NULL DEFAULT '',
        action_plan_json TEXT,
        tool_trace_json TEXT NOT NULL DEFAULT '[]',
        context_sources_json TEXT NOT NULL DEFAULT '[]',
        workspace_path TEXT,
        error_message TEXT,
        error_kind TEXT,
        warnings_json TEXT,
        filtered_low_confidence_count INTEGER,
        fallback_to_full_diff INTEGER,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_review_sessions_pr_created
        ON review_sessions (pr_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS session_messages (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES review_sessions(id) ON DELETE CASCADE,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_session_messages_session_created
        ON session_messages (session_id, created_at ASC);

      CREATE TABLE IF NOT EXISTS draft_comments (
        id TEXT PRIMARY KEY,
        pr_id TEXT NOT NULL,
        session_id TEXT REFERENCES review_sessions(id) ON DELETE SET NULL,
        file TEXT NOT NULL,
        line INTEGER NOT NULL,
        start_line INTEGER,
        side TEXT NOT NULL,
        severity TEXT NOT NULL,
        confidence INTEGER,
        body TEXT NOT NULL,
        original_body TEXT NOT NULL,
        is_nit INTEGER NOT NULL DEFAULT 0,
        enabled INTEGER NOT NULL DEFAULT 1,
        source TEXT NOT NULL,
        harness_ids_json TEXT NOT NULL DEFAULT '[]',
        harness_messages_json TEXT NOT NULL DEFAULT '{}',
        status TEXT NOT NULL DEFAULT 'active',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_draft_comments_pr_status
        ON draft_comments (pr_id, status);

      CREATE TABLE IF NOT EXISTS precision_events (
        id TEXT PRIMARY KEY,
        pr_id TEXT NOT NULL,
        draft_id TEXT,
        harness_id TEXT NOT NULL,
        outcome TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_precision_events_harness
        ON precision_events (harness_id);

      CREATE UNIQUE INDEX IF NOT EXISTS idx_precision_events_draft_harness
        ON precision_events (draft_id, harness_id)
        WHERE draft_id IS NOT NULL;
    `);

    this.ensureColumn('pr_state', 'cross_check_json', 'TEXT');

    this.ensureColumn('review_sessions', 'tool_trace_json', "TEXT NOT NULL DEFAULT '[]'");
    this.ensureColumn('review_sessions', 'context_sources_json', "TEXT NOT NULL DEFAULT '[]'");
    this.ensureColumn('review_sessions', 'workspace_path', 'TEXT');
    this.ensureColumn('review_sessions', 'error_message', 'TEXT');
    this.ensureColumn('review_sessions', 'error_kind', 'TEXT');
    this.ensureColumn('review_sessions', 'model', 'TEXT');
    this.ensureColumn('review_sessions', 'warnings_json', 'TEXT');
    this.ensureColumn('review_sessions', 'filtered_low_confidence_count', 'INTEGER');
    this.ensureColumn('review_sessions', 'fallback_to_full_diff', 'INTEGER');

    this.ensureColumn('draft_comments', 'harness_messages_json', "TEXT NOT NULL DEFAULT '{}'");
    this.ensureColumn('draft_comments', 'confidence', 'INTEGER');
    this.ensureColumn('draft_comments', 'start_line', 'INTEGER');
  }

  getPrState(prId: string): PrLocalState | null {
    const stmt = this.db.prepare('SELECT * FROM pr_state WHERE pr_id = ?');
    const row = stmt.get(prId) as PrStateRow | undefined;
    return row ? mapPrStateRow(row) : null;
  }

  upsertPrState(prId: string, patch: UpsertPrStatePatch): PrLocalState {
    const existing = this.getPrState(prId);
    const now = nowIso();
    const next: PrLocalState = {
      prId,
      starred: patch.starred ?? existing?.starred ?? false,
      lastReviewedSha:
        patch.lastReviewedSha !== undefined
          ? patch.lastReviewedSha
          : (existing?.lastReviewedSha ?? null),
      lastReviewedAt:
        patch.lastReviewedAt !== undefined
          ? patch.lastReviewedAt
          : (existing?.lastReviewedAt ?? null),
      latestVerdict:
        patch.latestVerdict !== undefined
          ? patch.latestVerdict
          : (existing?.latestVerdict ?? null),
      latestRisk:
        patch.latestRisk !== undefined
          ? patch.latestRisk
          : (existing?.latestRisk ?? null),
      latestSummary:
        patch.latestSummary !== undefined
          ? patch.latestSummary
          : (existing?.latestSummary ?? null),
      crossCheckResult:
        patch.crossCheckResult !== undefined
          ? patch.crossCheckResult
          : (existing?.crossCheckResult ?? null),
      updatedAt: now,
    };

    const stmt = this.db.prepare(`
      INSERT INTO pr_state (
        pr_id, starred, last_reviewed_sha, last_reviewed_at,
        latest_verdict, latest_risk, latest_summary, cross_check_json, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(pr_id) DO UPDATE SET
        starred = excluded.starred,
        last_reviewed_sha = excluded.last_reviewed_sha,
        last_reviewed_at = excluded.last_reviewed_at,
        latest_verdict = excluded.latest_verdict,
        latest_risk = excluded.latest_risk,
        latest_summary = excluded.latest_summary,
        cross_check_json = excluded.cross_check_json,
        updated_at = excluded.updated_at
    `);
    stmt.run(
      next.prId,
      next.starred ? 1 : 0,
      next.lastReviewedSha,
      next.lastReviewedAt,
      next.latestVerdict,
      next.latestRisk,
      next.latestSummary,
      next.crossCheckResult ? JSON.stringify(next.crossCheckResult) : null,
      next.updatedAt,
    );

    return next;
  }

  saveCrossCheckResult(prId: string, result: CrossCheckResult | null): void {
    const now = nowIso();
    if (result === null) {
      const stmt = this.db.prepare(`
        UPDATE pr_state
        SET cross_check_json = NULL, updated_at = ?
        WHERE pr_id = ? AND cross_check_json IS NOT NULL
      `);
      stmt.run(now, prId);
      return;
    }

    const serialized = JSON.stringify(result);
    const stmt = this.db.prepare(`
      INSERT INTO pr_state (pr_id, starred, cross_check_json, updated_at)
      VALUES (?, 0, ?, ?)
      ON CONFLICT(pr_id) DO UPDATE SET
        cross_check_json = excluded.cross_check_json,
        updated_at = excluded.updated_at
    `);
    stmt.run(prId, serialized, now);
  }

  setStarred(prId: string, starred: boolean): PrLocalState {
    return this.upsertPrState(prId, { starred });
  }

  listPrStates(prIds?: string[]): PrLocalState[] {
    if (prIds && prIds.length === 0) {
      return [];
    }
    if (prIds && prIds.length > 0) {
      const placeholders = prIds.map(() => '?').join(', ');
      const stmt = this.db.prepare(
        `SELECT * FROM pr_state WHERE pr_id IN (${placeholders})`,
      );
      const rows = stmt.all(...prIds) as unknown as PrStateRow[];
      return rows.map(mapPrStateRow);
    }

    const stmt = this.db.prepare('SELECT * FROM pr_state');
    const rows = stmt.all() as unknown as PrStateRow[];
    return rows.map(mapPrStateRow);
  }

  createSession(input: CreateSessionInput): ReviewSession {
    const id = input.id ?? crypto.randomUUID();
    const now = nowIso();
    const status = input.status ?? 'running';
    const externalSessionId = input.externalSessionId ?? null;

    const stmt = this.db.prepare(`
      INSERT INTO review_sessions (
        id, pr_id, head_sha, harness_id, model, external_session_id,
        mode, status, verdict, risk, summary,
        walkthrough_markdown, action_plan_json, tool_trace_json, context_sources_json, workspace_path, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, '', NULL, '[]', '[]', ?, ?, ?)
    `);
    stmt.run(
      id,
      input.prId,
      input.headSha,
      input.harnessId,
      input.model?.trim() || null,
      externalSessionId,
      input.mode,
      status,
      input.workspacePath ?? null,
      now,
      now,
    );

    const created = this.getSession(id);
    if (!created) {
      throw new Error(`Failed to read back created review session ${id}`);
    }
    return created;
  }

  getSession(id: string): ReviewSession | null {
    const stmt = this.db.prepare('SELECT * FROM review_sessions WHERE id = ?');
    const row = stmt.get(id) as ReviewSessionRow | undefined;
    return row ? mapSessionRow(row) : null;
  }

  getSessionWorkspacePath(sessionId: string): string | null {
    const stmt = this.db.prepare(
      'SELECT workspace_path FROM review_sessions WHERE id = ?',
    );
    const row = stmt.get(sessionId) as { workspace_path: string | null } | undefined;
    return row?.workspace_path ?? null;
  }

  updateSession(id: string, patch: UpdateSessionPatch): ReviewSession | null {
    const existing = this.getSession(id);
    if (!existing) {
      return null;
    }

    const now = nowIso();
    const nextActionPlan =
      patch.actionPlan !== undefined ? patch.actionPlan : existing.actionPlan;
    const nextToolTrace =
      patch.toolTrace !== undefined
        ? patch.toolTrace
        : (existing.toolTrace ?? []);
    const nextContextSources =
      patch.contextSources !== undefined
        ? patch.contextSources
        : (existing.contextSources ?? []);
    const nextStatus = patch.status ?? existing.status;
    const nextErrorMessage =
      patch.errorMessage !== undefined
        ? patch.errorMessage
        : nextStatus === 'completed'
          ? null
          : (existing.errorMessage ?? null);
    const nextErrorKind =
      patch.errorKind !== undefined
        ? patch.errorKind
        : nextStatus === 'completed'
          ? null
          : (existing.errorKind ?? null);
    const nextWarnings =
      patch.warnings !== undefined
        ? patch.warnings && patch.warnings.length > 0
          ? patch.warnings
          : null
        : existing.warnings && existing.warnings.length > 0
          ? existing.warnings
          : null;
    const nextFilteredLowConfidenceCount =
      patch.filteredLowConfidenceCount !== undefined
        ? typeof patch.filteredLowConfidenceCount === 'number' &&
          Number.isFinite(patch.filteredLowConfidenceCount) &&
          patch.filteredLowConfidenceCount > 0
          ? Math.round(patch.filteredLowConfidenceCount)
          : null
        : existing.filteredLowConfidenceCount !== undefined &&
            existing.filteredLowConfidenceCount > 0
          ? existing.filteredLowConfidenceCount
          : null;
    const nextFallbackToFullDiff =
      patch.fallbackToFullDiff !== undefined
        ? patch.fallbackToFullDiff === true
          ? 1
          : patch.fallbackToFullDiff === false
            ? 0
            : null
        : existing.fallbackToFullDiff === true
          ? 1
          : existing.fallbackToFullDiff === false
            ? 0
            : null;

    const stmt = this.db.prepare(`
      UPDATE review_sessions SET
        model = ?,
        external_session_id = ?,
        status = ?,
        verdict = ?,
        risk = ?,
        summary = ?,
        walkthrough_markdown = ?,
        action_plan_json = ?,
        tool_trace_json = ?,
        context_sources_json = ?,
        error_message = ?,
        error_kind = ?,
        warnings_json = ?,
        filtered_low_confidence_count = ?,
        fallback_to_full_diff = ?,
        updated_at = ?
      WHERE id = ?
    `);
    stmt.run(
      patch.model !== undefined
        ? patch.model?.trim() || null
        : (existing.model ?? null),
      patch.externalSessionId !== undefined
        ? patch.externalSessionId
        : existing.externalSessionId,
      nextStatus,
      patch.verdict !== undefined ? patch.verdict : existing.verdict,
      patch.risk !== undefined ? patch.risk : existing.risk,
      patch.summary !== undefined ? patch.summary : existing.summary,
      patch.walkthroughMarkdown ?? existing.walkthroughMarkdown,
      nextActionPlan ? JSON.stringify(nextActionPlan) : null,
      JSON.stringify(nextToolTrace),
      JSON.stringify(nextContextSources),
      nextErrorMessage,
      nextErrorKind,
      nextWarnings ? JSON.stringify(nextWarnings) : null,
      nextFilteredLowConfidenceCount,
      nextFallbackToFullDiff,
      now,
      id,
    );

    return this.getSession(id);
  }

  listSessionsByPr(prId: string): ReviewSession[] {
    const stmt = this.db.prepare(
      'SELECT * FROM review_sessions WHERE pr_id = ? ORDER BY created_at DESC',
    );
    const rows = stmt.all(prId) as unknown as ReviewSessionRow[];
    return rows.map(mapSessionRow);
  }

  appendSessionMessage(
    sessionId: string,
    role: SessionMessageRole,
    content: string,
  ): SessionMessage {
    const id = crypto.randomUUID();
    const now = nowIso();
    const stmt = this.db.prepare(`
      INSERT INTO session_messages (id, session_id, role, content, created_at)
      VALUES (?, ?, ?, ?, ?)
    `);
    stmt.run(id, sessionId, role, content, now);
    return {
      id,
      sessionId,
      role,
      content,
      createdAt: now,
    };
  }

  listSessionMessages(sessionId: string): SessionMessage[] {
    const stmt = this.db.prepare(
      'SELECT * FROM session_messages WHERE session_id = ? ORDER BY created_at ASC',
    );
    const rows = stmt.all(sessionId) as unknown as SessionMessageRow[];
    return rows.map(mapMessageRow);
  }

  /**
   * Loads session messages for a target bundle: always includes the most recent
   * `recentLimit` sessions, plus any older sessions that hold conversation turns
   * (chat sessions with any message, or review/delta sessions with follow-ups beyond
   * the initial prompt + walkthrough pair).
   */
  listBundleMessagesByPr(
    prId: string,
    sessions: ReviewSession[],
    recentLimit = 5,
  ): Record<string, SessionMessage[]> {
    const messagesBySession: Record<string, SessionMessage[]> = {};
    if (sessions.length === 0) {
      return messagesBySession;
    }

    const msgCounts = new Map<string, number>();
    if (sessions.length > recentLimit) {
      const countRows = this.db
        .prepare(
          `SELECT m.session_id, COUNT(*) AS msg_count
           FROM session_messages m
           JOIN review_sessions s ON s.id = m.session_id
           WHERE s.pr_id = ?
           GROUP BY m.session_id`,
        )
        .all(prId) as Array<{ session_id: string; msg_count: number }>;
      for (const row of countRows) {
        msgCounts.set(row.session_id, Number(row.msg_count));
      }
    }

    for (let i = 0; i < sessions.length; i++) {
      const sess = sessions[i]!;
      const count = msgCounts.get(sess.id) ?? 0;
      const hasOlderConversation =
        sess.mode === 'chat' ? count > 0 : count > 2;
      if (i < recentLimit || hasOlderConversation) {
        messagesBySession[sess.id] = this.listSessionMessages(sess.id);
      }
    }

    return messagesBySession;
  }

  createDraft(input: CreateDraftInput): DraftComment {
    const id = input.id ?? crypto.randomUUID();
    const now = nowIso();
    const side = input.side ?? 'RIGHT';
    const severity = input.severity ?? 'nit';
    const originalBody = input.originalBody ?? input.body;
    const isNit =
      input.isNit ??
      (severity === 'nit' || /^\s*nit:\s*/i.test(input.body));
    const enabled = input.enabled ?? true;
    const status = input.status ?? (enabled ? 'active' : 'disabled');
    const harnessIds = input.harnessIds ?? [];
    const harnessMessages = input.harnessMessages ?? {};

    const normalizedStartLine =
      typeof input.startLine === 'number' &&
      Number.isInteger(input.startLine) &&
      input.startLine >= 1 &&
      input.startLine < input.line
        ? input.startLine
        : null;

    const stmt = this.db.prepare(`
      INSERT INTO draft_comments (
        id, pr_id, session_id, file, line, start_line, side, severity, confidence,
        body, original_body, is_nit, enabled, source,
        harness_ids_json, harness_messages_json, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    stmt.run(
      id,
      input.prId,
      input.sessionId ?? null,
      input.file,
      input.line,
      normalizedStartLine,
      side,
      severity,
      typeof input.confidence === 'number' ? Math.round(input.confidence) : null,
      input.body,
      originalBody,
      isNit ? 1 : 0,
      enabled ? 1 : 0,
      input.source,
      JSON.stringify(harnessIds),
      JSON.stringify(harnessMessages),
      status,
      now,
      now,
    );

    const created = this.getDraft(id);
    if (!created) {
      throw new Error(`Failed to read back created draft ${id}`);
    }
    return created;
  }

  getDraft(id: string): DraftComment | null {
    const stmt = this.db.prepare('SELECT * FROM draft_comments WHERE id = ?');
    const row = stmt.get(id) as DraftCommentRow | undefined;
    return row ? mapDraftRow(row) : null;
  }

  updateDraft(id: string, patch: UpdateDraftPatch): DraftComment | null {
    const existing = this.getDraft(id);
    if (!existing) {
      return null;
    }

    const now = nowIso();
    const nextEnabled = patch.enabled ?? existing.enabled;
    let nextStatus = patch.status ?? existing.status;
    if (patch.status === undefined && patch.enabled !== undefined) {
      if (existing.status === 'active' || existing.status === 'disabled') {
        nextStatus = nextEnabled ? 'active' : 'disabled';
      }
    }

    const nextLine = patch.line ?? existing.line;
    let nextStartLine: number | null;
    if (patch.startLine !== undefined) {
      nextStartLine =
        typeof patch.startLine === 'number' &&
        Number.isInteger(patch.startLine) &&
        patch.startLine >= 1 &&
        patch.startLine < nextLine
          ? patch.startLine
          : null;
    } else if (existing.startLine !== undefined) {
      nextStartLine = existing.startLine < nextLine ? existing.startLine : null;
    } else {
      nextStartLine = null;
    }

    const stmt = this.db.prepare(`
      UPDATE draft_comments SET
        body = ?,
        is_nit = ?,
        enabled = ?,
        severity = ?,
        status = ?,
        line = ?,
        start_line = ?,
        side = ?,
        updated_at = ?
      WHERE id = ?
    `);
    stmt.run(
      patch.body ?? existing.body,
      (patch.isNit ?? existing.isNit) ? 1 : 0,
      nextEnabled ? 1 : 0,
      patch.severity ?? existing.severity,
      nextStatus,
      nextLine,
      nextStartLine,
      patch.side ?? existing.side,
      now,
      id,
    );

    return this.getDraft(id);
  }

  deleteDraft(id: string): boolean {
    const existing = this.getDraft(id);
    if (!existing) {
      return false;
    }

    this.db.exec('BEGIN IMMEDIATE');
    try {
      if (
        existing.source !== 'human' &&
        existing.status !== 'published' &&
        existing.status !== 'dropped'
      ) {
        this.recordDraftOutcome(existing, 'dropped');
      }
      const stmt = this.db.prepare('DELETE FROM draft_comments WHERE id = ?');
      stmt.run(id);
      this.db.exec('COMMIT');
      return true;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  listDraftsByPr(
    prId: string,
    opts?: { includeInactive?: boolean },
  ): DraftComment[] {
    const includeInactive = opts?.includeInactive ?? false;
    const sql = includeInactive
      ? 'SELECT * FROM draft_comments WHERE pr_id = ? ORDER BY file ASC, line ASC, created_at ASC'
      : "SELECT * FROM draft_comments WHERE pr_id = ? AND status IN ('active', 'disabled') ORDER BY file ASC, line ASC, created_at ASC";
    const stmt = this.db.prepare(sql);
    const rows = stmt.all(prId) as unknown as DraftCommentRow[];
    return rows.map(mapDraftRow);
  }

  /**
   * Returns enabled active draft counts keyed by `pr_id` using chunked `GROUP BY`
   * queries to avoid per-PR N+1 lookups and stay under SQLite bind parameter limits.
   * PRs with zero active enabled drafts are omitted from the returned map.
   */
  getActiveDraftCountsByPrIds(prIds: string[]): Map<string, number> {
    const uniqueIds = Array.from(new Set(prIds.filter(Boolean)));
    const counts = new Map<string, number>();
    if (uniqueIds.length === 0) {
      return counts;
    }

    const chunkSize = 900;
    for (let i = 0; i < uniqueIds.length; i += chunkSize) {
      const chunk = uniqueIds.slice(i, i + chunkSize);
      const placeholders = chunk.map(() => '?').join(', ');
      const stmt = this.db.prepare(
        `SELECT pr_id, COUNT(*) AS cnt
         FROM draft_comments
         WHERE status IN ('active', 'disabled') AND enabled = 1 AND pr_id IN (${placeholders})
         GROUP BY pr_id`,
      );
      const rows = stmt.all(...chunk) as unknown as Array<{
        pr_id: string;
        cnt: number;
      }>;
      for (const row of rows) {
        const count = Number(row.cnt ?? 0);
        if (count > 0) {
          counts.set(row.pr_id, count);
        }
      }
    }

    return counts;
  }

  /**
   * Marks leftover `status = 'running'` sessions from a prior process as `'failed'`
   * with a transient restart error so the UI never shows permanently stuck jobs.
   */
  recoverStaleRunningSessions(): number {
    const stmt = this.db.prepare(`
      UPDATE review_sessions
      SET status = 'failed',
          error_message = 'Interrupted by server restart',
          error_kind = 'TRANSIENT',
          updated_at = ?
      WHERE status = 'running'
    `);
    const result = stmt.run(nowIso());
    return Number(result.changes ?? 0);
  }

  /**
   * Reconciles newly emitted AI action-plan draft comments with existing drafts for a PR.
   * Preserves all human-authored drafts and any AI drafts that the reviewer already edited
   * or explicitly disabled, while inserting/updating unedited AI drafts cleanly.
   */
  syncActionPlanDrafts(
    prId: string,
    sessionId: string,
    harnessIds: string[],
    comments: ActionPlanDraftComment[],
    source: DraftSource = 'ai',
  ): DraftComment[] {
    return this.reconcileGeneratedDrafts(
      prId,
      sessionId,
      comments.map((c) => ({
        file: c.file,
        line: c.line,
        ...(typeof c.startLine === 'number' ? { startLine: c.startLine } : {}),
        side: c.side ?? 'RIGHT',
        severity: c.severity ?? 'nit',
        ...(typeof c.confidence === 'number' ? { confidence: c.confidence } : {}),
        message: c.message,
        source,
        harnessIds,
        ...(harnessIds.length === 1
          ? { harnessMessages: { [harnessIds[0]!]: c.message } }
          : {}),
      })),
    );
  }

  /**
   * Reconciles merged cross-check findings (where each finding may be either
   * `consensus` across multiple harnesses or single-harness `ai`) with existing drafts.
   */
  syncCrossCheckDrafts(
    prId: string,
    sessionId: string,
    items: Array<{
      file: string;
      line: number;
      startLine?: number;
      side: CommentSide;
      severity: CommentSeverity;
      confidence?: number;
      message: string;
      source: DraftSource;
      harnessIds: string[];
      harnessMessages?: Record<string, string>;
    }>,
  ): DraftComment[] {
    return this.reconcileGeneratedDrafts(prId, sessionId, items);
  }

  private reconcileGeneratedDrafts(
    prId: string,
    sessionId: string,
    items: Array<{
      file: string;
      line: number;
      startLine?: number;
      side: CommentSide;
      severity: CommentSeverity;
      confidence?: number;
      message: string;
      source: DraftSource;
      harnessIds: string[];
      harnessMessages?: Record<string, string>;
    }>,
  ): DraftComment[] {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const existing = this.listDraftsByPr(prId, { includeInactive: false });
      const existingByLocation = new Map<string, DraftComment[]>();
      const existingByFileSide = new Map<string, DraftComment[]>();
      for (const draft of existing) {
        const locKey = `${draft.file}:${draft.line}:${draft.side}`;
        const locBucket = existingByLocation.get(locKey);
        if (locBucket) {
          locBucket.push(draft);
        } else {
          existingByLocation.set(locKey, [draft]);
        }
        if (draft.source !== 'human') {
          const fsKey = `${draft.file}:${draft.side}`;
          const fsBucket = existingByFileSide.get(fsKey);
          if (fsBucket) {
            fsBucket.push(draft);
          } else {
            existingByFileSide.set(fsKey, [draft]);
          }
        }
      }

      const matchedIds = new Set<string>();
      const matchedDrafts: Array<DraftComment | undefined> = new Array(
        items.length,
      );

      // Pass 1: exact (file, line, side) match so exact hits are never stolen by fuzzy matching.
      for (let i = 0; i < items.length; i++) {
        const item = items[i]!;
        const side = item.side ?? 'RIGHT';
        const key = `${item.file}:${item.line}:${side}`;
        const candidates = existingByLocation.get(key) ?? [];
        const exactMatch = candidates.find(
          (d) => d.source !== 'human' && !matchedIds.has(d.id),
        );
        if (exactMatch) {
          matchedDrafts[i] = exactMatch;
          matchedIds.add(exactMatch.id);
        }
      }

      // Pass 2: fuzzy ±5-line match within the same (file, side) for rebased/shifted findings.
      for (let i = 0; i < items.length; i++) {
        if (matchedDrafts[i]) {
          continue;
        }
        const item = items[i]!;
        const side = item.side ?? 'RIGHT';
        const pool = existingByFileSide.get(`${item.file}:${side}`) ?? [];
        let bestCandidate: DraftComment | undefined;
        let bestScore = -1;
        let bestDist = Number.POSITIVE_INFINITY;

        for (const candidate of pool) {
          if (matchedIds.has(candidate.id)) {
            continue;
          }
          const dist = Math.abs(candidate.line - item.line);
          if (dist > FUZZY_DRAFT_LINE_WINDOW) {
            continue;
          }
          const score = Math.max(
            computeDraftMessageSimilarity(item.message, candidate.originalBody),
            computeDraftMessageSimilarity(item.message, candidate.body),
          );
          if (score < FUZZY_DRAFT_SIMILARITY_THRESHOLD) {
            continue;
          }
          if (
            score > bestScore ||
            (score === bestScore && dist < bestDist)
          ) {
            bestCandidate = candidate;
            bestScore = score;
            bestDist = dist;
          }
        }

        if (bestCandidate) {
          matchedDrafts[i] = bestCandidate;
          matchedIds.add(bestCandidate.id);
        }
      }

      for (let i = 0; i < items.length; i++) {
        const item = items[i]!;
        const side = item.side ?? 'RIGHT';
        const severity = item.severity ?? 'nit';
        const match = matchedDrafts[i];

        if (!match) {
          this.createDraft({
            prId,
            sessionId,
            file: item.file,
            line: item.line,
            ...(typeof item.startLine === 'number' &&
            item.startLine >= 1 &&
            item.startLine < item.line
              ? { startLine: item.startLine }
              : {}),
            side,
            severity,
            ...(typeof item.confidence === 'number'
              ? { confidence: item.confidence }
              : {}),
            body: item.message,
            originalBody: item.message,
            isNit: severity === 'nit',
            enabled: true,
            source: item.source,
            harnessIds: item.harnessIds,
            ...(item.harnessMessages
              ? { harnessMessages: item.harnessMessages }
              : {}),
            status: 'active',
          });
          continue;
        }

        // Preserve disabled drafts without re-enabling or duplicating at the shifted line.
        if (!match.enabled) {
          continue;
        }

        // Preserve manually edited drafts; if the finding shifted lines after rebase, move its anchor.
        const wasEdited = match.body.trim() !== match.originalBody.trim();
        if (wasEdited) {
          if (match.line !== item.line) {
            const movedStartLine =
              typeof match.startLine === 'number' && match.startLine < item.line
                ? match.startLine
                : null;
            const moveStmt = this.db.prepare(`
              UPDATE draft_comments SET
                line = ?,
                start_line = ?,
                updated_at = ?
              WHERE id = ?
            `);
            moveStmt.run(item.line, movedStartLine, nowIso(), match.id);
          }
          continue;
        }

        const mergedHarnesses =
          item.source === 'consensus'
            ? Array.from(new Set(item.harnessIds))
            : Array.from(new Set([...match.harnessIds, ...item.harnessIds]));
        const nextHarnessMessages: Record<string, string> =
          item.source === 'consensus' && item.harnessMessages
            ? { ...item.harnessMessages }
            : {
                ...(match.harnessMessages ?? {}),
                ...(item.harnessMessages ?? {}),
              };
        const nextConfidence =
          typeof item.confidence === 'number'
            ? Math.round(item.confidence)
            : typeof match.confidence === 'number'
              ? Math.round(match.confidence)
              : null;
        const nextStartLine =
          typeof item.startLine === 'number' &&
          Number.isInteger(item.startLine) &&
          item.startLine >= 1 &&
          item.startLine < item.line
            ? item.startLine
            : null;
        const stmt = this.db.prepare(`
          UPDATE draft_comments SET
            session_id = ?,
            line = ?,
            start_line = ?,
            severity = ?,
            confidence = ?,
            body = ?,
            original_body = ?,
            is_nit = ?,
            source = ?,
            harness_ids_json = ?,
            harness_messages_json = ?,
            updated_at = ?
          WHERE id = ?
        `);
        stmt.run(
          sessionId,
          item.line,
          nextStartLine,
          severity,
          nextConfidence,
          item.message,
          item.message,
          severity === 'nit' ? 1 : 0,
          item.source,
          JSON.stringify(mergedHarnesses),
          JSON.stringify(nextHarnessMessages),
          nowIso(),
          match.id,
        );
      }

      // Drop unedited, still-active AI drafts from earlier turns of this PR
      // that were removed in the refreshed action plan.
      for (const draft of existing) {
        if (draft.source === 'human' || matchedIds.has(draft.id)) {
          continue;
        }
        const wasEdited = draft.body.trim() !== draft.originalBody.trim();
        if (!wasEdited && draft.enabled) {
          this.updateDraft(draft.id, { status: 'dropped', enabled: false });
        }
      }

      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    return this.listDraftsByPr(prId, { includeInactive: false });
  }

  recordPrecisionEvent(input: RecordPrecisionEventInput): void {
    const stmt = this.db.prepare(`
      INSERT OR IGNORE INTO precision_events (id, pr_id, draft_id, harness_id, outcome, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    stmt.run(
      crypto.randomUUID(),
      input.prId,
      input.draftId,
      input.harnessId,
      input.outcome,
      nowIso(),
    );
  }

  recordDraftOutcome(
    draft: DraftComment,
    outcome: PrecisionEventOutcome,
  ): void {
    if (draft.source === 'human' || draft.harnessIds.length === 0) {
      return;
    }
    for (const harnessId of draft.harnessIds) {
      this.recordPrecisionEvent({
        prId: draft.prId,
        draftId: draft.id,
        harnessId,
        outcome,
      });
    }
  }

  /**
   * Marks published drafts as `published` and records per-harness acceptance telemetry
   * (`kept_verbatim` / `edited` / `dropped`). When `opts.keepUnpublishedDrafts` is true,
   * unpublished working drafts are left untouched in SQLite without recording `'dropped'`.
   */
  markDraftsPublishedAndRecordPrecision(
    prId: string,
    publishedDraftIds: string[],
    opts?: { keepUnpublishedDrafts?: boolean },
  ): void {
    const publishedSet = new Set(publishedDraftIds);
    const keepUnpublishedDrafts = opts?.keepUnpublishedDrafts === true;
    const workingDrafts = this.listDraftsByPr(prId, { includeInactive: false });

    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const draft of workingDrafts) {
        if (publishedSet.has(draft.id)) {
          const outcome: PrecisionEventOutcome =
            draft.body.trim() === draft.originalBody.trim()
              ? 'kept_verbatim'
              : 'edited';
          this.recordDraftOutcome(draft, outcome);
          this.updateDraft(draft.id, { status: 'published' });
        } else if (!keepUnpublishedDrafts && draft.source !== 'human') {
          this.recordDraftOutcome(draft, 'dropped');
          this.updateDraft(draft.id, { status: 'dropped', enabled: false });
        }
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  getHarnessPrecisionStats(): HarnessPrecisionStats[] {
    const stmt = this.db.prepare(`
      SELECT
        harness_id,
        SUM(CASE WHEN outcome = 'kept_verbatim' THEN 1 ELSE 0 END) AS kept_verbatim,
        SUM(CASE WHEN outcome = 'edited' THEN 1 ELSE 0 END) AS edited,
        SUM(CASE WHEN outcome = 'dropped' THEN 1 ELSE 0 END) AS dropped
      FROM precision_events
      GROUP BY harness_id
      ORDER BY harness_id ASC
    `);
    const rows = stmt.all() as unknown as PrecisionStatsRow[];
    return rows.map((row) => {
      const keptVerbatim = Number(row.kept_verbatim ?? 0);
      const edited = Number(row.edited ?? 0);
      const dropped = Number(row.dropped ?? 0);
      const totalDrafts = keptVerbatim + edited + dropped;
      const acceptanceRate =
        totalDrafts > 0 ? (keptVerbatim + edited) / totalDrafts : 0;

      return {
        harnessId: row.harness_id,
        totalDrafts,
        keptVerbatim,
        edited,
        dropped,
        acceptanceRate,
      };
    });
  }

  runInTransaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  close(): void {
    this.db.close();
  }
}
