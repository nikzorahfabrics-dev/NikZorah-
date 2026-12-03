import type { ProductCategoryType, ProductDoc } from '../../types/nikzorah';

export interface QualityIssue {
  id: string;
  field: string;
  message: string;
  severity: 'blocker' | 'warning';
}

export interface ProductQualityInput {
  id?: string | null;
  code?: string;
  nameEn: string;
  brand?: string;
  watchBrand?: string;
  productCategory?: ProductCategoryType | '';
  categorySlug?: string;
  descriptionEn?: string;
  shortDescriptionEn?: string;
  retailPrice?: number;
  stockQuantity?: number;
  isPreOrder?: boolean;
  images?: string[];
  productVideos?: string[];
  fabric?: string;
  shirtFabric?: string;
  dupattaFabric?: string;
  trouserFabric?: string;
  fabricDetails?: string;
}

export interface ProductQualityReport {
  blockers: QualityIssue[];
  warnings: QualityIssue[];
  canPublish: boolean;
}

export function evaluateProductQuality(
  draft: ProductQualityInput,
  existingProducts: ProductDoc[] = []
): ProductQualityReport {
  const blockers: QualityIssue[] = [];
  const warnings: QualityIssue[] = [];

  const cleanCode = (draft.code || '').trim();
  const cleanTitle = (draft.nameEn || '').trim();
  const cleanProductCategory = (draft.productCategory || '').trim();

  if (!draft.id && cleanProductCategory !== 'fabrics' && cleanProductCategory !== 'watches') {
    blockers.push({
      id: 'missing-product-category',
      field: 'Product Category',
      message: 'Please select a Product Category (Fabrics or Watches).',
      severity: 'blocker',
    });
  } else if (
    cleanProductCategory !== '' &&
    cleanProductCategory !== 'fabrics' &&
    cleanProductCategory !== 'watches'
  ) {
    blockers.push({
      id: 'invalid-product-category',
      field: 'Product Category',
      message: 'Product Category must be Fabrics or Watches.',
      severity: 'blocker',
    });
  }

  if (!cleanTitle || cleanTitle.length < 2) {
    blockers.push({
      id: 'missing-title',
      field: 'Product Title',
      message: 'Product Title is required (at least 2 characters).',
      severity: 'blocker',
    });
  }

  if (cleanCode) {
    const dupSku = existingProducts.find(
      (p) =>
        p.id !== (draft.id || undefined) &&
        (p.code || '').trim().toLowerCase() === cleanCode.toLowerCase()
    );
    if (dupSku) {
      warnings.push({
        id: 'duplicate-sku',
        field: 'SKU / Code',
        message: `SKU "${cleanCode}" also appears on "${dupSku.nameEn}".`,
        severity: 'warning',
      });
    }
  }

  if (cleanTitle) {
    const dupTitle = existingProducts.find(
      (p) =>
        p.id !== (draft.id || undefined) &&
        p.nameEn.trim().toLowerCase() === cleanTitle.toLowerCase()
    );
    if (dupTitle) {
      warnings.push({
        id: 'duplicate-listing',
        field: 'Product Title',
        message: `A listing named "${dupTitle.nameEn}" already exists in catalog.`,
        severity: 'warning',
      });
    }
  }

  return {
    blockers,
    warnings,
    canPublish: blockers.length === 0,
  };
}
