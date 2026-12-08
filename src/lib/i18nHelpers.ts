import {
  buildFabricProductSeo,
  extractFabricProductFacts,
  isFabricProduct,
} from '../../shared/fabricsSeo';
import type {
  CategoryDoc,
  CollectionDoc,
  Language,
  ProductDoc,
  SubcategoryDef,
  SubcategoryDoc,
} from '../types/nikzorah';

export function getLocalizedProductTitle(product: ProductDoc, lang: Language): string {
  const rawTitleEn = product.title?.en?.trim() || product.nameEn || '';
  if (isFabricProduct(product)) {
    const facts = extractFabricProductFacts(product);
    if (lang === 'ur') {
      return (
        product.title?.ur?.trim() ||
        product.nameUr?.trim() ||
        facts.cleanTitleEn ||
        rawTitleEn
      );
    }
    if (facts.isRawSupplierFormatted || !rawTitleEn) {
      return facts.cleanTitleEn;
    }
    return rawTitleEn || facts.cleanTitleEn;
  }

  if (lang === 'ur') {
    return (
      product.title?.ur?.trim() ||
      product.nameUr?.trim() ||
      product.title?.en?.trim() ||
      product.nameEn ||
      ''
    );
  }
  return (
    product.title?.en?.trim() ||
    product.nameEn ||
    product.title?.ur?.trim() ||
    product.nameUr?.trim() ||
    ''
  );
}

export function getLocalizedProductShortDesc(product: ProductDoc, lang: Language): string {
  if (isFabricProduct(product)) {
    const facts = extractFabricProductFacts(product);
    if (lang === 'en') {
      const explicitShort =
        product.short_description?.en?.trim() ||
        product.shortDescriptionEn?.trim() ||
        product.aiGeneratedDescriptions?.shortEn?.trim() ||
        '';
      if (!explicitShort || facts.isRawSupplierFormatted) {
        return facts.cleanShortDescriptionEn;
      }
      return explicitShort;
    }
  }

  if (lang === 'ur') {
    return (
      product.short_description?.ur?.trim() ||
      product.shortDescriptionUr?.trim() ||
      product.aiGeneratedDescriptions?.shortUr?.trim() ||
      product.short_description?.en?.trim() ||
      product.shortDescriptionEn?.trim() ||
      product.aiGeneratedDescriptions?.shortEn?.trim() ||
      ''
    );
  }
  return (
    product.short_description?.en?.trim() ||
    product.shortDescriptionEn?.trim() ||
    product.aiGeneratedDescriptions?.shortEn?.trim() ||
    product.short_description?.ur?.trim() ||
    product.shortDescriptionUr?.trim() ||
    ''
  );
}

export function getLocalizedProductFullDesc(product: ProductDoc, lang: Language): string {
  if (isFabricProduct(product)) {
    const facts = extractFabricProductFacts(product);
    if (lang === 'en') {
      const explicitFull =
        product.full_description?.en?.trim() ||
        product.descriptionEn?.trim() ||
        product.aiGeneratedDescriptions?.fullEn?.trim() ||
        '';
      if (!explicitFull || facts.isRawSupplierFormatted) {
        return facts.cleanFullDescriptionEn;
      }
      return explicitFull;
    }
  }

  if (lang === 'ur') {
    return (
      product.full_description?.ur?.trim() ||
      product.descriptionUr?.trim() ||
      product.aiGeneratedDescriptions?.fullUr?.trim() ||
      product.full_description?.en?.trim() ||
      product.descriptionEn?.trim() ||
      product.aiGeneratedDescriptions?.fullEn?.trim() ||
      ''
    );
  }
  return (
    product.full_description?.en?.trim() ||
    product.descriptionEn?.trim() ||
    product.aiGeneratedDescriptions?.fullEn?.trim() ||
    product.full_description?.ur?.trim() ||
    product.descriptionUr?.trim() ||
    ''
  );
}

export function getLocalizedProductMarketingDesc(product: ProductDoc, lang: Language): string {
  if (lang === 'ur') {
    return (
      product.marketing_description?.ur?.trim() ||
      product.marketingDescriptionUr?.trim() ||
      product.aiGeneratedDescriptions?.marketingUr?.trim() ||
      product.marketing_description?.en?.trim() ||
      product.marketingDescriptionEn?.trim() ||
      ''
    );
  }
  return (
    product.marketing_description?.en?.trim() ||
    product.marketingDescriptionEn?.trim() ||
    product.aiGeneratedDescriptions?.marketingEn?.trim() ||
    product.marketing_description?.ur?.trim() ||
    product.marketingDescriptionUr?.trim() ||
    ''
  );
}

