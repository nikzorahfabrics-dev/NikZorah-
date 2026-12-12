import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  injectSeoIntoHtml,
  renderLlmsTxt,
  resolveSeoRouteMeta,
} from '../server/seoHtml.js';
import { renderRobotsTxt } from '../server/seoSitemap.js';

const ORIGIN = 'https://nikzorahe-commerce.vercel.app';
const shell = fs.readFileSync(path.join(process.cwd(), 'index.html'), 'utf8');

test('NikZorah server-side SEO HTML suite', async (t) => {
  await t.test('static routes get unique title, canonical and H1', async () => {
    const shop = await resolveSeoRouteMeta(ORIGIN, '/shop');
    assert.equal(shop.status, 200);
    assert.match(shop.title, /Buy Unstitched Suits/);
    assert.equal(shop.canonicalUrl, `${ORIGIN}/shop`);
    const html = injectSeoIntoHtml(shell, shop);
    assert.match(html, /<title>Buy Unstitched Suits/);
    assert.match(html, /rel="canonical" href="https:\/\/nikzorahe-commerce\.vercel\.app\/shop"/);
    assert.match(html, /property="og:url" content="https:\/\/nikzorahe-commerce\.vercel\.app\/shop"/);
    assert.match(html, /<h1>Buy Unstitched Suits/);
    assert.doesNotMatch(html, /<\/script>ipt>/);
  });

  await t.test('fabric collection routes use collection SEO metadata', async () => {
    const khaddar = await resolveSeoRouteMeta(ORIGIN, '/fabrics/khaddar');
    assert.equal(khaddar.status, 200);
    assert.match(khaddar.title, /Khaddar/i);
    assert.equal(khaddar.canonicalUrl, `${ORIGIN}/fabrics/khaddar`);
    assert.ok(khaddar.jsonLd.length > 0);
  });

  await t.test('unknown fabric slug and bogus paths are real 404s', async () => {
    const unknown = await resolveSeoRouteMeta(ORIGIN, '/fabrics/not-a-fabric');
    assert.equal(unknown.status, 404);
    assert.equal(unknown.noindex, true);
    const bogus = await resolveSeoRouteMeta(ORIGIN, '/this-page-does-not-exist');
    assert.equal(bogus.status, 404);
  });

  await t.test('llms.txt and robots.txt expose AI crawler access', () => {
    const llms = renderLlmsTxt(ORIGIN);
    assert.match(llms, /# NikZorah/);
    assert.match(llms, /\/fabrics/);
    const robots = renderRobotsTxt(ORIGIN);
    assert.match(robots, /User-agent: OAI-SearchBot/);
    assert.match(robots, /User-agent: PerplexityBot/);
    assert.match(robots, new RegExp(`Sitemap: ${ORIGIN}/sitemap\\.xml`));
  });
});
