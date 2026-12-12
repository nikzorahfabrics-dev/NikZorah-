import fs from 'fs';
import path from 'path';
import type { NextFunction, Request, Response as ExpressResponse } from 'express';
import {
  FABRIC_COLLECTION_BY_SLUG,
  buildAbsoluteAssetUrl,
  buildFabricProductJsonLd,
  buildFabricProductSeo,
  buildFabricsCategoryJsonLd,
  getFabricCollectionSeo,
  getFabricsFaqs,
  isFabricProduct,
  type FabricProductLike,
} from '../shared/fabricsSeo.js';
import {
  fromFirestoreValue,
  getFirestoreTargetConfig,
  getOptionalServerFirestoreAccessToken,
} from './aiProductAssistant.js';
import {
  CANONICAL_PRODUCTION_ORIGIN,
  normalizeRoutePath,
  resolveCanonicalSiteBaseUrl,
} from './seoSitemap.js';

/**
 * Server-side SEO HTML for public routes.
 *
 * The storefront is a React SPA; without this, every route serves the same
 * empty shell (homepage title/canonical, no H1, no content) to crawlers and
 * AI fetchers that do not run JavaScript. Public HTML routes are rewritten
 * to the API function on Vercel (see vercel.json), which injects per-route
 * title/meta/canonical/Open Graph tags, JSON-LD and a semantic content
 * fallback into the built index.html shell. React replaces the fallback
 * content when it mounts, so shoppers see the normal app.
 */

export interface SeoRouteMeta {
  status: number;
  title: string;
  description: string;
  canonicalUrl: string;
  h1: string;
  intro: string;
  ogType: 'website' | 'product';
  ogImage?: string;
  noindex?: boolean;
  jsonLd: Array<Record<string, unknown>>;
  bodyLinks: Array<{ href: string; label: string }>;
}

const DEFAULT_OG_IMAGE = `${CANONICAL_PRODUCTION_ORIGIN}/assets/aistudio/WhatsApp_Image_2026-11-25_at_9.44.23_PM_37d2ae27.jpeg`;

const NAV_LINKS: Array<{ href: string; label: string }> = [
  { href: '/', label: 'Home' },
  { href: '/shop', label: 'Shop all fabrics' },
  { href: '/fabrics', label: 'Fabric collections' },
  { href: '/fabrics/khaddar', label: 'Khaddar' },
  { href: '/fabrics/lawn', label: 'Lawn' },
  { href: '/fabrics/3-piece-suits', label: '3-piece suits' },
  { href: '/new-arrivals', label: 'New arrivals' },
  { href: '/sale', label: 'Sale' },
  { href: '/about', label: 'About NikZorah' },
  { href: '/faq', label: 'FAQs' },
  { href: '/contact', label: 'Contact' },
];

interface StaticSeoRoute {
  title: string;
  description: string;
  h1: string;
  intro: string;
}

