import type { Request, Response } from 'express';
import {
  FABRIC_COLLECTION_BY_SLUG,
  type FabricProductLike,
  getAvailableFabricCollections,
  getFabricCollectionSeo,
  isFabricProduct,
} from '../shared/fabricsSeo.js';
import {
  fromFirestoreValue,
  getFirestoreTargetConfig,
  getOptionalServerFirestoreAccessToken,
} from './aiProductAssistant.js';

export const CANONICAL_PRODUCTION_ORIGIN = 'https://nikzorahe-commerce.vercel.app';

export interface SitemapUrlEntry {
  loc: string;
  lastmod?: string;
  changefreq?: 'always' | 'hourly' | 'daily' | 'weekly' | 'monthly' | 'yearly' | 'never';
  priority?: string;
}

export interface StaticRouteConfig {
  path: string;
  changefreq: SitemapUrlEntry['changefreq'];
  priority: string;
}

export const STATIC_PUBLIC_SITEMAP_ROUTES: readonly StaticRouteConfig[] = [
  { path: '/', changefreq: 'daily', priority: '1.0' },
  { path: '/shop', changefreq: 'daily', priority: '0.9' },
  { path: '/fabrics', changefreq: 'daily', priority: '0.9' },
  { path: '/watches', changefreq: 'daily', priority: '0.9' },
  { path: '/collections', changefreq: 'daily', priority: '0.8' },
  { path: '/new-arrivals', changefreq: 'daily', priority: '0.8' },
  { path: '/best-sellers', changefreq: 'daily', priority: '0.8' },
  { path: '/sale', changefreq: 'daily', priority: '0.8' },
  { path: '/about', changefreq: 'monthly', priority: '0.6' },
  { path: '/contact', changefreq: 'monthly', priority: '0.6' },
  { path: '/faq', changefreq: 'monthly', priority: '0.5' },
  { path: '/shipping-policy', changefreq: 'monthly', priority: '0.4' },
  { path: '/return-policy', changefreq: 'monthly', priority: '0.4' },
  { path: '/privacy-policy', changefreq: 'monthly', priority: '0.4' },
  { path: '/cancellation-policy', changefreq: 'monthly', priority: '0.4' },
  { path: '/terms', changefreq: 'monthly', priority: '0.4' },
];

const EXCLUDED_PATH_PREFIXES = [
  '/admin',
  '/login',
  '/register',
  '/otp',
  '/cart',
  '/checkout',
  '/order-confirmation',
  '/wishlist',
  '/account',
  '/search',
  '/wholesale',
  '/reseller',
  '/api',
  '/media',
];

const SAFE_SLUG_OR_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
const FIRESTORE_FETCH_TIMEOUT_MS = 3500;

function isLocalOrPreviewHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (
    lower === 'localhost' ||
    lower === '127.0.0.1' ||
    lower === '0.0.0.0' ||
    lower === '[::1]' ||
    lower.endsWith('.local') ||
    lower.endsWith('.run.app')
  ) {
    return true;
  }
  return false;
}

function normalizeOriginToHttps(rawValue: string): string | null {
  const trimmed = rawValue.trim();
  if (!trimmed || trimmed === 'MY_APP_URL' || trimmed.includes('MY_APP_URL')) {
    return null;
  }
  const withScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;
  try {
    const parsed = new URL(withScheme);
    if (!parsed.hostname || isLocalOrPreviewHost(parsed.hostname)) {
      return null;
    }
    return `https://${parsed.host}`;
  } catch {
    return null;
  }
}

/**
 * Resolves the canonical HTTPS base URL for sitemap.xml and robots.txt.
 * Never returns http:// for production, never trusts unencrypted req.protocol behind proxies,
 * and defaults reliably to https://nikzorahe-commerce.vercel.app.
 */
