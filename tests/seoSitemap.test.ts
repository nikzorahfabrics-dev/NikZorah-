import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Request } from 'express';
import { createApiApp } from '../server/app.js';
import {
  CANONICAL_PRODUCTION_ORIGIN,
  buildSitemapEntries,
  renderRobotsTxt,
  renderSitemapXml,
  resolveCanonicalSiteBaseUrl,
} from '../server/seoSitemap.js';

function makeMockReq(headers: Record<string, string> = {}): Request {
  return {
    protocol: 'http',
    get(name: string) {
      return headers[name.toLowerCase()];
    },
  } as unknown as Request;
}

test('NikZorah Sitemap & Robots.txt HTTPS Canonicalization Suite', async (t) => {
  await t.test('1. resolveCanonicalSiteBaseUrl always resolves to canonical HTTPS origin', () => {
    const prevAppUrl = process.env.APP_URL;
    const prevSiteUrl = process.env.SITE_URL;
    const prevCanonical = process.env.CANONICAL_SITE_URL;
    t.after(() => {
      if (prevAppUrl === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = prevAppUrl;
      if (prevSiteUrl === undefined) delete process.env.SITE_URL;
      else process.env.SITE_URL = prevSiteUrl;
      if (prevCanonical === undefined) delete process.env.CANONICAL_SITE_URL;
      else process.env.CANONICAL_SITE_URL = prevCanonical;
    });

    delete process.env.CANONICAL_SITE_URL;
    delete process.env.SITE_URL;
    process.env.APP_URL = 'MY_APP_URL';

    // Default / localhost / placeholder falls back to canonical production HTTPS origin
    assert.equal(resolveCanonicalSiteBaseUrl(), CANONICAL_PRODUCTION_ORIGIN);
    assert.equal(resolveCanonicalSiteBaseUrl(makeMockReq({ host: 'localhost:3000' })), CANONICAL_PRODUCTION_ORIGIN);
    assert.equal(
      resolveCanonicalSiteBaseUrl(makeMockReq({ host: 'nikzorahe-commerce.vercel.app' })),
      'https://nikzorahe-commerce.vercel.app'
    );

    // Even if APP_URL was accidentally configured with http:// and trailing slash, it upgrades to https://
    process.env.APP_URL = 'http://nikzorahe-commerce.vercel.app/';
    assert.equal(resolveCanonicalSiteBaseUrl(), 'https://nikzorahe-commerce.vercel.app');
  });

  await t.test('2. Sitemap includes all required public pages and excludes non-indexable routes', () => {
    const entries = buildSitemapEntries({
      baseUrl: CANONICAL_PRODUCTION_ORIGIN,
      catalog: {
        categorySlugs: ['fabrics', 'watches', 'winter-shawls'],
        products: [
          { id: 'prod_123', lastmod: '2026-12-01T10:00:00.000Z' },
          { id: 'prod_123', lastmod: '2026-12-01T10:00:00.000Z' }, // duplicate test
          { id: '../invalid-path' }, // invalid ID test
        ],
      },
    });

    const locs = entries.map((e) => e.loc);

    const requiredPages = [
      'https://nikzorahe-commerce.vercel.app/',
      'https://nikzorahe-commerce.vercel.app/shop',
      'https://nikzorahe-commerce.vercel.app/fabrics',
      'https://nikzorahe-commerce.vercel.app/watches',
      'https://nikzorahe-commerce.vercel.app/collections',
      'https://nikzorahe-commerce.vercel.app/new-arrivals',
      'https://nikzorahe-commerce.vercel.app/best-sellers',
      'https://nikzorahe-commerce.vercel.app/sale',
      'https://nikzorahe-commerce.vercel.app/about',
      'https://nikzorahe-commerce.vercel.app/contact',
      'https://nikzorahe-commerce.vercel.app/categories/winter-shawls',
      'https://nikzorahe-commerce.vercel.app/product/prod_123',
    ];

    for (const url of requiredPages) {
      assert.equal(locs.includes(url), true, `Expected sitemap to include ${url}`);
    }

    // No duplicates
    assert.equal(new Set(locs).size, locs.length);
    // Fabrics/Watches not duplicated under /categories/
    assert.equal(locs.includes('https://nikzorahe-commerce.vercel.app/categories/fabrics'), false);
    assert.equal(locs.includes('https://nikzorahe-commerce.vercel.app/categories/watches'), false);

    // Non-indexable paths are excluded
    for (const forbidden of ['/admin', '/login', '/register', '/cart', '/checkout', '/account', '/wishlist', '/api']) {
      assert.equal(
        locs.some((u) => u.includes(forbidden)),
        false,
        `Sitemap must not include ${forbidden}`
      );
    }

    // Every loc is strict HTTPS
    for (const url of locs) {
      assert.equal(url.startsWith('https://nikzorahe-commerce.vercel.app/'), true, `Invalid URL: ${url}`);
      assert.equal(url.startsWith('http://'), false);
    }
  });

  await t.test('3. renderSitemapXml produces valid XML 0.9 with zero http:// <loc> entries', () => {
    const entries = buildSitemapEntries({ baseUrl: CANONICAL_PRODUCTION_ORIGIN });
    const xml = renderSitemapXml(entries);
    assert.equal(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'), true);
    assert.equal(xml.includes('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'), true);
    assert.equal(xml.includes('<loc>http://'), false);
    assert.equal(xml.includes('<loc>https://nikzorahe-commerce.vercel.app/</loc>'), true);
  });

  await t.test('4. renderRobotsTxt references HTTPS sitemap URL', () => {
    const robots = renderRobotsTxt(CANONICAL_PRODUCTION_ORIGIN);
    assert.equal(robots.includes('Sitemap: https://nikzorahe-commerce.vercel.app/sitemap.xml'), true);
    assert.equal(robots.includes('http://'), false);
    assert.equal(robots.includes('Disallow: /admin'), true);
    assert.equal(robots.includes('Disallow: /cart'), true);
    assert.equal(robots.includes('Disallow: /checkout'), true);
  });

  await t.test('5. Live Express /sitemap.xml and /robots.txt endpoints return HTTPS URLs even over plain HTTP proxy request', async () => {
    const app = createApiApp();
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));

    const port = (server.address() as AddressInfo).port;

    const sitemapResp = await fetch(`http://127.0.0.1:${port}/sitemap.xml`, {
      headers: { Host: 'nikzorahe-commerce.vercel.app' },
    });
    assert.equal(sitemapResp.status, 200);
    assert.match(sitemapResp.headers.get('content-type') || '', /application\/xml/);
    const xml = await sitemapResp.text();

    const locMatches = [...xml.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1]);
    assert.equal(locMatches.length >= 16, true);
    for (const loc of locMatches) {
      assert.equal(loc.startsWith('https://nikzorahe-commerce.vercel.app/'), true, `Non-HTTPS loc: ${loc}`);
      assert.equal(loc.startsWith('http://'), false);
    }

    const robotsResp = await fetch(`http://127.0.0.1:${port}/robots.txt`, {
      headers: { Host: 'nikzorahe-commerce.vercel.app' },
    });
    assert.equal(robotsResp.status, 200);
    const robotsTxt = await robotsResp.text();
    assert.equal(robotsTxt.includes('Sitemap: https://nikzorahe-commerce.vercel.app/sitemap.xml'), true);
  });
});
