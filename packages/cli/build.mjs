import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const cliDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(cliDir, '../..');
const distDir = path.join(cliDir, 'dist');
const outFile = path.join(distDir, 'cli.js');
const webDistSrc = path.join(repoRoot, 'packages/web/dist');
const webDistDest = path.join(cliDir, 'web-dist');

async function main() {
  await fs.rm(distDir, { recursive: true, force: true });
  await fs.rm(webDistDest, { recursive: true, force: true });
  await fs.mkdir(distDir, { recursive: true });

  await build({
    entryPoints: [path.join(repoRoot, 'packages/server/src/cli.ts')],
    outfile: outFile,
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'esm',
    sourcemap: false,
    logLevel: 'info',
    external: ['node:*'],
  });

  // Ensure a single shebang at the top and executable bit
  const bundled = await fs.readFile(outFile, 'utf8');
  const withoutShebang = bundled.replace(/^#!.*\r?\n/, '');
  await fs.writeFile(outFile, `#!/usr/bin/env node\n${withoutShebang}`, 'utf8');
  await fs.chmod(outFile, 0o755);

  await fs.cp(webDistSrc, webDistDest, { recursive: true });
  const rawReadme = await fs.readFile(path.join(repoRoot, 'README.md'), 'utf8');
  const npmReadme = rawReadme
    .replaceAll(
      './docs/assets/',
      'https://raw.githubusercontent.com/DeanChensj/review-hub/main/docs/assets/',
    )
    .replace(
      /href="\.\/(LICENSE|AGENTS\.md|ARCHITECTURE\.md|README\.zh-CN\.md|docs\/DEFAULT_REVIEW_SKILL\.md)"/g,
      'href="https://github.com/DeanChensj/review-hub/blob/main/$1"',
    )
    .replace(
      /\]\(\.\/(LICENSE|AGENTS\.md|ARCHITECTURE\.md|README\.zh-CN\.md|docs\/DEFAULT_REVIEW_SKILL\.md)\)/g,
      '](https://github.com/DeanChensj/review-hub/blob/main/$1)',
    );
  await fs.writeFile(path.join(cliDir, 'README.md'), npmReadme, 'utf8');
  await fs.copyFile(path.join(repoRoot, 'LICENSE'), path.join(cliDir, 'LICENSE'));

  console.log(`Built @review-hub/cli CLI bundle -> ${outFile}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
