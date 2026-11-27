import type { User } from 'firebase/auth';
import type {
  AiGeneratedDescriptions,
  AiVisualAnalysisResult,
  CategoryDoc,
  ProductImageRole,
} from '../types/nikzorah';
import type { AiProductEditUpdates } from '../components/admin/AiProductEditorPanel';

export interface VisionImageAssignment {
  index: number;
  role: ProductImageRole;
  caption?: string;
}

export interface VisionOnlyAnalysisResponse {
  configured: boolean;
  visualObservations?: AiVisualAnalysisResult;
  imageAssignments?: VisionImageAssignment[];
  suggestedTitleEn?: string;
  suggestedCategorySlug?: string;
  suggestedSubcategorySlug?: string;
  suggestedSubcategories?: string[];
  suggestedTags?: string[];
}

export interface FullProductAnalysisResponse {
  configured: boolean;
  visualObservations?: AiVisualAnalysisResult;
  extractedFields?: Record<string, any>;
  descriptions?: AiGeneratedDescriptions;
  imageAssignments?: VisionImageAssignment[];
}

export async function prepareImageForVision(file: File, maxDim = 960): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read image file'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image format'));
      img.onload = () => {
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(String(reader.result));
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', 0.82));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

function serializeCategoryHints(categories: CategoryDoc[]) {
  return categories.map((c) => ({
    slug: c.slug,
    nameEn: c.nameEn,
    subcategories: (c.subcategories || []).map((s) => s.slug),
  }));
}

async function postAuthenticatedAi<T>(
  user: User,
  endpoint: string,
  payload: Record<string, unknown>
): Promise<T> {
  const token = await user.getIdToken();
  const resp = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });

  const data = (await resp.json().catch(() => ({}))) as { error?: string };
  if (!resp.ok) {
    throw new Error(data.error || `AI request failed (${resp.status}).`);
  }
  return data as T;
}

/**
 * Vision-only image analysis service call.
 * Inspects uploaded photos for visible clothing type, embroidery, printed patterns,
 * design style, and surface appearance without making unconfirmed fabric/quality claims.
 */
export async function analyzeUploadedProductImages(params: {
  user: User;
  images: Array<{ index: number; dataUrl: string }>;
  availableCategories: CategoryDoc[];
}): Promise<VisionOnlyAnalysisResponse> {
  return postAuthenticatedAi<VisionOnlyAnalysisResponse>(
    params.user,
    '/api/ai/admin/analyze-images',
    {
      images: params.images.slice(0, 8),
      availableCategories: serializeCategoryHints(params.availableCategories),
    }
  );
}

/**
 * Full multimodal product analyzer combining uploaded product images and pasted supplier text.
 */
export async function analyzeFullProductListing(params: {
  user: User;
  supplierDetails: string;
  images: Array<{ index: number; dataUrl: string }>;
  availableCategories: CategoryDoc[];
  existingSkus: string[];
}): Promise<FullProductAnalysisResponse> {
  return postAuthenticatedAi<FullProductAnalysisResponse>(
    params.user,
    '/api/ai/admin/analyze-product',
    {
      supplierDetails: params.supplierDetails.trim(),
      images: params.images.slice(0, 8),
      availableCategories: serializeCategoryHints(params.availableCategories),
      existingSkus: params.existingSkus,
    }
  );
}

export async function regenerateProductCopyWithAi(params: {
  user: User;
  productDraft: Record<string, unknown>;
  originalSupplierDetails: string;
}): Promise<{ configured: boolean; descriptions?: AiGeneratedDescriptions }> {
  return postAuthenticatedAi(
    params.user,
    '/api/ai/admin/regenerate-descriptions',
    {
      productDraft: params.productDraft,
      originalSupplierDetails: params.originalSupplierDetails,
    }
  );
}

export async function editProductWithAiService(params: {
  user: User;
  command: string;
  productDraft: Record<string, unknown>;
  originalSupplierDetails: string;
}): Promise<{ configured: boolean; updates?: AiProductEditUpdates }> {
  return postAuthenticatedAi(
    params.user,
    '/api/ai/admin/edit-product',
    {
      command: params.command,
      productDraft: params.productDraft,
      originalSupplierDetails: params.originalSupplierDetails,
    }
  );
}