export function resolveCanonicalSiteBaseUrl(req?: Request): string {
  const envCandidates = [
    process.env.CANONICAL_SITE_URL,
    process.env.SITE_URL,
    process.env.APP_URL,
  ];

  for (const candidate of envCandidates) {
    if (typeof candidate === 'string') {
      const normalized = normalizeOriginToHttps(candidate);
      if (normalized) {
        return normalized;
      }
    }
  }

  if (req) {
    const forwardedHostRaw = req.get('x-forwarded-host') || '';
    const hostHeaderRaw = req.get('host') || '';
    const hostCandidate = (forwardedHostRaw.split(',')[0] || hostHeaderRaw.split(',')[0] || '').trim();
    if (hostCandidate) {
      const normalized = normalizeOriginToHttps(hostCandidate);
      if (normalized) {
        return normalized;
      }
    }
  }

  return CANONICAL_PRODUCTION_ORIGIN;
}

export function isNonIndexablePath(routePath: string): boolean {
  const clean = normalizeRoutePath(routePath);
  const lower = clean.toLowerCase();
  return EXCLUDED_PATH_PREFIXES.some(
    (prefix) => lower === prefix || lower.startsWith(`${prefix}/`)
  );
}

export function normalizeRoutePath(rawPath: string): string {
  const withoutHash = rawPath.split('#')[0].split('?')[0].trim();
  const prefixed = withoutHash.startsWith('/') ? withoutHash : `/${withoutHash}`;
  const collapsed = prefixed.replace(/\/{2,}/g, '/');
  if (collapsed.length > 1 && collapsed.endsWith('/')) {
    return collapsed.slice(0, -1);
  }
  return collapsed || '/';
}

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function parseOptionalIsoDate(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) return undefined;
  return new Date(ms).toISOString();
}

export interface DynamicSitemapCatalogData {
  categorySlugs: string[];
  fabricCollectionSlugs?: string[];
  products: Array<{ id: string; lastmod?: string }>;
}

const PRODUCT_SITEMAP_SELECT_FIELDS = [
  'published',
  'updatedAt',
  'createdAt',
  'productCategory',
  'categorySlug',
  'subcategorySlug',
  'collectionSlug',
  'brand',
  'collectionName',
  'fabric',
  'shirtFabric',
  'dupattaFabric',
  'trouserFabric',
  'pieceType',
  'season',
  'embroidery',
  'nameEn',
  'shortDescriptionEn',
  'descriptionEn',
];

async function runFirestoreQueryForSitemap(
  collectionId: string,
  filterField: string,
  selectFields: string[]
): Promise<Array<{ docId: string; fields: Record<string, unknown> }>> {
  const target = getFirestoreTargetConfig();
  if (!target.valid || !target.restBaseUrl) {
    return [];
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };

  try {
    const sa = await getOptionalServerFirestoreAccessToken();
    if (sa.token) {
      headers.Authorization = `Bearer ${sa.token}`;
    }
  } catch {
    // Public collections (published products, active categories) allow unauthenticated queries per firestore.rules
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FIRESTORE_FETCH_TIMEOUT_MS);

  try {
    const resp = await fetch(`${target.restBaseUrl}/documents:runQuery`, {
      method: 'POST',
      headers,
      signal: controller.signal,
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId }],
          where: {
            fieldFilter: {
              field: { fieldPath: filterField },
              op: 'EQUAL',
              value: { booleanValue: true },
            },
          },
          select: {
            fields: selectFields.map((fieldPath) => ({ fieldPath })),
          },
          limit: 1000,
        },
      }),
    });

    if (!resp.ok) {
      return [];
    }

    const rows = (await resp.json()) as Array<{
      document?: { name?: string; fields?: Record<string, unknown>; updateTime?: string };
    }>;
    if (!Array.isArray(rows)) {
      return [];
    }

    const results: Array<{ docId: string; fields: Record<string, unknown> }> = [];
    for (const row of rows) {
      const doc = row?.document;
      if (!doc?.name) continue;
      const docId = doc.name.split('/').pop() || '';
      if (!SAFE_SLUG_OR_ID_RE.test(docId)) continue;
      const decodedFields: Record<string, unknown> = {};
      if (doc.fields) {
        for (const [k, v] of Object.entries(doc.fields)) {
          decodedFields[k] = fromFirestoreValue(v);
        }
      }
      if (!decodedFields.updatedAt && doc.updateTime) {
        decodedFields.updatedAt = doc.updateTime;
      }
      results.push({ docId, fields: decodedFields });
    }
    return results;
  } catch {
    return [];
  } finally {
    clearTimeout(timeout);
  }
}