const STATIC_SEO_ROUTES: Record<string, StaticSeoRoute> = {
  '/': {
    title: 'Unstitched Fabrics Online in Pakistan | NikZorah',
    description:
      'Shop unstitched fabrics online in Pakistan at NikZorah. Explore available lawn, khaddar, linen, cotton and seasonal fabric collections with clear PKR pricing.',
    h1: 'Unstitched Fabrics Online in Pakistan',
    intro:
      'NikZorah par Pakistan bhar ke liye unstitched suits aur fabrics online khareedein — lawn, khaddar, linen, cotton, dhanak aur seasonal collections, saaf PKR qeematon ke saath. Order ke liye WhatsApp: +92-306-5257564.',
  },
  '/shop': {
    title: 'Buy Unstitched Suits & Fabrics Online in Pakistan | NikZorah',
    description:
      'Browse all NikZorah unstitched suits and fabrics online in Pakistan — lawn, khaddar, dhanak, linen and velvet collections with clear PKR prices.',
    h1: 'Buy Unstitched Suits & Fabrics Online in Pakistan',
    intro:
      'Browse the full NikZorah catalog of unstitched suits and fabrics available online in Pakistan, with clear PKR pricing on every product.',
  },
  '/watches': {
    title: 'Watches Online in Pakistan | NikZorah',
    description:
      'Shop watches online in Pakistan at NikZorah with clear PKR pricing and delivery across Pakistan.',
    h1: 'Watches Online in Pakistan',
    intro: 'Browse available watches at NikZorah with clear PKR pricing.',
  },
  '/collections': {
    title: 'Fabric Collections | NikZorah',
    description:
      'Explore NikZorah fabric collections — seasonal unstitched suits in lawn, khaddar, linen, dhanak and velvet, available online in Pakistan.',
    h1: 'NikZorah Fabric Collections',
    intro:
      'Explore seasonal NikZorah collections of unstitched suits and fabrics, available online across Pakistan.',
  },
  '/new-arrivals': {
    title: 'New Arrivals — Unstitched Fabrics | NikZorah',
    description:
      'See the latest unstitched fabric arrivals at NikZorah — new lawn, khaddar, linen and seasonal suits available online in Pakistan.',
    h1: 'New Arrivals',
    intro: 'The latest unstitched suits and fabrics added to the NikZorah catalog.',
  },
  '/best-sellers': {
    title: 'Best Sellers — Unstitched Fabrics | NikZorah',
    description:
      'Shop NikZorah best-selling unstitched suits and fabrics online in Pakistan with clear PKR pricing.',
    h1: 'Best Sellers',
    intro: 'Our most popular unstitched suits and fabrics, available online across Pakistan.',
  },
  '/sale': {
    title: 'Fabric Sale — Discounted Unstitched Suits | NikZorah',
    description:
      'NikZorah fabric sale: discounted unstitched suits and seasonal collections in Pakistan. Limited stock, clear PKR prices.',
    h1: 'Fabric Sale',
    intro: 'Discounted unstitched suits and seasonal fabric collections at NikZorah, while stock lasts.',
  },
  '/about': {
    title: 'About NikZorah Fabrics — Your Style, Your Identity',
    description:
      'NikZorah Fabrics is a Pakistani fabric brand offering unstitched suits and seasonal collections. Your Style, Your Identity.',
    h1: 'About NikZorah Fabrics',
    intro:
      'NikZorah Fabrics is a Pakistani fabric brand offering unstitched suits and seasonal collections online across Pakistan. Your Style, Your Identity.',
  },
  '/contact': {
    title: 'Contact NikZorah — WhatsApp & Email',
    description:
      'Contact NikZorah Fabrics on WhatsApp +92-306-5257564 or email for orders and fabric enquiries across Pakistan.',
    h1: 'Contact NikZorah',
    intro:
      'For orders and fabric enquiries, contact NikZorah Fabrics on WhatsApp +92-306-5257564 or by email at nikzorahgroupofcompanies@gmail.com.',
  },
  '/faq': {
    title: 'FAQs — Ordering, Delivery & Returns | NikZorah',
    description:
      'Answers about ordering unstitched fabrics from NikZorah: delivery across Pakistan, payment, returns and fabric care.',
    h1: 'Frequently Asked Questions',
    intro:
      'Answers about ordering unstitched fabrics from NikZorah, including delivery across Pakistan, payment and returns.',
  },
  '/shipping-policy': {
    title: 'Shipping Policy | NikZorah',
    description: 'NikZorah shipping policy: delivery areas, timelines and charges for orders across Pakistan.',
    h1: 'Shipping Policy',
    intro: 'How NikZorah delivers orders across Pakistan, including timelines and delivery charges.',
  },
  '/return-policy': {
    title: 'Return Policy | NikZorah',
    description: 'NikZorah return and exchange policy for fabric orders in Pakistan.',
    h1: 'Return Policy',
    intro: 'NikZorah return and exchange policy for fabric orders.',
  },
  '/privacy-policy': {
    title: 'Privacy Policy | NikZorah',
    description: 'How NikZorah collects, uses and protects customer information.',
    h1: 'Privacy Policy',
    intro: 'How NikZorah collects, uses and protects customer information.',
  },
  '/cancellation-policy': {
    title: 'Cancellation Policy | NikZorah',
    description: 'NikZorah order cancellation policy for online fabric orders in Pakistan.',
    h1: 'Cancellation Policy',
    intro: 'NikZorah order cancellation policy for online orders.',
  },
  '/terms': {
    title: 'Terms & Conditions | NikZorah',
    description: 'Terms and conditions for shopping unstitched fabrics online at NikZorah.',
    h1: 'Terms & Conditions',
    intro: 'Terms and conditions for shopping at NikZorah.',
  },
};

