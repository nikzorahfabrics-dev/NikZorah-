import type {
  CategoryDoc,
  CollectionDoc,
  Language,
  ProductDoc,
  SubcategoryDef,
  SubcategoryDoc,
} from '../types/nikzorah';

export function getLocalizedProductTitle(product: ProductDoc, lang: Language): string {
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
  lang: Language
): { title: string; description: string; keywords: string[] } {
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

export function getProductCardThumbUrl(product: ProductDoc): string {
  const mainOrg = product.organizedImages?.find((img) => img.role === 'Main Product Image' && img.url);
  const primaryUrl = mainOrg?.url || product.organizedImages?.[0]?.url || product.images?.[0] || '';
  if (primaryUrl) {
    const matchedMeta = product.mediaMetadata?.find(
      (m) => m.kind === 'image' && m.originalUrl === primaryUrl && m.thumbUrl
    );
    return matchedMeta?.thumbUrl || primaryUrl;
  }
  const fallbackMeta = product.mediaMetadata?.find(
    (m) => m.kind === 'image' && (m.thumbUrl || m.originalUrl)
  );
  return fallbackMeta?.thumbUrl || fallbackMeta?.originalUrl || '';
}
