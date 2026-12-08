import { CANONICAL_SITE_ORIGIN } from '../../shared/fabricsSeo';
import type { Language } from '../types/nikzorah';

export const DEFAULT_META_DESCRIPTION_EN =
  'Shop official NikZorah Pakistani fabrics, unstitched suits, and curated wristwatches in PKR with Cash on Delivery nationwide across Pakistan.';
export const DEFAULT_META_DESCRIPTION_UR =
  'نک زورا کے ساتھ خالص پاکستانی ان سٹچڈ فیبرکس اور معیاری گھڑیاں ملک بھر میں کیش آن ڈلیوری کے ساتھ حاصل کریں۔';
export const DEFAULT_TITLE_EN = 'NikZorah — Luxury Pakistani Fabrics & Timeless Watches';
export const DEFAULT_TITLE_UR = 'نک زورا — لگژری پاکستانی فیبرکس اور معیاری گھڑیاں';
export const DEFAULT_OG_IMAGE_URL = `${CANONICAL_SITE_ORIGIN}/assets/aistudio/WhatsApp_Image_2026-11-25_at_9.44.23_PM_37d2ae27.jpeg`;

export interface RouteSeoPayload {
  title: string;
  description: string;
  canonicalUrl?: string;
  keywords?: string[];
  robots?: string;
  ogType?: 'website' | 'product';
  ogImage?: string;
  jsonLd?: Array<Record<string, unknown>>;
}

let activeOwnerToken: symbol | null = null;

function upsertMetaByName(name: string, content: string): HTMLMetaElement {
  let el = document.querySelector(`meta[name="${name}"]`) as HTMLMetaElement | null;
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute('name', name);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
  return el;
}

function upsertMetaByProperty(property: string, content: string): HTMLMetaElement {
  let el = document.querySelector(`meta[property="${property}"]`) as HTMLMetaElement | null;
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute('property', property);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
  return el;
}

function upsertCanonicalLink(href: string): void {
  let link = document.querySelector('link[rel="canonical"]') as HTMLLinkElement | null;
  if (!link) {
    link = document.createElement('link');
    link.setAttribute('rel', 'canonical');
    link.setAttribute('data-seo-route', 'true');
    document.head.appendChild(link);
  }
  link.setAttribute('href', href);
}

function replaceRouteJsonLd(schemas?: Array<Record<string, unknown>>): void {
  const existing = document.querySelectorAll('script[type="application/ld+json"][data-seo-route="true"]');
  existing.forEach((node) => node.remove());

  if (!schemas || schemas.length === 0) return;
  for (const schema of schemas) {
    const script = document.createElement('script');
    script.type = 'application/ld+json';
    script.setAttribute('data-seo-route', 'true');
    script.textContent = JSON.stringify(schema);
    document.head.appendChild(script);
  }
}

export function hasActiveRouteSeo(): boolean {
  return activeOwnerToken !== null;
}

export function applyDefaultSeoMetadata(language: Language): void {
  if (typeof document === 'undefined') return;
  const title = language === 'ur' ? DEFAULT_TITLE_UR : DEFAULT_TITLE_EN;
  const description = language === 'ur' ? DEFAULT_META_DESCRIPTION_UR : DEFAULT_META_DESCRIPTION_EN;

  document.title = title;
  upsertMetaByName('description', description);
  upsertMetaByProperty('og:type', 'website');
  upsertMetaByProperty('og:title', title);
  upsertMetaByProperty('og:description', description);
  upsertMetaByProperty('og:image', DEFAULT_OG_IMAGE_URL);
  upsertMetaByName('twitter:title', title);
  upsertMetaByName('twitter:description', description);

  const routeCanonical = document.querySelector('link[rel="canonical"][data-seo-route="true"]');
  if (routeCanonical) routeCanonical.remove();

  const routeRobots = document.querySelector('meta[name="robots"][data-seo-route="true"]');
  if (routeRobots) routeRobots.remove();

  const routeKeywords = document.querySelector('meta[name="keywords"][data-seo-route="true"]');
  if (routeKeywords) routeKeywords.remove();

  const routeOgUrl = document.querySelector('meta[property="og:url"][data-seo-route="true"]');
  if (routeOgUrl) routeOgUrl.remove();

  replaceRouteJsonLd([]);
}

export function applyRouteSeoMetadata(payload: RouteSeoPayload): symbol {
  const token = Symbol('route-seo');
  activeOwnerToken = token;

  if (typeof document === 'undefined') return token;

  document.title = payload.title;
  upsertMetaByName('description', payload.description);

  if (payload.keywords && payload.keywords.length > 0) {
    const kw = upsertMetaByName('keywords', payload.keywords.join(', '));
    kw.setAttribute('data-seo-route', 'true');
  } else {
    const kw = document.querySelector('meta[name="keywords"][data-seo-route="true"]');
    if (kw) kw.remove();
  }

  if (payload.robots) {
    const robotsEl = upsertMetaByName('robots', payload.robots);
    robotsEl.setAttribute('data-seo-route', 'true');
  } else {
    const robotsEl = document.querySelector('meta[name="robots"][data-seo-route="true"]');
    if (robotsEl) robotsEl.remove();
  }

  if (payload.canonicalUrl) {
    upsertCanonicalLink(payload.canonicalUrl);
    const ogUrl = upsertMetaByProperty('og:url', payload.canonicalUrl);
    ogUrl.setAttribute('data-seo-route', 'true');
  }

  upsertMetaByProperty('og:type', payload.ogType || 'website');
  upsertMetaByProperty('og:title', payload.title);
  upsertMetaByProperty('og:description', payload.description);
  upsertMetaByProperty('og:image', payload.ogImage || DEFAULT_OG_IMAGE_URL);
  upsertMetaByName('twitter:title', payload.title);
  upsertMetaByName('twitter:description', payload.description);

  replaceRouteJsonLd(payload.jsonLd);
  return token;
}

export function clearRouteSeoMetadata(ownerToken: symbol, language: Language): void {
  if (activeOwnerToken !== ownerToken) return;
  activeOwnerToken = null;
  applyDefaultSeoMetadata(language);
}