export const PUBLIC_SEO_ROUTE_PATHS = [
  ...Object.keys(STATIC_SEO_ROUTES),
  '/fabrics',
  '/fabrics/:slug',
  '/categories/:slug',
  '/product/:id',
];

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function breadcrumbJsonLd(
  origin: string,
  items: Array<{ name: string; path: string }>
): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, idx) => ({
      '@type': 'ListItem',
      position: idx + 1,
      name: item.name,
      item: item.path === '/' ? `${origin}/` : `${origin}${item.path}`,
    })),
  };
}

function notFoundMeta(origin: string, routePath: string): SeoRouteMeta {
  return {
    status: 404,
    title: 'Page Not Found | NikZorah',
    description: 'The page you are looking for does not exist at NikZorah. Browse unstitched fabrics online in Pakistan.',
    canonicalUrl: `${origin}${routePath}`,
    h1: 'Page Not Found',
    intro: 'The page you are looking for does not exist. Browse our unstitched fabric collections instead.',
    ogType: 'website',
    noindex: true,
    jsonLd: [],
    bodyLinks: NAV_LINKS,
  };
}

function staticRouteMeta(origin: string, routePath: string): SeoRouteMeta | null {
  const route = STATIC_SEO_ROUTES[routePath];
  if (!route) return null;
  const jsonLd: Array<Record<string, unknown>> = [];
  if (routePath !== '/') {
    jsonLd.push(
      breadcrumbJsonLd(origin, [
        { name: 'Home', path: '/' },
        { name: route.h1, path: routePath },
      ])
    );
  }
  return {
    status: 200,
    title: route.title,
    description: route.description,
    canonicalUrl: routePath === '/' ? `${origin}/` : `${origin}${routePath}`,
    h1: route.h1,
    intro: route.intro,
    ogType: 'website',
    jsonLd,
    bodyLinks: NAV_LINKS,
  };
}

function fabricsRouteMeta(origin: string, slug: string | undefined): SeoRouteMeta {
  const seo = getFabricCollectionSeo({
    collectionSlug: slug || 'fabrics',
    language: 'en',
    productCount: 1,
    baseOrigin: origin,
  });
  const jsonLd = buildFabricsCategoryJsonLd({
    canonicalUrl: seo.canonicalUrl,
    title: seo.title,
    description: seo.description,
    collectionName: seo.collectionMeta?.nameEn,
    collectionSlug: seo.collectionMeta?.slug,
    products: [],
    faqs: getFabricsFaqs(
      seo.collectionMeta ? [{ meta: seo.collectionMeta, count: 1 }] : [],
      'en'
    ),
    origin,
  });
  // ItemList with zero products would be misleading in raw HTML; the client
  // re-renders full schema once catalog data loads.
  for (const schema of jsonLd) {
    if (schema['@type'] === 'CollectionPage') {
      delete schema.mainEntity;
    }
  }
  return {
    status: 200,
    title: seo.title,
    description: seo.description,
    canonicalUrl: seo.canonicalUrl,
    h1: seo.h1,
    intro: seo.intro,
    ogType: 'website',
    jsonLd,
    bodyLinks: NAV_LINKS,
  };
}

