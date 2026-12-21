import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ReviewHubConfig, ReviewHubConfigSchema } from '@review-hub/shared';

export function getReviewHubHome(overrideHome?: string): string {
  if (overrideHome) {
    return path.resolve(overrideHome);
  }
  const envHome = process.env.REVIEW_HUB_HOME?.trim();
  if (envHome) {
    return path.resolve(envHome);
  }
  return path.join(os.homedir(), '.review-hub');
}

export async function ensureSecureDir(dirPath: string): Promise<void> {
  await fs.mkdir(dirPath, { recursive: true, mode: 0o700 });
}

export async function loadConfig(homeDir?: string): Promise<ReviewHubConfig> {
  const home = getReviewHubHome(homeDir);
  const configPath = path.join(home, 'config.json');

  let raw: string;
  try {
    raw = await fs.readFile(configPath, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return ReviewHubConfigSchema.parse({});
    }
    throw err;
  }

  const parsed: unknown = JSON.parse(raw);
  return ReviewHubConfigSchema.parse(parsed);
}

export async function saveConfig(
  config: ReviewHubConfig,
  homeDir?: string,
): Promise<ReviewHubConfig> {
  const validated = ReviewHubConfigSchema.parse(config);
  const home = getReviewHubHome(homeDir);
  await ensureSecureDir(home);

  const configPath = path.join(home, 'config.json');
  const tmpPath = path.join(
    home,
    `.config.json.${process.pid}.${crypto.randomUUID()}.tmp`,
  );

  try {
    await fs.writeFile(tmpPath, `${JSON.stringify(validated, null, 2)}\n`, {
      encoding: 'utf8',
      mode: 0o600,
    });
    await fs.rename(tmpPath, configPath);
  } catch (err) {
    await fs.unlink(tmpPath).catch(() => undefined);
    throw err;
  }

  return validated;
}