export async function fetchPublicCatalogForSitemap(): Promise<DynamicSitemapCatalogData> {
  const [catDocs, prodDocs] = await Promise.all([
    runFirestoreQueryForSitemap('categories', 'active', ['slug', 'active']),
    runFirestoreQueryForSitemap('products', 'published', PRODUCT_SITEMAP_SELECT_FIELDS),
  ]);

  const categorySlugs: string[] = [];
  for (const row of catDocs) {
    if (row.fields.active !== true) continue;
    const rawSlug = typeof row.fields.slug === 'string' && row.fields.slug.trim()
      ? row.fields.slug.trim()
      : row.docId;
    if (SAFE_SLUG_OR_ID_RE.test(rawSlug)) {
      categorySlugs.push(rawSlug);
    }
  }

  const products: Array<{ id: string; lastmod?: string }> = [];
  const fabricProducts: FabricProductLike[] = [];

  for (const row of prodDocs) {
    if (row.fields.published !== true) continue;
    const lastmod =
      parseOptionalIsoDate(row.fields.updatedAt) ||
      parseOptionalIsoDate(row.fields.createdAt);
    products.push({
      id: row.docId,
      ...(lastmod ? { lastmod } : {}),
    });

    const prodLike = {
      id: row.docId,
      nameEn: typeof row.fields.nameEn === 'string' ? row.fields.nameEn : '',
      productCategory:
        row.fields.productCategory === 'fabrics' || row.fields.productCategory === 'watches'
          ? row.fields.productCategory
          : undefined,
      categorySlug: typeof row.fields.categorySlug === 'string' ? row.fields.categorySlug : '',
      subcategorySlug: typeof row.fields.subcategorySlug === 'string' ? row.fields.subcategorySlug : '',
      collectionSlug: typeof row.fields.collectionSlug === 'string' ? row.fields.collectionSlug : '',
      brand: typeof row.fields.brand === 'string' ? row.fields.brand : '',
      collectionName: typeof row.fields.collectionName === 'string' ? row.fields.collectionName : '',
      fabric: typeof row.fields.fabric === 'string' ? row.fields.fabric : '',
      shirtFabric: typeof row.fields.shirtFabric === 'string' ? row.fields.shirtFabric : '',
      dupattaFabric: typeof row.fields.dupattaFabric === 'string' ? row.fields.dupattaFabric : '',
      trouserFabric: typeof row.fields.trouserFabric === 'string' ? row.fields.trouserFabric : '',
      pieceType: typeof row.fields.pieceType === 'string' ? row.fields.pieceType : '',
      season: typeof row.fields.season === 'string' ? row.fields.season : '',
      embroidery: typeof row.fields.embroidery === 'string' ? row.fields.embroidery : '',
      shortDescriptionEn:
        typeof row.fields.shortDescriptionEn === 'string' ? row.fields.shortDescriptionEn : '',
      descriptionEn: typeof row.fields.descriptionEn === 'string' ? row.fields.descriptionEn : '',
    } satisfies FabricProductLike;

    if (isFabricProduct(prodLike)) {
      fabricProducts.push(prodLike);
    }
  }

  const fabricCollectionSlugs = getAvailableFabricCollections(fabricProducts).map(
    (item) => item.meta.slug
  );

  return { categorySlugs, fabricCollectionSlugs, products };
}