function humanizeSlug(slug: string): string {
  return slug
    .split('-')
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
const FIRESTORE_TIMEOUT_MS = 3500;

async function firestoreFetch(
  url: string,
  init?: RequestInit
): Promise<Awaited<ReturnType<typeof fetch>> | null> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  try {
    const sa = await getOptionalServerFirestoreAccessToken();
    if (sa.token) headers.Authorization = `Bearer ${sa.token}`;
  } catch {
    // Published products / active categories are publicly readable.
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FIRESTORE_TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, headers, signal: controller.signal });
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

type ProductFetchResult =
  | { kind: 'found'; product: FabricProductLike & Record<string, unknown> }
  | { kind: 'not-found' }
  | { kind: 'unavailable' };

async function fetchPublishedProduct(id: string): Promise<ProductFetchResult> {
  const target = getFirestoreTargetConfig();
  if (!target.valid || !target.restBaseUrl) return { kind: 'unavailable' };
  const resp = await firestoreFetch(
    `${target.restBaseUrl}/documents/products/${encodeURIComponent(id)}`
  );
  if (!resp) return { kind: 'unavailable' };
  // Firestore rules deny reads of missing/unpublished docs with 403.
  if (resp.status === 404 || resp.status === 403) return { kind: 'not-found' };
  if (!resp.ok) return { kind: 'unavailable' };
  try {
    const doc = (await resp.json()) as { fields?: Record<string, unknown> };
    const fields: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(doc.fields || {})) {
      fields[key] = fromFirestoreValue(value);
    }
    if (fields.published !== true) return { kind: 'not-found' };
    return {
      kind: 'found',
      product: { ...fields, id } as FabricProductLike & Record<string, unknown>,
    };
  } catch {
    return { kind: 'unavailable' };
  }
}

async function categorySlugExists(slug: string): Promise<boolean | null> {
  const target = getFirestoreTargetConfig();
  if (!target.valid || !target.restBaseUrl) return null;
  const resp = await firestoreFetch(`${target.restBaseUrl}/documents:runQuery`, {
    method: 'POST',
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId: 'categories' }],
        where: {
          compositeFilter: {
            op: 'AND',
            filters: [
              {
                fieldFilter: {
                  field: { fieldPath: 'slug' },
                  op: 'EQUAL',
                  value: { stringValue: slug },
                },
              },
              {
                fieldFilter: {
                  field: { fieldPath: 'active' },
                  op: 'EQUAL',
                  value: { booleanValue: true },
                },
              },
            ],
          },
        },
        select: { fields: [{ fieldPath: 'slug' }] },
        limit: 1,
      },
    }),
  });
  if (!resp || !resp.ok) return null;
  try {
    const rows = (await resp.json()) as Array<{ document?: unknown }>;
    return Array.isArray(rows) && rows.some((row) => row && row.document);
  } catch {
    return null;
  }
}

