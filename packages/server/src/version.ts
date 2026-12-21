import fsSync from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export function getPackageVersion(fallback = '0.2.0'): string {
  try {
    const thisDir = path.dirname(fileURLToPath(import.meta.url));
    const pkgPath = path.resolve(thisDir, '../package.json');
    const raw = fsSync.readFileSync(pkgPath, 'utf8');
    const parsed = JSON.parse(raw) as { version?: unknown };
    if (typeof parsed.version === 'string' && parsed.version.trim()) {
      return parsed.version.trim();
    }
  } catch {
    // Fall back to default version
  }
  return fallback;
}