export function getLocalizedProductSeo(
  product: ProductDoc,
  lang: Language,
  allProducts?: readonly ProductDoc[]
): { title: string; description: string; keywords: string[]; cleanTitle?: string } {
  if (isFabricProduct(product)) {
    const fabricSeo = buildFabricProductSeo(product, lang, allProducts);
    return {
      title: fabricSeo.title,
      description: fabricSeo.description,
      keywords: fabricSeo.keywords,
      cleanTitle: fabricSeo.cleanTitle,
    };
  }

  const title =
    lang === 'ur'
      ? product.seo?.titleUr?.trim() ||
        product.title?.ur?.trim() ||
        product.nameUr?.trim() ||
        product.seoTitle?.trim() ||
        product.nameEn
      : product.seo?.titleEn?.trim() ||
        product.seoTitle?.trim() ||
        product.title?.en?.trim() ||
        product.nameEn;

  const description =
    lang === 'ur'
      ? product.seo?.descriptionUr?.trim() ||
        getLocalizedProductShortDesc(product, 'ur') ||
        product.seoDescription?.trim() ||
        ''
      : product.seo?.descriptionEn?.trim() ||
        product.seoDescription?.trim() ||
        getLocalizedProductShortDesc(product, 'en') ||
        '';

  const keywords =
    lang === 'ur' && Array.isArray(product.seo?.keywordsUr) && product.seo.keywordsUr.length > 0
      ? product.seo.keywordsUr
      : Array.isArray(product.seo?.keywordsEn) && product.seo.keywordsEn.length > 0
      ? product.seo.keywordsEn
      : product.tags || [];

  return { title, description, keywords };
}

export function getLocalizedCategoryName(
  category: Pick<CategoryDoc, 'nameEn' | 'nameUr'> | undefined,
  lang: Language,
  fallback = ''
): string {
  if (!category) return fallback;
  return lang === 'ur' && category.nameUr?.trim() ? category.nameUr : category.nameEn || fallback;
}

export function getLocalizedSubcategoryName(
  sub: Pick<SubcategoryDef | SubcategoryDoc, 'nameEn' | 'nameUr'> | undefined,
  lang: Language,
  fallback = ''
): string {
  if (!sub) return fallback;
  return lang === 'ur' && sub.nameUr?.trim() ? sub.nameUr : sub.nameEn || fallback;
}

export function getLocalizedCollectionName(
  col: Pick<CollectionDoc, 'nameEn' | 'nameUr'> | undefined,
  lang: Language,
  fallback = ''
): string {
  if (!col) return fallback;
  return lang === 'ur' && col.nameUr?.trim() ? col.nameUr : col.nameEn || fallback;
}

function findMatchedMediaMeta(product: ProductDoc, targetUrl: string | undefined) {
  if (!targetUrl || !Array.isArray(product.mediaMetadata)) return undefined;
  return product.mediaMetadata.find(
    (m) =>
      m.kind === 'image' &&
      (m.originalUrl === targetUrl ||
        m.largeUrl === targetUrl ||
        m.cardUrl === targetUrl ||
        m.thumbUrl === targetUrl)
  );
}

export function getProductVariantUrl(
  product: ProductDoc,
  targetUrl: string | undefined,
  variant: 'thumb' | 'card' | 'large'
): string {
  const fallbackOriginal =
    targetUrl ||
    product.organizedImages?.find((img) => img.role === 'Main Product Image' && img.url)?.url ||
    product.organizedImages?.[0]?.url ||
    product.images?.[0] ||
    '';

  if (!fallbackOriginal) {
    const firstMeta = product.mediaMetadata?.find((m) => m.kind === 'image');
    return (
      firstMeta?.cardUrl ||
      firstMeta?.thumbUrl ||
      firstMeta?.largeUrl ||
      firstMeta?.originalUrl ||
      ''
    );
  }

  const meta = findMatchedMediaMeta(product, fallbackOriginal);
  if (!meta) return fallbackOriginal;

  if (variant === 'thumb') {
    return meta.thumbUrl || meta.cardUrl || meta.largeUrl || meta.originalUrl || fallbackOriginal;
  }
  if (variant === 'card') {
    return meta.cardUrl || meta.thumbUrl || meta.largeUrl || meta.originalUrl || fallbackOriginal;
  }
  return meta.largeUrl || meta.originalUrl || meta.cardUrl || fallbackOriginal;
}

export function getProductImageSrcSet(
  product: ProductDoc,
  targetUrl: string | undefined
): string | undefined {
  if (!targetUrl) return undefined;
  const meta = findMatchedMediaMeta(product, targetUrl);
  if (!meta) return undefined;

  const seen = new Set<string>();
  const entries: string[] = [];
  const pushEntry = (url: string | undefined, widthDescriptor: string) => {
    const clean = url?.trim();
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    entries.push(`${clean} ${widthDescriptor}`);
  };

  pushEntry(meta.thumbUrl, '300w');
  pushEntry(meta.cardUrl, '600w');
  pushEntry(meta.largeUrl, '1200w');
  pushEntry(meta.originalUrl, '1600w');

  return entries.length >= 2 ? entries.join(', ') : undefined;
}

export function getProductCardThumbUrl(product: ProductDoc): string {
  const mainOrg = product.organizedImages?.find((img) => img.role === 'Main Product Image' && img.url);
  const primaryUrl = mainOrg?.url || product.organizedImages?.[0]?.url || product.images?.[0] || '';
  if (primaryUrl) {
    const matchedMeta = findMatchedMediaMeta(product, primaryUrl);
    return matchedMeta?.cardUrl || matchedMeta?.thumbUrl || matchedMeta?.largeUrl || primaryUrl;
  }
  const fallbackMeta = product.mediaMetadata?.find(
    (m) => m.kind === 'image' && (m.cardUrl || m.thumbUrl || m.originalUrl)
  );
  return fallbackMeta?.cardUrl || fallbackMeta?.thumbUrl || fallbackMeta?.originalUrl || '';
}