async function productRouteMeta(origin: string, id: string): Promise<SeoRouteMeta> {
  const routePath = `/product/${encodeURIComponent(id)}`;
  if (!SAFE_ID_RE.test(id)) return notFoundMeta(origin, routePath);
  const result = await fetchPublishedProduct(id);
  if (result.kind === 'not-found') return notFoundMeta(origin, routePath);
  const canonicalUrl = `${origin}${routePath}`;
  if (result.kind === 'unavailable') {
    // Transient catalog failure: keep the page indexable with self-canonical
    // instead of wrongly 404-ing a live product.
    return {
      status: 200,
      title: 'Unstitched Fabric | NikZorah',
      description:
        'Shop this unstitched fabric online in Pakistan at NikZorah with clear PKR pricing and delivery across Pakistan.',
      canonicalUrl,
      h1: 'Unstitched Fabric',
      intro: 'Shop unstitched fabrics online in Pakistan at NikZorah.',
      ogType: 'product',
      jsonLd: [],
      bodyLinks: NAV_LINKS,
    };
  }
  const product = result.product;
  const effectivePrice =
    typeof product.salePrice === 'number' && product.salePrice > 0
      ? product.salePrice
      : typeof product.retailPrice === 'number'
        ? product.retailPrice
        : 0;
  const imageList = (Array.isArray(product.images) ? product.images : [])
    .map((img) => (typeof img === 'string' ? buildAbsoluteAssetUrl(img, origin) : ''))
    .filter(Boolean);

  if (isFabricProduct(product)) {
    const seo = buildFabricProductSeo(product, 'en');
    return {
      status: 200,
      title: seo.title,
      description: seo.description,
      canonicalUrl,
      h1: seo.cleanTitle,
      intro: seo.description,
      ogType: 'product',
      ogImage: imageList[0],
      jsonLd:
        effectivePrice > 0
          ? buildFabricProductJsonLd({
              product,
              canonicalUrl,
              effectivePrice,
              seoDescription: seo.description,
              cleanTitle: seo.cleanTitle,
              origin,
            })
          : [],
      bodyLinks: NAV_LINKS,
    };
  }

  const name =
    (typeof product.nameEn === 'string' && product.nameEn.trim()) || 'NikZorah Product';
  const description =
    (typeof product.shortDescriptionEn === 'string' && product.shortDescriptionEn.trim()) ||
    `Buy ${name} online in Pakistan at NikZorah with clear PKR pricing.`;
  const jsonLd: Array<Record<string, unknown>> = [];
  if (effectivePrice > 0) {
    jsonLd.push({
      '@context': 'https://schema.org',
      '@type': 'Product',
      name,
      description,
      sku: typeof product.code === 'string' && product.code ? product.code : id,
      brand: { '@type': 'Brand', name: 'NikZorah' },
      ...(imageList.length > 0 ? { image: imageList } : {}),
      offers: {
        '@type': 'Offer',
        url: canonicalUrl,
        priceCurrency: 'PKR',
        price: String(Math.round(effectivePrice)),
        availability:
          typeof product.stockQuantity === 'number' && product.stockQuantity <= 0
            ? 'https://schema.org/OutOfStock'
            : 'https://schema.org/InStock',
        itemCondition: 'https://schema.org/NewCondition',
        seller: { '@type': 'Organization', name: 'NikZorah' },
      },
    });
  }
  jsonLd.push(
    breadcrumbJsonLd(origin, [
      { name: 'Home', path: '/' },
      { name: 'Shop', path: '/shop' },
      { name, path: routePath },
    ])
  );
  return {
    status: 200,
    title: `${name} | NikZorah`,
    description: description.slice(0, 300),
    canonicalUrl,
    h1: name,
    intro: description,
    ogType: 'product',
    ogImage: imageList[0],
    jsonLd,
    bodyLinks: NAV_LINKS,
  };
}

async function categoryRouteMeta(origin: string, slug: string): Promise<SeoRouteMeta> {
  const lower = slug.toLowerCase();
  if (lower === 'fabrics') return fabricsRouteMeta(origin, undefined);
  if (FABRIC_COLLECTION_BY_SLUG.has(lower)) return fabricsRouteMeta(origin, lower);
  if (lower === 'watches') return staticRouteMeta(origin, '/watches') as SeoRouteMeta;
  const routePath = `/categories/${encodeURIComponent(slug)}`;
  if (!SAFE_ID_RE.test(slug)) return notFoundMeta(origin, routePath);
  const exists = await categorySlugExists(slug);
  if (exists === false) return notFoundMeta(origin, routePath);
  const name = humanizeSlug(slug);
  return {
    status: 200,
    title: `${name} Online in Pakistan | NikZorah`,
    description: `Shop ${name.toLowerCase()} online in Pakistan at NikZorah with clear PKR pricing and delivery across Pakistan.`,
    canonicalUrl: `${origin}${routePath}`,
    h1: `${name} Online in Pakistan`,
    intro: `Browse ${name.toLowerCase()} available online in Pakistan at NikZorah.`,
    ogType: 'website',
    jsonLd: [
      breadcrumbJsonLd(origin, [
        { name: 'Home', path: '/' },
        { name: 'Shop', path: '/shop' },
        { name, path: routePath },
      ]),
    ],
    bodyLinks: NAV_LINKS,
  };
}

