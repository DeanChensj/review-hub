import { describe, expect, it } from 'vitest';
import {
  buildJsonLd,
  buildLlmsTxt,
  buildRobotsTxt,
  buildSitemapXml,
  buildWebManifest,
  NPM_URL,
  OG_IMAGE_URL,
  REPO_URL,
  SEO_DESCRIPTION,
  SEO_FAQS,
  SEO_TITLE,
  serializeJsonLd,
  SITE_URL,
  transformIndexHtmlForSeo,
} from './seo.js';

const BASE_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
    <title>${SEO_TITLE}</title>
  </head>
  <body>
    <div id="root"></div>
  </body>
</html>`;

describe('seo metadata helpers', () => {
  it('keeps SEO title and description within search snippet limits', () => {
    expect(SEO_TITLE.length).toBeLessThanOrEqual(60);
    expect(SEO_DESCRIPTION.length).toBeLessThanOrEqual(160);
  });

  it('escapes angle brackets in serialized JSON-LD', () => {
    const serialized = serializeJsonLd({
      note: '</script><script>alert(1)</script>',
    });
    expect(serialized).not.toContain('</script>');
    expect(serialized).toContain('\\u003c/script>');
  });

  it('builds valid SoftwareApplication and WebSite JSON-LD graph without FAQPage or codeRepository', () => {
    const jsonLd = buildJsonLd({ appVersion: '0.2.0' });
    expect(jsonLd['@context']).toBe('https://schema.org');
    const graph = jsonLd['@graph'] as Array<Record<string, unknown>>;
    expect(Array.isArray(graph)).toBe(true);
    expect(graph).toHaveLength(2);

    const software = graph.find((node) => node['@type'] === 'SoftwareApplication');
    const website = graph.find((node) => node['@type'] === 'WebSite');
    const faq = graph.find((node) => node['@type'] === 'FAQPage');

    expect(software).toMatchObject({
      name: 'Review Hub',
      alternateName: '@review-hub/cli',
      url: SITE_URL,
      softwareVersion: '0.2.0',
      downloadUrl: NPM_URL,
      image: OG_IMAGE_URL,
      isAccessibleForFree: true,
    });
    expect(software).not.toHaveProperty('codeRepository');
    expect(website).toMatchObject({
      name: 'Review Hub',
      url: SITE_URL,
      inLanguage: 'en',
    });
    expect(faq).toBeUndefined();
  });

  it('injects full SEO, Open Graph, Twitter, JSON-LD, and noscript fallback in demo mode', () => {
    const result = transformIndexHtmlForSeo(BASE_HTML, {
      demoMode: true,
      basePath: '/review-hub/',
      appVersion: '0.2.0',
    });

    expect(result).toContain('</head>');
    expect(result).toContain('</body>');
    expect(result).toContain('\n    <meta name="description"');
    expect(result).not.toContain('\n      <meta name="description"');
    expect(result).toContain('\n    <noscript>');
    expect(result).not.toContain('\n      <noscript>');
    expect(result).toContain(`<link rel="canonical" href="${SITE_URL}" />`);
    expect(result).toContain('content="index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1"');
    expect(result).toContain(`<link rel="sitemap" type="application/xml" title="Sitemap" href="${SITE_URL}sitemap.xml" />`);
    expect(result).toContain(`<link rel="alternate" type="text/plain" title="LLMs.txt" href="${SITE_URL}llms.txt" />`);
    expect(result).toContain('<link rel="manifest" href="/review-hub/site.webmanifest" />');
    expect(result).toContain('<meta property="og:locale" content="en_US" />');
    expect(result).toContain('<meta property="og:image:type" content="image/png" />');
    expect(result).toContain('<meta property="og:image:alt"');
    expect(result).toContain('<meta name="twitter:image:alt"');

    const jsonLdMatch = result.match(
      /<script type="application\/ld\+json">([\s\S]*?)<\/script>/,
    );
    expect(jsonLdMatch?.[1]).toBeTruthy();
    const parsed = JSON.parse(jsonLdMatch?.[1] ?? '') as {
      '@graph': Array<{ '@type': string; softwareVersion?: string }>;
    };
    expect(
      parsed['@graph'].find((n) => n['@type'] === 'SoftwareApplication')
        ?.softwareVersion,
    ).toBe('0.2.0');

    expect(result).toContain('<noscript>');
    expect(result).toContain(`<h1>${SEO_TITLE.replace('&', '&amp;')}</h1>`);
    expect(result).toContain('npx @review-hub/cli');
    expect(result).toContain(`href="${REPO_URL}"`);
    expect(result).toContain(`href="${NPM_URL}"`);
    for (const item of SEO_FAQS) {
      const escapedQuestion = item.question
        .replace(/&/g, '&amp;')
        .replace(/'/g, '&#39;');
      expect(result).toContain(escapedQuestion);
    }
  });

  it('keeps local CLI builds minimal and marked noindex, nofollow', () => {
    const result = transformIndexHtmlForSeo(BASE_HTML, {
      demoMode: false,
      basePath: '/',
      appVersion: '0.2.0',
    });

    expect(result).toContain('</head>');
    expect(result).toContain('<meta name="robots" content="noindex, nofollow" />');
    expect(result).not.toContain('rel="canonical"');
    expect(result).not.toContain('property="og:');
    expect(result).not.toContain('name="twitter:');
    expect(result).not.toContain('application/ld+json');
    expect(result).toContain(
      '<noscript><p>Review Hub requires JavaScript to run the local cockpit UI.</p></noscript>',
    );
  });

  it('generates well-formed sitemap.xml, robots.txt, llms.txt, and site.webmanifest', () => {
    const sitemap = buildSitemapXml('2026-12-21');
    expect(sitemap).toContain('<?xml version="1.0" encoding="UTF-8"?>');
    expect(sitemap).toContain(`<loc>${SITE_URL}</loc>`);
    expect(sitemap).toContain('<lastmod>2026-12-21</lastmod>');

    const robots = buildRobotsTxt();
    expect(robots).toContain('User-agent: *');
    expect(robots).toContain('Allow: /');
    expect(robots).toContain(`Sitemap: ${SITE_URL}sitemap.xml`);

    const llms = buildLlmsTxt('0.2.0');
    expect(llms).toContain('# Review Hub');
    expect(llms).toContain('Current version: 0.2.0');
    expect(llms).toContain(SITE_URL);
    expect(llms).toContain(REPO_URL);
    expect(llms).toContain(NPM_URL);

    const manifest = JSON.parse(buildWebManifest('/review-hub')) as {
      name: string;
      start_url: string;
      scope: string;
      icons: Array<{ src: string; type: string; sizes: string }>;
    };
    expect(manifest.name).toBe('Review Hub');
    expect(manifest.start_url).toBe('/review-hub/');
    expect(manifest.scope).toBe('/review-hub/');
    expect(manifest.icons[0]).toEqual({
      src: '/review-hub/favicon.svg',
      sizes: 'any',
      type: 'image/svg+xml',
    });
  });
});