export function buildSitemapEntries(params: {
  baseUrl: string;
  catalog?: DynamicSitemapCatalogData;
}): SitemapUrlEntry[] {
  const cleanBase = normalizeOriginToHttps(params.baseUrl) || CANONICAL_PRODUCTION_ORIGIN;
  const deduped = new Map<string, SitemapUrlEntry>();

  const addEntry = (routePath: string, opts: Omit<SitemapUrlEntry, 'loc'>) => {
    const normalizedPath = normalizeRoutePath(routePath);
    if (isNonIndexablePath(normalizedPath)) return;
    const fullUrl = normalizedPath === '/' ? `${cleanBase}/` : `${cleanBase}${normalizedPath}`;
    if (!fullUrl.startsWith('https://')) return;
    if (/[\s<>"']/.test(fullUrl)) return;
    if (!deduped.has(fullUrl)) {
      deduped.set(fullUrl, {
        loc: fullUrl,
        ...opts,
      });
    }
  };

  for (const route of STATIC_PUBLIC_SITEMAP_ROUTES) {
    addEntry(route.path, {
      changefreq: route.changefreq,
      priority: route.priority,
    });
  }

  if (params.catalog) {
    for (const colSlug of params.catalog.fabricCollectionSlugs || []) {
      if (!SAFE_SLUG_OR_ID_RE.test(colSlug)) continue;
      if (!FABRIC_COLLECTION_BY_SLUG.has(colSlug.toLowerCase())) continue;
      addEntry(`/fabrics/${encodeURIComponent(colSlug.toLowerCase())}`, {
        changefreq: 'daily',
        priority: '0.8',
      });
    }

    for (const slug of params.catalog.categorySlugs) {
      const lower = slug.toLowerCase();
      // 'fabrics' and 'watches' already map to canonical top-level /fabrics and /watches,
      // and known fabric collection slugs map under /fabrics/:slug
      if (lower === 'fabrics' || lower === 'watches' || FABRIC_COLLECTION_BY_SLUG.has(lower)) {
        continue;
      }
      addEntry(`/categories/${encodeURIComponent(slug)}`, {
        changefreq: 'daily',
        priority: '0.8',
      });
    }

    for (const prod of params.catalog.products) {
      if (!SAFE_SLUG_OR_ID_RE.test(prod.id)) continue;
      addEntry(`/product/${encodeURIComponent(prod.id)}`, {
        ...(prod.lastmod ? { lastmod: prod.lastmod } : {}),
        changefreq: 'weekly',
        priority: '0.8',
      });
    }
  }

  return Array.from(deduped.values());
}

export function injectFabricsRouteSeoIntoHtml(html: string, reqPath: string, baseOrigin = CANONICAL_PRODUCTION_ORIGIN): string {
  const cleanPath = normalizeRoutePath(reqPath).toLowerCase();
  let collectionSlug: string | undefined;

  if (cleanPath === '/fabrics' || cleanPath === '/categories/fabrics') {
    collectionSlug = 'fabrics';
  } else if (cleanPath.startsWith('/fabrics/')) {
    const sub = cleanPath.slice('/fabrics/'.length).split('/')[0];
    if (sub && FABRIC_COLLECTION_BY_SLUG.has(sub)) {
      collectionSlug = sub;
    } else {
      return html;
    }
  } else {
    return html;
  }

  const seo = getFabricCollectionSeo({
    collectionSlug,
    language: 'en',
    productCount: 1,
    baseOrigin,
  });

  const safeTitle = escapeHtmlAttr(seo.title);
  const safeDesc = escapeHtmlAttr(seo.description);
  const safeCanonical = escapeHtmlAttr(seo.canonicalUrl);

  let updated = html
    .replace(/<title>[\s\S]*?<\/title>/i, `<title>${safeTitle}</title>`)
    .replace(
      /<meta\s+name="description"\s+content="[^"]*"\s*\/?>/i,
      `<meta name="description" content="${safeDesc}" />`
    )
    .replace(
      /<meta\s+property="og:title"\s+content="[^"]*"\s*\/?>/i,
      `<meta property="og:title" content="${safeTitle}" />`
    )
    .replace(
      /<meta\s+property="og:description"\s+content="[^"]*"\s*\/?>/i,
      `<meta property="og:description" content="${safeDesc}" />`
    )
    .replace(
      /<meta\s+name="twitter:title"\s+content="[^"]*"\s*\/?>/i,
      `<meta name="twitter:title" content="${safeTitle}" />`
    )
    .replace(
      /<meta\s+name="twitter:description"\s+content="[^"]*"\s*\/?>/i,
      `<meta name="twitter:description" content="${safeDesc}" />`
    );

  if (/<link\s+rel="canonical"[^>]*>/i.test(updated)) {
    updated = updated.replace(
      /<link\s+rel="canonical"[^>]*>/i,
      `<link rel="canonical" href="${safeCanonical}" data-seo-route="true" />`
    );
  } else {
    updated = updated.replace(
      '</head>',
      `    <link rel="canonical" href="${safeCanonical}" data-seo-route="true" />\n  </head>`
    );
  }
  return updated;
}