export async function resolveSeoRouteMeta(
  origin: string,
  rawPath: string
): Promise<SeoRouteMeta> {
  const routePath = normalizeRoutePath(rawPath);
  const lower = routePath.toLowerCase();

  const staticMeta = staticRouteMeta(origin, lower);
  if (staticMeta) return staticMeta;
  if (lower === '/fabrics') return fabricsRouteMeta(origin, undefined);
  if (lower.startsWith('/fabrics/')) {
    const slug = lower.slice('/fabrics/'.length).split('/')[0];
    if (slug && FABRIC_COLLECTION_BY_SLUG.has(slug) && lower === `/fabrics/${slug}`) {
      return fabricsRouteMeta(origin, slug);
    }
    return notFoundMeta(origin, routePath);
  }
  if (lower.startsWith('/categories/')) {
    const slug = routePath.slice('/categories/'.length).split('/')[0];
    if (slug && lower === `/categories/${slug.toLowerCase()}`) {
      return categoryRouteMeta(origin, slug);
    }
    return notFoundMeta(origin, routePath);
  }
  if (lower.startsWith('/product/')) {
    const id = routePath.slice('/product/'.length).split('/')[0];
    if (id && routePath === `/product/${id}`) {
      return productRouteMeta(origin, decodeURIComponent(id));
    }
    return notFoundMeta(origin, routePath);
  }
  return notFoundMeta(origin, routePath);
}

function replaceMeta(html: string, pattern: RegExp, replacement: string): string {
  if (pattern.test(html)) return html.replace(pattern, replacement);
  return html.replace('</head>', `    ${replacement}\n  </head>`);
}

export function injectSeoIntoHtml(html: string, meta: SeoRouteMeta): string {
  const title = escapeHtml(meta.title);
  const description = escapeHtml(meta.description);
  const canonical = escapeHtml(meta.canonicalUrl);
  const ogImage = escapeHtml(meta.ogImage || DEFAULT_OG_IMAGE);

  let updated = html.replace(/ipt>(?=\s*<\/head>)/, '');
  updated = replaceMeta(updated, /<title>[\s\S]*?<\/title>/i, `<title>${title}</title>`);
  updated = replaceMeta(
    updated,
    /<meta\s+name="description"[^>]*>/i,
    `<meta name="description" content="${description}" />`
  );
  updated = replaceMeta(
    updated,
    /<link\s+rel="canonical"[^>]*>/i,
    `<link rel="canonical" href="${canonical}" data-seo-route="true" />`
  );
  updated = replaceMeta(
    updated,
    /<meta\s+property="og:type"[^>]*>/i,
    `<meta property="og:type" content="${meta.ogType}" />`
  );
  updated = replaceMeta(
    updated,
    /<meta\s+property="og:url"[^>]*>/i,
    `<meta property="og:url" content="${canonical}" data-seo-route="true" />`
  );
  updated = replaceMeta(
    updated,
    /<meta\s+property="og:title"[^>]*>/i,
    `<meta property="og:title" content="${title}" />`
  );
  updated = replaceMeta(
    updated,
    /<meta\s+property="og:description"[^>]*>/i,
    `<meta property="og:description" content="${description}" />`
  );
  updated = replaceMeta(
    updated,
    /<meta\s+property="og:image"[^>]*>/i,
    `<meta property="og:image" content="${ogImage}" />`
  );
  updated = replaceMeta(
    updated,
    /<meta\s+name="twitter:title"[^>]*>/i,
    `<meta name="twitter:title" content="${title}" />`
  );
  updated = replaceMeta(
    updated,
    /<meta\s+name="twitter:description"[^>]*>/i,
    `<meta name="twitter:description" content="${description}" />`
  );
  updated = replaceMeta(
    updated,
    /<meta\s+name="twitter:image"[^>]*>/i,
    `<meta name="twitter:image" content="${ogImage}" />`
  );
  if (meta.noindex) {
    updated = replaceMeta(
      updated,
      /<meta\s+name="robots"[^>]*>/i,
      '<meta name="robots" content="noindex, follow" />'
    );
  }

  if (meta.jsonLd.length > 0) {
    const scripts = meta.jsonLd
      .map(
        (schema) =>
          `    <script type="application/ld+json" data-seo-route="true">${JSON.stringify(schema).replace(/</g, '\\u003c')}</script>`
      )
      .join('\n');
    updated = updated.replace('</head>', `${scripts}\n  </head>`);
  }

  const links = meta.bodyLinks
    .map((link) => `<li><a href="${escapeHtml(link.href)}">${escapeHtml(link.label)}</a></li>`)
    .join('');
  const fallback = `<div id="root"><main><h1>${escapeHtml(meta.h1)}</h1><p>${escapeHtml(meta.intro)}</p><nav aria-label="NikZorah"><ul>${links}</ul></nav></main></div>`;
  if (/<div id="root">\s*<\/div>/.test(updated)) {
    updated = updated.replace(/<div id="root">\s*<\/div>/, fallback);
  }
  return updated;
}

