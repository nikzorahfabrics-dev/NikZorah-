import type { ProductDoc } from '../../types/nikzorah';

export interface QualityIssue {
  id: string;
  field: string;
  message: string;
  severity: 'blocker' | 'warning';
}

export interface ProductQualityInput {
  id?: string | null;
  code: string;
  nameEn: string;
  brand?: string;
  watchBrand?: string;
  categorySlug: string;
  descriptionEn?: string;
  shortDescriptionEn?: string;
  retailPrice: number;
  stockQuantity: number;
  isPreOrder?: boolean;
  images: string[];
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
  existingProducts: ProductDoc[]
): ProductQualityReport {
  const blockers: QualityIssue[] = [];
  const warnings: QualityIssue[] = [];

  const cleanCode = draft.code.trim();
  const cleanTitle = draft.nameEn.trim();
  const cleanDesc = (draft.descriptionEn || '').trim();
  const cleanShort = (draft.shortDescriptionEn || '').trim();
  const cleanCat = draft.categorySlug.trim();
  const cleanBrand = (draft.brand || draft.watchBrand || '').trim();

  if (!cleanTitle || cleanTitle.length < 2) {
    blockers.push({
      id: 'missing-title',
      field: 'Product Title',
      message: 'Product Title (English) is required before publishing.',
      severity: 'blocker',
    });
  }

  if (!cleanCode || cleanCode.length < 2) {
    blockers.push({
      id: 'missing-sku',
      field: 'SKU / Code',
      message: 'A unique product SKU/Code (min 2 chars) is required.',
      severity: 'blocker',
    });
  }

  if (!draft.images || draft.images.length === 0) {
    blockers.push({
      id: 'missing-images',
      field: 'Product Images',
      message: 'Upload or link at least one product image before publishing.',
      severity: 'blocker',
    });
  }

  if (!cleanDesc && !cleanShort) {
    blockers.push({
      id: 'missing-description',
      field: 'Description',
      message: 'Provide a full or short product description before publishing.',
      severity: 'blocker',
    });
  }

  if (!(Number(draft.retailPrice) > 0)) {
    blockers.push({
      id: 'missing-price',
      field: 'Retail Price',
      message: 'Retail Price (PKR) must be greater than 0 before publishing.',
      severity: 'blocker',
    });
  }

  if (!cleanCat) {
    blockers.push({
      id: 'missing-category',
      field: 'Category',
      message: 'Select a valid product category.',
      severity: 'blocker',
    });
  }

  if (cleanCode) {
    const dupSku = existingProducts.find(
      (p) => p.id !== (draft.id || undefined) && p.code.trim().toLowerCase() === cleanCode.toLowerCase()
    );
    if (dupSku) {
      blockers.push({
        id: 'duplicate-sku',
        field: 'SKU / Code',
        message: `Duplicate SKU "${cleanCode}" already belongs to "${dupSku.nameEn}".`,
        severity: 'blocker',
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
        message: `Possible duplicate listing: "${dupTitle.nameEn}" (${dupTitle.code}) already exists in catalog.`,
        severity: 'warning',
      });
    }
  }

  if (!cleanBrand) {
    warnings.push({
      id: 'missing-brand',
      field: 'Brand',
      message: 'Brand name is missing — confirm if designer/house brand applies.',
      severity: 'warning',
    });
  }

  const isWatch = cleanCat === 'watches';
  const hasFabricSpecs = Boolean(
    (draft.fabric || '').trim() ||
      (draft.shirtFabric || '').trim() ||
      (draft.dupattaFabric || '').trim() ||
      (draft.trouserFabric || '').trim() ||
      (draft.fabricDetails || '').trim()
  );

  if (!isWatch && !hasFabricSpecs) {
    warnings.push({
      id: 'missing-fabric',
      field: 'Fabric Specifications',
      message: 'Confirmed fabric specifications are missing (never guess fabric solely from photo).',
      severity: 'warning',
    });
  }

  if (Number(draft.stockQuantity) <= 0 && !draft.isPreOrder) {
    warnings.push({
      id: 'zero-stock',
      field: 'Stock Quantity',
      message: 'Stock quantity is 0 — customers will see Out of Stock unless marked Pre-Order.',
      severity: 'warning',
    });
  }

  return {
    blockers,
    warnings,
    canPublish: blockers.length === 0,
  };
}
