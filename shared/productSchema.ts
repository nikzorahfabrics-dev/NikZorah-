export const PRODUCT_CATEGORIES = ['fabrics', 'watches'] as const;
export type ProductCategoryValue = (typeof PRODUCT_CATEGORIES)[number];

export const MAX_PRODUCT_IMAGES = 50;
export const MAX_PRODUCT_VIDEOS = 4;
export const MAX_PRODUCT_MEDIA_METADATA = MAX_PRODUCT_IMAGES + MAX_PRODUCT_VIDEOS;
export const MAX_PRODUCT_IMAGE_URL_LENGTH = 512;
export const PRODUCT_IMAGE_LIMIT_MESSAGE = 'Maximum 50 images allowed per product.';

export function isSafeProductMediaUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > MAX_PRODUCT_IMAGE_URL_LENGTH) return false;
  if (/^\s*(?:javascript|vbscript|data:text\/html)/i.test(trimmed)) return false;
  if (trimmed.startsWith('data:')) {
    // Firestore product documents must store uploaded URLs/paths rather than raw base64 payloads
    return false;
  }
  return (
    trimmed.startsWith('/') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://')
  );
}

export function isValidProductCategory(value: unknown): value is ProductCategoryValue {
  return value === 'fabrics' || value === 'watches';
}

export const PRODUCT_ALLOWED_FIELD_LIST = [
  'id',
  'code',
  'nameEn',
  'nameUr',
  'title',
  'brand',
  'collectionName',
  'productType',
  'tags',
  'features',
  'shortDescriptionEn',
  'shortDescriptionUr',
  'short_description',
  'shortDescription',
  'descriptionEn',
  'descriptionUr',
  'full_description',
  'description',
  'marketingDescriptionEn',
  'marketingDescriptionUr',
  'marketing_description',
  'productCategory',
  'category',
  'categorySlug',
  'subcategory',
  'subcategorySlug',
  'collectionSlug',
  'slug',
  'sku',
  'status',
  'fabric',
  'shirtFabric',
  'dupattaFabric',
  'trouserFabric',
  'fabricQuality',
  'fabricDetails',
  'fabricMeasurements',
  'embroidery',
  'neckDesign',
  'embroideryDetails',
  'sleevesDetails',
  'frontDesign',
  'backDesign',
  'dupattaDesign',
  'trouserDesign',
  'printDetails',
  'pieceType',
  'season',
  'printType',
  'shirtDetails',
  'trouserDetails',
  'dupattaDetails',
  'length',
  'components',
  'careInstructions',
  'watchBrand',
  'watchModel',
  'watchGender',
  'watchType',
  'movementType',
  'displayType',
  'strapMaterial',
  'dialColor',
  'caseMaterial',
  'waterResistance',
  'warranty',
  'retailPrice',
  'originalPrice',
  'salePrice',
  'price',
  'costPrice',
  'wholesalePrice',
  'resellerPrice',
  'flashSaleStart',
  'flashSaleEnd',
  'stockQuantity',
  'stock',
  'lowStockThreshold',
  'isPreOrder',
  'expectedAvailability',
  'images',
  'imageUrl',
  'organizedImages',
  'mediaMetadata',
  'videoUrl',
  'productVideos',
  'view360Frames',
  'colors',
  'variants',
  'originalSupplierDetails',
  'aiVisualAnalysis',
  'aiGeneratedDescriptions',
  'approvalStatus',
  'approvedBy',
  'approvedAt',
  'createdBy',
  'salesCount',
  'sales',
  'viewsCount',
  'views',
  'featured',
  'isNewArrival',
  'published',
  'seoTitle',
  'seoDescription',
  'seo',
  'launchAt',
  'rating',
  'reviewCount',
  'createdAt',
  'updatedAt',
] as const;

export const PRODUCT_ALLOWED_FIELDS = new Set<string>(PRODUCT_ALLOWED_FIELD_LIST);