let cachedShell: string | null = null;

async function loadIndexShell(origin: string): Promise<string | null> {
  if (cachedShell) return cachedShell;
  const candidates = [
    path.join(process.cwd(), 'dist', 'index.html'),
    path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', 'dist', 'index.html'),
    '/var/task/dist/index.html',
  ];
  for (const candidate of candidates) {
    try {
      const html = fs.readFileSync(candidate, 'utf8');
      if (html.includes('id="root"')) {
        cachedShell = html;
        return html;
      }
    } catch {
      // try next candidate
    }
  }
  if (process.env.VERCEL) {
    try {
      const resp = await fetch(`${origin}/index.html`);
      if (resp.ok) {
        const html = await resp.text();
        if (html.includes('id="root"')) {
          cachedShell = html;
          return html;
        }
      }
    } catch {
      // fall through
    }
  }
  return null;
}

export async function handleSeoHtml(
  req: Request,
  res: ExpressResponse,
  next: NextFunction
): Promise<void> {
  try {
    const origin = resolveCanonicalSiteBaseUrl(req);
    const shell = await loadIndexShell(origin);
    if (!shell) {
      // Local dev without a build: let Vite serve the SPA as before.
      next();
      return;
    }
    const meta = await resolveSeoRouteMeta(origin, req.path);
    res.status(meta.status);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader(
      'Cache-Control',
      meta.status === 200
        ? 'public, max-age=0, s-maxage=300, stale-while-revalidate=86400'
        : 'public, max-age=0, s-maxage=60'
    );
    res.send(injectSeoIntoHtml(shell, meta));
  } catch (err) {
    console.error('[SEO HTML Error]', err instanceof Error ? err.message : err);
    next(err);
  }
}

export function renderLlmsTxt(origin = CANONICAL_PRODUCTION_ORIGIN): string {
  const base = origin.replace(/\/+$/, '');
  return [
    '# NikZorah',
    '',
    '> NikZorah is a Pakistani online fabric store selling unstitched suits and',
    '> fabrics (lawn, khaddar, linen, cotton, dhanak, velvet, silk and seasonal',
    '> collections) with PKR pricing and delivery across Pakistan.',
    '> Contact: WhatsApp +92-306-5257564, email nikzorahgroupofcompanies@gmail.com.',
    '',
    '## Shop',
    `- [All fabrics](${base}/fabrics): fabric categories`,
    `- [Shop](${base}/shop): all products`,
    `- [New arrivals](${base}/new-arrivals)`,
    `- [Sale](${base}/sale)`,
    '',
    '## Help',
    `- [FAQ](${base}/faq)`,
    `- [Shipping policy](${base}/shipping-policy)`,
    `- [Return policy](${base}/return-policy)`,
    `- [Contact](${base}/contact)`,
    '',
  ].join('\n');
}

export function handleLlmsTxt(req: Request, res: ExpressResponse): void {
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=3600');
  res.send(renderLlmsTxt(resolveCanonicalSiteBaseUrl(req)));
}
