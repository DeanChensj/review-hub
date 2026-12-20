export function confidenceBadgeClass(confidence: number): string {
  if (confidence >= 90) {
    return 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-400';
  }
  if (confidence >= 80) {
    return 'bg-sky-500/12 text-sky-700 dark:text-sky-300';
  }
  return 'bg-amber-500/12 text-amber-700 dark:text-amber-400';
}