export const PRODUCT_STRING_LIMITS: ReadonlyArray<readonly [string, number]> = [
  ['id', 128],
  ['code', 40],
  ['nameUr', 160],
  ['brand', 120],
  ['collectionName', 120],
  ['productType', 120],
  ['shortDescriptionEn', 600],
  ['shortDescriptionUr', 600],
  ['descriptionEn', 3500],
  ['descriptionUr', 3500],
  ['marketingDescriptionEn', 2500],
  ['marketingDescriptionUr', 2500],
  ['categorySlug', 80],
  ['subcategorySlug', 80],
  ['collectionSlug', 80],
  ['fabric', 120],
  ['shirtFabric', 120],
  ['dupattaFabric', 120],
  ['trouserFabric', 120],
  ['fabricQuality', 160],
  ['fabricDetails', 1000],
  ['fabricMeasurements', 400],
  ['embroidery', 240],
  ['neckDesign', 240],
  ['embroideryDetails', 500],
  ['sleevesDetails', 300],
  ['frontDesign', 350],
  ['backDesign', 350],
  ['dupattaDesign', 350],
  ['trouserDesign', 350],
  ['printDetails', 300],
  ['pieceType', 80],
  ['season', 80],
  ['printType', 80],
  ['shirtDetails', 500],
  ['trouserDetails', 500],
  ['dupattaDetails', 500],
  ['length', 120],
  ['components', 240],
  ['careInstructions', 600],
  ['watchBrand', 100],
  ['watchModel', 120],
  ['watchGender', 60],
  ['watchType', 80],
  ['movementType', 80],
  ['displayType', 80],
  ['strapMaterial', 100],
  ['dialColor', 80],
  ['caseMaterial', 100],
  ['waterResistance', 80],
  ['warranty', 160],
  ['flashSaleStart', 40],
  ['flashSaleEnd', 40],
  ['expectedAvailability', 160],
  ['videoUrl', 512],
  ['originalSupplierDetails', 5000],
  ['approvedBy', 128],
  ['approvedAt', 40],
  ['createdBy', 128],
  ['seoTitle', 120],
  ['seoDescription', 320],
];

export const PRODUCT_NUMBER_FIELDS = [
  'retailPrice',
  'originalPrice',
  'salePrice',
  'price',
  'costPrice',
  'wholesalePrice',
  'resellerPrice',
  'stockQuantity',
  'stock',
  'lowStockThreshold',
  'salesCount',
  'sales',
  'viewsCount',
  'views',
  'rating',
  'reviewCount',
] as const;

export const PRODUCT_BOOL_FIELDS = [
  'published',
  'isPreOrder',
  'featured',
  'isNewArrival',
] as const;

export const PRODUCT_MAP_FIELDS = [
  'title',
  'short_description',
  'full_description',
  'marketing_description',
  'aiVisualAnalysis',
  'aiGeneratedDescriptions',
  'seo',
] as const;

export const PRODUCT_LIST_RULES: ReadonlyArray<readonly [string, number, 'string' | 'map']> = [
  ['tags', 24, 'string'],
  ['features', 24, 'string'],
  ['images', MAX_PRODUCT_IMAGES, 'string'],
  ['organizedImages', MAX_PRODUCT_IMAGES, 'map'],
  ['mediaMetadata', MAX_PRODUCT_MEDIA_METADATA, 'map'],
  ['productVideos', MAX_PRODUCT_VIDEOS, 'string'],
  ['view360Frames', 36, 'string'],
  ['colors', 16, 'string'],
  ['variants', 24, 'string'],
];

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function sanitizeProductValue(
  value: unknown,
  options?: { preserveFieldValueSentinels?: boolean }
): unknown {
  if (
    value === undefined ||
    value === null ||
    typeof value === 'function' ||
    typeof value === 'symbol'
  ) {
    return undefined;
  }
  if (typeof value === 'string' || typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : 0;
  }
  if (Array.isArray(value)) {
    const cleaned: unknown[] = [];
    for (const item of value) {
      const nextItem = sanitizeProductValue(item, options);
      if (nextItem !== undefined) {
        cleaned.push(nextItem);
      }
    }
    return cleaned;
  }
  if (isPlainObject(value)) {
    if (options?.preserveFieldValueSentinels && '_methodName' in value) {
      return value;
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      const cleanedVal = sanitizeProductValue(v, options);
      if (cleanedVal !== undefined) {
        out[k] = cleanedVal;
      }
    }
    return out;
  }
  return options?.preserveFieldValueSentinels ? value : undefined;
}

