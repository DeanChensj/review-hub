import crypto from 'node:crypto';
import type {
  ActionPlanDraftComment,
  CommentSeverity,
  CommentSide,
  CrossCheckFinding,
} from '@review-hub/shared';

const STOPWORDS = new Set([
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
  'nit',
  'style',
  'line',
  'code',
  'file',
]);

const SEVERITY_RANK: Record<CommentSeverity, number> = {
  style: 1,
  nit: 2,
  blocking: 3,
};

export function tokenizeFindingMessage(text: string): Set<string> {
  const lower = text.toLowerCase();
  const tokens = new Set<string>();

  for (const match of lower.matchAll(/[a-z0-9_]+/g)) {
    const word = match[0];
    if (word.length >= 2 && !STOPWORDS.has(word)) {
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

export function computeFindingSimilarity(
  a: string,
  b: string,
): { jaccard: number; overlap: number; intersection: number } {
  const setA = tokenizeFindingMessage(a);
  const setB = tokenizeFindingMessage(b);
  if (setA.size === 0 || setB.size === 0) {
    return { jaccard: 0, overlap: 0, intersection: 0 };
  }

  let intersection = 0;
  for (const token of setA) {
    if (setB.has(token)) {
      intersection += 1;
    }
  }
  const union = setA.size + setB.size - intersection;
  const minSize = Math.min(setA.size, setB.size);
  return {
    jaccard: union > 0 ? intersection / union : 0,
    overlap: minSize > 0 ? intersection / minSize : 0,
    intersection,
  };
}

export function areFindingsSimilar(
  a: { line: number; message: string },
  b: { line: number; message: string },
): { matched: boolean; score: number } {
  const lineDist = Math.abs(a.line - b.line);
  if (lineDist > 3) {
    return { matched: false, score: 0 };
  }

  if (a.message.trim().toLowerCase() === b.message.trim().toLowerCase()) {
    return { matched: true, score: 1 };
  }

  const { jaccard, overlap, intersection } = computeFindingSimilarity(
    a.message,
    b.message,
  );
  const matched =
    lineDist === 0
      ? jaccard >= 0.15 || (overlap >= 0.4 && intersection >= 2)
      : jaccard >= 0.2 || (overlap >= 0.45 && intersection >= 2);

  return {
    matched,
    score: matched ? Math.max(jaccard, overlap * 0.8) : 0,
  };
}

interface FindingClusterItem {
  harnessId: string;
  file: string;
  line: number;
  startLine?: number;
  side: CommentSide;
  severity: CommentSeverity;
  confidence?: number;
  message: string;
}

interface FindingCluster {
  file: string;
  line: number;
  startLine?: number;
  side: CommentSide;
  severity: CommentSeverity;
  items: FindingClusterItem[];
}

export function clusterCrossCheckFindings(
  harnessComments: Array<{
    harnessId: string;
    comments: ActionPlanDraftComment[];
  }>,
): {
  consensusFindings: CrossCheckFinding[];
  singleHarnessFindings: CrossCheckFinding[];
} {
  const clusters: FindingCluster[] = [];

  for (const entry of harnessComments) {
    for (const c of entry.comments) {
      const side: CommentSide = c.side ?? 'RIGHT';
      const severity: CommentSeverity = c.severity ?? 'nit';

      let bestCluster: FindingCluster | null = null;
      let bestScore = -1;

      for (const cl of clusters) {
        if (cl.file !== c.file || cl.side !== side) continue;
        if (cl.items.some((it) => it.harnessId === entry.harnessId)) continue;

        let clusterBest = -1;
        for (const it of cl.items) {
          const sim = areFindingsSimilar(
            { line: it.line, message: it.message },
            { line: c.line, message: c.message },
          );
          if (sim.matched && sim.score > clusterBest) {
            clusterBest = sim.score;
          }
        }
        if (clusterBest >= 0 && clusterBest > bestScore) {
          bestScore = clusterBest;
          bestCluster = cl;
        }
      }

      const validStartLine =
        typeof c.startLine === 'number' && c.startLine >= 1 && c.startLine < c.line
          ? c.startLine
          : undefined;
      if (bestCluster) {
        bestCluster.items.push({
          harnessId: entry.harnessId,
          file: c.file,
          line: c.line,
          ...(validStartLine !== undefined ? { startLine: validStartLine } : {}),
          side,
          severity,
          ...(typeof c.confidence === 'number' ? { confidence: c.confidence } : {}),
          message: c.message,
        });
        if (SEVERITY_RANK[severity] > SEVERITY_RANK[bestCluster.severity]) {
          bestCluster.severity = severity;
        }
      } else {
        clusters.push({
          file: c.file,
          line: c.line,
          ...(validStartLine !== undefined ? { startLine: validStartLine } : {}),
          side,
          severity,
          items: [
            {
              harnessId: entry.harnessId,
              file: c.file,
              line: c.line,
              ...(validStartLine !== undefined ? { startLine: validStartLine } : {}),
              side,
              severity,
              ...(typeof c.confidence === 'number' ? { confidence: c.confidence } : {}),
              message: c.message,
            },
          ],
        });
      }
    }
  }

  const consensusFindings: CrossCheckFinding[] = [];
  const singleHarnessFindings: CrossCheckFinding[] = [];

  for (const cl of clusters) {
    const harnessIds = cl.items.map((it) => it.harnessId);
    const perHarnessMessages: Record<string, string> = {};
    for (const it of cl.items) {
      perHarnessMessages[it.harnessId] = it.message;
    }
    const primaryMsg = cl.items[0]?.message ?? '';
    const isConsensus = harnessIds.length >= 2;
    const confidences = cl.items
      .map((it) => it.confidence)
      .filter((v): v is number => typeof v === 'number');
    const maxConfidence =
      confidences.length > 0 ? Math.max(...confidences) : undefined;
    const primaryStartLine = cl.items[0]?.startLine;
    const validClusterStartLine =
      typeof primaryStartLine === 'number' &&
      primaryStartLine >= 1 &&
      primaryStartLine < cl.line
        ? primaryStartLine
        : undefined;
    const finding: CrossCheckFinding = {
      id: crypto.randomUUID(),
      file: cl.file,
      line: cl.line,
      ...(validClusterStartLine !== undefined
        ? { startLine: validClusterStartLine }
        : {}),
      side: cl.side,
      severity: cl.severity,
      ...(maxConfidence !== undefined ? { confidence: maxConfidence } : {}),
      message: primaryMsg,
      consensus: isConsensus,
      harnessIds,
      perHarnessMessages,
    };
    if (isConsensus) {
      consensusFindings.push(finding);
    } else {
      singleHarnessFindings.push(finding);
    }
  }

  return { consensusFindings, singleHarnessFindings };
}