export function renderSitemapXml(entries: SitemapUrlEntry[]): string {
  const urlNodes = entries
    .map((entry) => {
      const lines = [
        '  <url>',
        `    <loc>${escapeXml(entry.loc)}</loc>`,
      ];
      if (entry.lastmod) {
        lines.push(`    <lastmod>${escapeXml(entry.lastmod)}</lastmod>`);
      }
      if (entry.changefreq) {
        lines.push(`    <changefreq>${entry.changefreq}</changefreq>`);
      }
      if (entry.priority) {
        lines.push(`    <priority>${entry.priority}</priority>`);
      }
      lines.push('  </url>');
      return lines.join('\n');
    })
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urlNodes}\n</urlset>\n`;
}

export function renderRobotsTxt(baseUrl: string): string {
  const cleanBase = normalizeOriginToHttps(baseUrl) || CANONICAL_PRODUCTION_ORIGIN;
  return [
    'User-agent: *',
    'Allow: /',
    'Disallow: /admin',
    'Disallow: /account',
    'Disallow: /cart',
    'Disallow: /checkout',
    'Disallow: /wishlist',
    'Disallow: /login',
    'Disallow: /register',
    'Disallow: /api/',
    '',
    '# AI search / citation crawlers are explicitly allowed so ChatGPT,',
    '# Perplexity and Google AI Overviews can cite public pages.',
    'User-agent: OAI-SearchBot',
    'Allow: /',
    '',
    'User-agent: ChatGPT-User',
    'Allow: /',
    '',
    'User-agent: PerplexityBot',
    'Allow: /',
    '',
    'User-agent: Claude-SearchBot',
    'Allow: /',
    '',
    'User-agent: Google-Extended',
    'Allow: /',
    '',
    `Sitemap: ${cleanBase}/sitemap.xml`,
    '',
  ].join('\n');
}

export function handleRobotsTxt(req: Request, res: Response): void {
  const baseUrl = resolveCanonicalSiteBaseUrl(req);
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=3600');
  res.send(renderRobotsTxt(baseUrl));
}

export async function handleSitemapXml(req: Request, res: Response): Promise<void> {
  const baseUrl = resolveCanonicalSiteBaseUrl(req);
  const catalog = await fetchPublicCatalogForSitemap().catch(() => ({
    categorySlugs: [],
    products: [],
  }));
  const entries = buildSitemapEntries({ baseUrl, catalog });
  const xml = renderSitemapXml(entries);
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=900, s-maxage=900, stale-while-revalidate=3600');
  res.send(xml);
}