export function sanitizeProductPayload(
  raw: Record<string, unknown>,
  options: {
    mode: 'create' | 'update';
    stripTimestamps?: boolean;
    preserveFieldValueSentinels?: boolean;
  }
): Record<string, unknown> {
  const cleaned = sanitizeProductValue(raw, {
    preserveFieldValueSentinels: options.preserveFieldValueSentinels,
  });
  const obj = isPlainObject(cleaned) ? { ...cleaned } : {};

  // Normalize friendly input aliases
  if (typeof obj.title === 'string' && obj.title.trim()) {
    const trimmedTitle = obj.title.trim();
    if (!obj.nameEn) obj.nameEn = trimmedTitle;
    obj.title = {
      en: trimmedTitle,
      ur: typeof obj.nameUr === 'string' ? obj.nameUr.trim() : '',
    };
  }
  if (typeof obj.nameEn === 'string') {
    obj.nameEn = obj.nameEn.trim();
  }
  if (typeof obj.description === 'string' && obj.description.trim()) {
    if (!obj.descriptionEn) obj.descriptionEn = obj.description.trim();
    delete obj.description;
  }
  if (typeof obj.shortDescription === 'string' && obj.shortDescription.trim()) {
    if (!obj.shortDescriptionEn) obj.shortDescriptionEn = obj.shortDescription.trim();
    delete obj.shortDescription;
  }
  if (
    typeof obj.price === 'number' &&
    Number.isFinite(obj.price) &&
    obj.retailPrice === undefined
  ) {
    obj.retailPrice = obj.price;
    delete obj.price;
  }
  if (
    typeof obj.stock === 'number' &&
    Number.isFinite(obj.stock) &&
    obj.stockQuantity === undefined
  ) {
    obj.stockQuantity = obj.stock;
    delete obj.stock;
  }
  if (typeof obj.imageUrl === 'string' && obj.imageUrl.trim()) {
    if (!obj.images || !Array.isArray(obj.images) || obj.images.length === 0) {
      obj.images = [obj.imageUrl.trim()];
    }
    delete obj.imageUrl;
  }

  // Normalize productCategory if supplied (accepts only exact 'fabrics' or 'watches' on validation)
  if ('productCategory' in obj && typeof obj.productCategory === 'string') {
    obj.productCategory = obj.productCategory.trim().toLowerCase();
  }

  // Only default `published: false` when creating a new product; never overwrite on partial updates
  if (options.mode === 'create' && obj.published === undefined) {
    obj.published = false;
  }

  // Strip wholesale/reseller pricing keys in retail-only mode and client-injected timestamps
  delete obj.wholesalePrice;
  delete obj.resellerPrice;
  if (options.stripTimestamps !== false) {
    delete obj.createdAt;
    delete obj.updatedAt;
  }

  return obj;
}

export interface ProductValidationOutcome {
  valid: boolean;
  code?: 'missing-required-field' | 'invalid-product-payload';
  failedField?: string;
  failedRule?: string;
  message?: string;
}

export function validateProductPayload(
  data: Record<string, unknown>,
  options?: {
    requireAllRequiredFields?: boolean;
    requireProductCategory?: boolean;
  }
): ProductValidationOutcome {
  const requireAll = options?.requireAllRequiredFields !== false;
  const requireCategory = options?.requireProductCategory ?? requireAll;

  for (const key of Object.keys(data)) {
    if (!PRODUCT_ALLOWED_FIELDS.has(key)) {
      return {
        valid: false,
        code: 'invalid-product-payload',
        failedField: key,
        failedRule: 'isValidProduct.keys.hasOnly',
        message: `[invalid-product-payload] Field "${key}" is not allowed in Firestore product documents.`,
      };
    }
  }

  if (requireAll) {
    const required = ['nameEn', 'published'] as const;
    for (const reqKey of required) {
      if (!(reqKey in data) || data[reqKey] === undefined || data[reqKey] === null) {
        return {
          valid: false,
          code: 'missing-required-field',
          failedField: reqKey,
          failedRule: 'isValidProduct.keys.hasAll',
          message: `[missing-required-field] Required field "${reqKey}" is missing.`,
        };
      }
    }
  }

  if (requireCategory) {
    if (!('productCategory' in data) || data.productCategory === undefined || data.productCategory === null || data.productCategory === '') {
      return {
        valid: false,
        code: 'missing-required-field',
        failedField: 'productCategory',
        failedRule: 'productCategory required for new products',
        message: '[missing-required-field] Product Category is required. Please select "Fabrics" or "Watches".',
      };
    }
  }

  if ('productCategory' in data) {
    if (!isValidProductCategory(data.productCategory)) {
      return {
        valid: false,
        code: data.productCategory === '' ? 'missing-required-field' : 'invalid-product-payload',
        failedField: 'productCategory',
        failedRule: "productCategory in ['fabrics', 'watches']",
        message: '[invalid-product-payload] Product Category must be either "fabrics" or "watches".',
      };
    }
  }

  if ('nameEn' in data) {
    if (
      typeof data.nameEn !== 'string' ||
      data.nameEn.trim().length < 2 ||
      data.nameEn.length > 160
    ) {
      return {
        valid: false,
        code: 'invalid-product-payload',
        failedField: 'nameEn',
        failedRule: 'nameEn is string && size 2..160',
        message: '[invalid-product-payload] Product Title must be between 2 and 160 characters.',
      };
    }
  }

  for (const [field, maxLen] of PRODUCT_STRING_LIMITS) {
    if (field in data) {
      const val = data[field];
      if (typeof val !== 'string' || val.length > maxLen) {
        return {
          valid: false,
          code: 'invalid-product-payload',
          failedField: field,
          failedRule: `optStr(${field}, ${maxLen})`,
          message: `[invalid-product-payload] Field "${field}" must be a string <= ${maxLen} characters.`,
        };
      }
    }
  }

  for (const field of PRODUCT_NUMBER_FIELDS) {
    if (field in data) {
      const val = data[field];
      if (typeof val !== 'number' || !Number.isFinite(val) || val < 0) {
        return {
          valid: false,
          code: 'invalid-product-payload',
          failedField: field,
          failedRule: `optNum(${field})`,
          message: `[invalid-product-payload] Field "${field}" must be a non-negative number.`,
        };
      }
    }
  }

  for (const field of PRODUCT_BOOL_FIELDS) {
    if (field in data && typeof data[field] !== 'boolean') {
      return {
        valid: false,
        code: 'invalid-product-payload',
        failedField: field,
        failedRule: `optBool(${field})`,
        message: `[invalid-product-payload] Field "${field}" must be a boolean.`,
      };
    }
  }

  if (
    'approvalStatus' in data &&
    data.approvalStatus !== 'draft' &&
    data.approvalStatus !== 'approved'
  ) {
    return {
      valid: false,
      code: 'invalid-product-payload',
      failedField: 'approvalStatus',
      failedRule: "approvalStatus in ['draft', 'approved']",
      message: '[invalid-product-payload] Field "approvalStatus" must be "draft" or "approved".',
    };
  }

  for (const field of PRODUCT_MAP_FIELDS) {
    if (field in data && !isPlainObject(data[field])) {
      return {
        valid: false,
        code: 'invalid-product-payload',
        failedField: field,
        failedRule: `${field} is map`,
        message: `[invalid-product-payload] Field "${field}" must be an object map.`,
      };
    }
  }

  for (const [field, maxSize, itemKind] of PRODUCT_LIST_RULES) {
    if (field in data) {
      const val = data[field];
      if (!Array.isArray(val) || val.length > maxSize) {
        const isImageList = field === 'images' || field === 'organizedImages';
        return {
          valid: false,
          code: 'invalid-product-payload',
          failedField: field,
          failedRule: `${field} is list && size <= ${maxSize}`,
          message: isImageList
            ? `[invalid-product-payload] ${PRODUCT_IMAGE_LIMIT_MESSAGE} ("${field}" has ${Array.isArray(val) ? val.length : 'invalid'} items).`
            : `[invalid-product-payload] Field "${field}" must be a list of at most ${maxSize} items.`,
        };
      }
      const allValid = val.every((item) =>
        itemKind === 'string' ? typeof item === 'string' : isPlainObject(item)
      );
      if (!allValid) {
        return {
          valid: false,
          code: 'invalid-product-payload',
          failedField: field,
          failedRule: `${field} items match ${itemKind}`,
          message: `[invalid-product-payload] Every item in "${field}" must be a ${itemKind}.`,
        };
      }
      if (field === 'images') {
        const badIdx = val.findIndex((u) => !isSafeProductMediaUrl(u));
        if (badIdx !== -1) {
          return {
            valid: false,
            code: 'invalid-product-payload',
            failedField: field,
            failedRule: 'images items must be valid safe URLs <= 512 chars',
            message: `[invalid-product-payload] Image URL at index ${badIdx} is invalid or exceeds ${MAX_PRODUCT_IMAGE_URL_LENGTH} characters.`,
          };
        }
      }
      if (field === 'organizedImages') {
        const badIdx = val.findIndex(
          (entry) =>
            !isPlainObject(entry) ||
            !isSafeProductMediaUrl(entry.url) ||
            typeof entry.role !== 'string' ||
            entry.role.trim().length === 0
        );
        if (badIdx !== -1) {
          return {
            valid: false,
            code: 'invalid-product-payload',
            failedField: field,
            failedRule: 'organizedImages items require safe url and role',
            message: `[invalid-product-payload] Organized image entry at index ${badIdx} must include a valid URL and role.`,
          };
        }
      }
    }
  }

  return { valid: true };
}
