import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Sparkles,
  Upload,
  Film,
  Eye,
  Save,
  CheckCircle2,
  AlertTriangle,
  Trash2,
  RefreshCw,
  Edit3,
  Loader2,
  ShieldAlert,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowDown,
  Wand2,
  Plus,
  Image as ImageIcon,
  FileWarning,
  RotateCcw,
  XCircle,
} from 'lucide-react';
import { collection, limit, onSnapshot, orderBy, query, where } from 'firebase/firestore';
import { useApp } from '../../contexts/AppContext';
import { db, formatFirestoreErrorMessage } from '../../lib/firebase';
import { saveInventoryProduct } from '../../lib/firestore';
import {
  allocateImageBatchSlots,
  appendProductImageSafely,
  formatProductImageCounter,
  moveProductImage,
  normalizeOrderedProductImages,
  removeProductImage,
  setCoverProductImage,
  updateProductImageRole,
} from '../../lib/productMediaManager';
import {
  MAX_PRODUCT_IMAGES,
  MAX_PRODUCT_MEDIA_METADATA,
  MAX_PRODUCT_VIDEOS,
  PRODUCT_IMAGE_LIMIT_MESSAGE,
  isValidProductCategory,
} from '../../../shared/productSchema';
import { PRIMARY_ADMIN_EMAIL } from '../../../shared/businessPolicy';
import { DEFAULT_CATEGORIES, DEFAULT_COLLECTIONS } from '../../i18n/translations';
import { SafeImage } from '../SafeImage';
import { evaluateProductQuality } from './ProductQualityChecker';
import { ProductPreviewModal } from './ProductPreviewModal';
import { AiProductEditorPanel, type AiProductEditUpdates } from './AiProductEditorPanel';
import {
  cancelAiProductJob,
  getAiProductJobStatus,
  regenerateProductCopyWithAi,
  retryAiProductJob,
  startAiProductBackgroundJob,
  type FullProductAnalysisResponse,
} from '../../services/aiProductVisionService';
import {
  UPLOAD_CONCURRENCY_IMAGES,
  UPLOAD_CONCURRENCY_VIDEOS,
  UploadCancelledError,
  cleanupOrphanedProductMedia,
  createImageVisionDataUrlFromUrl,
  processAndUploadProductImage,
  processAndUploadProductVideo,
  recordPerformanceMetric,
  runConcurrentQueue,
  validateMediaFile,
} from '../../services/mediaUploadOptimizer';
import type {
  AiGeneratedDescriptions,
  AiProductJobDoc,
  AiProductJobStatus,
  AiVisualAnalysisResult,
  CategoryDoc,
  OrganizedProductImage,
  ProductCategoryType,
  ProductDoc,
  ProductImageRole,
  ProductMediaMetadataItem,
} from '../../types/nikzorah';

const IMAGE_ROLES: ProductImageRole[] = [
  'Main Product Image',
  'Front View',
  'Back View',
  'Shirt Details',
  'Embroidery Close-up',
  'Dupatta',
  'Trouser',
  'Model Wearing',
  'Other Images',
];

const FIVE_STAGE_LABELS = [
  'Preparing Media & Input',
  'Analyzing Product Images',
  'Reading Supplier Details',
  'Generating Product Information',
  'Preparing Product Preview',
] as const;

interface WorkingMediaItem extends OrganizedProductImage {
  id: string;
  fileName: string;
  largeUrl?: string;
  cardUrl?: string;
  thumbUrl?: string;
  hash?: string;
  width?: number;
  height?: number;
  sizeBytes?: number;
  largeSizeBytes?: number;
  cardSizeBytes?: number;
  thumbSizeBytes?: number;
  originalSizeBytes?: number;
  optimizedSizeBytes?: number;
  savedPercent?: number;
  uploadMs?: number;
  mimeType?: string;
  aiDataUrl?: string;
}

interface WorkingVideoItem {
  id: string;
  url: string;
  thumbUrl?: string;
  hash?: string;
  sizeBytes?: number;
  uploadMs?: number;
  mimeType?: string;
  fileName: string;
  aiVideoDataUrl?: string;
  keyframes: string[];
}

interface UploadQueueItem {
  id: string;
  file: File;
  name: string;
  kind: 'image' | 'video';
  progress: number;
  compressionProgress?: number;
  bytesTransferred: number;
  totalBytes: number;
  originalSizeBytes?: number;
  optimizedSizeBytes?: number;
  savedPercent?: number;
  speedBytesPerSec?: number;
  status: 'waiting' | 'compressing' | 'uploading' | 'processing' | 'completed' | 'failed';
  deduplicated?: boolean;
  errorMessage?: string;
  localPreviewUrl?: string;
  abortController?: AbortController;
}

function formatUploadSpeed(bytesPerSec?: number): string {
  if (!bytesPerSec || bytesPerSec <= 0) return '';
  if (bytesPerSec >= 1024 * 1024) {
    return `${(bytesPerSec / (1024 * 1024)).toFixed(2)} MB/s`;
  }
  return `${Math.max(1, Math.round(bytesPerSec / 1024))} KB/s`;
}

function formatByteLabel(bytes?: number): string {
  if (!bytes || bytes <= 0) return '0 KB';
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

const panelCls =
  'rounded-2xl bg-white dark:bg-[#161B22] border border-[#E5E7EB] dark:border-white/10';
const inputCls =
  'w-full px-3 py-2 text-xs rounded-lg border border-[#E5E7EB] dark:border-white/10 bg-white dark:bg-[#0D1117] text-[#1E242B] dark:text-white focus:outline-none focus:border-[#6366F1]';

function emptyForm(defaultCollectionSlug = '') {
  return {
    code: '',
    nameEn: '',
    nameUr: '',
    brand: '',
    collectionName: '',
    collectionSlug: defaultCollectionSlug,
    season: '',
    productCategory: '' as ProductCategoryType | '',
    categorySlug: '',
    subcategorySlug: '',
    productType: '',
    pieceType: '',
    tagsText: '',
    featuresText: '',
    colorsText: '',
    variantsText: '',
    // Supplier-confirmed fabric specs
    fabric: '',
    shirtFabric: '',
    dupattaFabric: '',
    trouserFabric: '',
    fabricQuality: '',
    fabricDetails: '',
    fabricMeasurements: '',
    components: '',
    careInstructions: '',
    // Design specs
    neckDesign: '',
    embroideryDetails: '',
    sleevesDetails: '',
    frontDesign: '',
    backDesign: '',
    dupattaDesign: '',
    trouserDesign: '',
    // Commercial (blank unless supplied)
    retailPrice: '',
    salePrice: '',
    stockQuantity: '',
    lowStockThreshold: '5',
    isPreOrder: false,
    featured: false,
    isNewArrival: true,
    // Bilingual copy
    shortDescriptionEn: '',
    shortDescriptionUr: '',
    descriptionEn: '',
    descriptionUr: '',
    marketingDescriptionEn: '',
    marketingDescriptionUr: '',
    seoTitleEn: '',
    seoTitleUr: '',
    seoDescriptionEn: '',
    seoDescriptionUr: '',
    seoKeywordsEn: '',
    seoKeywordsUr: '',
  };
}

function displayOrNotProvided(val?: string | number | null): string {
  if (val === null || val === undefined) return 'Not Provided';
  const s = String(val).trim();
  return s.length > 0 ? s : 'Not Provided';
}

export const AiProductAssistantTab: React.FC<{
  allProducts: ProductDoc[];
  allCategories: CategoryDoc[];
  geminiConfigured: boolean;
  editingProduct?: ProductDoc | null;
  onClearEditingProduct?: () => void;
  onProductSaved?: () => void;
  onAudit: (action: string, targetPath: string, summary: string) => void;
}> = ({
  allProducts,
  allCategories,
  geminiConfigured,
  editingProduct = null,
  onClearEditingProduct,
  onProductSaved,
  onAudit,
}) => {
  const { user, staffRole, isSuperAdmin, language, categories, collections, showToast, hasStaffPermission } = useApp();

  const catOptions = useMemo(() => {
    if (allCategories.length > 0) return allCategories;
    if (categories.length > 0) return categories;
    return DEFAULT_CATEGORIES;
  }, [allCategories, categories]);

  const colOptions = useMemo(
    () => (collections.length > 0 ? collections : DEFAULT_COLLECTIONS),
    [collections]
  );

  const [stage, setStage] = useState<'intake' | 'review'>('intake');
  const [editingProductId, setEditingProductId] = useState<string | null>(null);
  const [productTitle, setProductTitle] = useState('');
  const [productDescription, setProductDescription] = useState('');
  const [mediaItems, setMediaItems] = useState<WorkingMediaItem[]>([]);
  const [videoItems, setVideoItems] = useState<WorkingVideoItem[]>([]);
  const [uploadQueue, setUploadQueue] = useState<UploadQueueItem[]>([]);
  const [isDraggingMedia, setIsDraggingMedia] = useState(false);
  const [mediaLimitError, setMediaLimitError] = useState<string | null>(null);

  const mediaItemsRef = useRef<WorkingMediaItem[]>(mediaItems);
  const videoItemsRef = useRef<WorkingVideoItem[]>(videoItems);
  const uploadQueueRef = useRef<UploadQueueItem[]>(uploadQueue);
  mediaItemsRef.current = mediaItems;
  videoItemsRef.current = videoItems;
  uploadQueueRef.current = uploadQueue;

  const [analyzingAi, setAnalyzingAi] = useState(false);
  const [aiStatusStep, setAiStatusStep] = useState('');
  const [aiStageIndex, setAiStageIndex] = useState(0);
  const [activeJobId, setActiveJobId] = useState<string | null>(() => {
    try {
      return localStorage.getItem('nz_active_ai_job_id');
    } catch {
      return null;
    }
  });
  const [activeJobStatus, setActiveJobStatus] = useState<AiProductJobStatus | null>(null);
  const [resumedJobDoc, setResumedJobDoc] = useState<AiProductJobDoc | null>(null);
  const [aiCacheHit, setAiCacheHit] = useState(false);
  const [aiErrorBanner, setAiErrorBanner] = useState<string | null>(null);
  const [saveErrorBanner, setSaveErrorBanner] = useState<string | null>(null);
  const [categoryError, setCategoryError] = useState<string | null>(null);
  const [retailPriceError, setRetailPriceError] = useState<string | null>(null);
  const [regeneratingDesc, setRegeneratingDesc] = useState(false);
  const [savingProduct, setSavingProduct] = useState(false);

  const [inlineEditing, setInlineEditing] = useState(false);
  const [showOptionalDetails, setShowOptionalDetails] = useState(false);
  const [previewLang, setPreviewLang] = useState<'en' | 'ur'>(language === 'ur' ? 'ur' : 'en');
  const [previewModalOpen, setPreviewModalOpen] = useState(false);
  const [showAiEditor, setShowAiEditor] = useState(false);

  const buildCombinedAdminInput = (title = productTitle, desc = productDescription): string => {
    const t = title.trim();
    const d = desc.trim();
    return [t ? `Product Title: ${t}` : '', d].filter(Boolean).join('\n\n');
  };

  const [visualAnalysis, setVisualAnalysis] = useState<AiVisualAnalysisResult | null>(null);
  const [aiDescriptionsSnapshot, setAiDescriptionsSnapshot] =
    useState<AiGeneratedDescriptions | null>(null);
  const [suggestedSubcategories, setSuggestedSubcategories] = useState<string[]>([]);

  const mediaInputRef = useRef<HTMLInputElement | null>(null);
  const replacePhotoInputRef = useRef<HTMLInputElement | null>(null);
  const replaceVideoInputRef = useRef<HTMLInputElement | null>(null);
  const [replacingPhotoId, setReplacingPhotoId] = useState<string | null>(null);
  const [replacingVideoId, setReplacingVideoId] = useState<string | null>(null);
  const blobUrlsRef = useRef<Set<string>>(new Set());

  const registerBlobUrl = (file: File): string => {
    const url = URL.createObjectURL(file);
    blobUrlsRef.current.add(url);
    return url;
  };

  const revokeBlobUrl = (url?: string) => {
    if (!url || !url.startsWith('blob:')) return;
    if (blobUrlsRef.current.has(url)) {
      URL.revokeObjectURL(url);
      blobUrlsRef.current.delete(url);
    }
  };

  useEffect(() => {
    return () => {
      blobUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
      blobUrlsRef.current.clear();
    };
  }, []);

  const [form, setForm] = useState(() => emptyForm(colOptions[0]?.slug || ''));
  const draftRestoredRef = useRef<string | null>(null);

  // Restore saved intake media & 2-field draft across page refreshes
  useEffect(() => {
    if (!user || editingProduct) return;
    const draftKey = `nz_intake_draft_${user.uid}`;
    if (draftRestoredRef.current === draftKey) return;
    draftRestoredRef.current = draftKey;
    try {
      const raw = localStorage.getItem(draftKey);
      if (!raw) return;
      const parsed = JSON.parse(raw) as {
        productTitle?: string;
        productDescription?: string;
        productCategory?: ProductCategoryType | '';
        supplierDetails?: string;
        retailPrice?: string;
        mediaItems?: WorkingMediaItem[];
        videoItems?: WorkingVideoItem[];
      };
      if (typeof parsed.productTitle === 'string' && !productTitle) {
        setProductTitle(parsed.productTitle);
      }
      if (isValidProductCategory(parsed.productCategory)) {
        const restoredCategory = parsed.productCategory;
        setForm((prev) => ({
          ...prev,
          productCategory: prev.productCategory || restoredCategory,
          categorySlug: prev.categorySlug || restoredCategory,
        }));
      }
      if (
        typeof parsed.retailPrice === 'string' &&
        parsed.retailPrice.trim() !== '' &&
        /^\d+(\.\d+)?$/.test(parsed.retailPrice.replace(/,/g, '').trim()) &&
        Number(parsed.retailPrice.replace(/,/g, '').trim()) > 0
      ) {
        setForm((prev) => ({
          ...prev,
          retailPrice: prev.retailPrice || parsed.retailPrice || '',
        }));
      }
      if (typeof parsed.productDescription === 'string' && !productDescription) {
        setProductDescription(parsed.productDescription);
      } else if (typeof parsed.supplierDetails === 'string' && !productDescription) {
        setProductDescription(parsed.supplierDetails);
      }
      if (Array.isArray(parsed.mediaItems) && parsed.mediaItems.length > 0 && mediaItems.length === 0) {
        setMediaItems(
          normalizeOrderedProductImages(
            parsed.mediaItems.filter((m) => Boolean(m && m.url)).slice(0, MAX_PRODUCT_IMAGES)
          )
        );
      }
      if (Array.isArray(parsed.videoItems) && parsed.videoItems.length > 0 && videoItems.length === 0) {
        setVideoItems(
          parsed.videoItems
            .filter((v) => Boolean(v && v.url))
            .map((v) => ({ ...v, keyframes: Array.isArray(v.keyframes) ? v.keyframes : [] }))
        );
      }
    } catch {
      // Ignore corrupt local draft
    }
  }, [user, editingProduct]);

  // Persist intake media URLs & input cleanly to localStorage so refresh retains uploaded files
  useEffect(() => {
    if (!user || editingProduct || editingProductId || stage !== 'intake') return;
    const draftKey = `nz_intake_draft_${user.uid}`;
    try {
      if (
        mediaItems.length === 0 &&
        videoItems.length === 0 &&
        !productTitle.trim() &&
        !productDescription.trim() &&
        !form.productCategory &&
        !form.retailPrice
      ) {
        localStorage.removeItem(draftKey);
        return;
      }
      const slimMedia = mediaItems.map(({ aiDataUrl: _omit, ...rest }) => rest);
      const slimVideos = videoItems.map(({ aiVideoDataUrl: _omitVid, keyframes: _omitKf, ...rest }) => ({
        ...rest,
        keyframes: [],
      }));
      localStorage.setItem(
        draftKey,
        JSON.stringify({
          productTitle,
          productDescription,
          productCategory: form.productCategory,
          retailPrice: form.retailPrice,
          mediaItems: slimMedia,
          videoItems: slimVideos,
        })
      );
    } catch {
      // Non-fatal if storage quota full
    }
  }, [user, editingProduct, editingProductId, stage, productTitle, productDescription, form.productCategory, form.retailPrice, mediaItems, videoItems]);

  // Sync external editingProduct prop (from Catalog "Edit") into Review workspace
  useEffect(() => {
    if (!editingProduct) return;
    setEditingProductId(editingProduct.id);
    setProductTitle(editingProduct.title?.en || editingProduct.nameEn || '');
    setProductDescription(
      editingProduct.full_description?.en ||
        editingProduct.descriptionEn ||
        editingProduct.originalSupplierDetails ||
        ''
    );
    setVisualAnalysis(editingProduct.aiVisualAnalysis || null);
    setAiDescriptionsSnapshot(editingProduct.aiGeneratedDescriptions || null);
    setAiErrorBanner(null);

    const metaByUrl = new Map(
      (editingProduct.mediaMetadata || []).map((m) => [m.originalUrl, m])
    );

    const existingImages: WorkingMediaItem[] =
      editingProduct.organizedImages && editingProduct.organizedImages.length > 0
        ? editingProduct.organizedImages.map((img, i) => {
            const meta = metaByUrl.get(img.url);
            return {
              id: meta?.id || `existing-img-${i}-${Date.now()}`,
              fileName: `Photo ${i + 1}`,
              url: img.url,
              largeUrl: meta?.largeUrl,
              cardUrl: meta?.cardUrl,
              thumbUrl: meta?.thumbUrl || img.thumbUrl,
              hash: meta?.hash,
              width: meta?.width,
              height: meta?.height,
              sizeBytes: meta?.sizeBytes,
              largeSizeBytes: meta?.largeSizeBytes,
              cardSizeBytes: meta?.cardSizeBytes,
              thumbSizeBytes: meta?.thumbSizeBytes,
              originalSizeBytes: meta?.originalSizeBytes,
              optimizedSizeBytes: meta?.optimizedSizeBytes,
              savedPercent: meta?.savedPercent,
              role: img.role,
              caption: img.caption || '',
            };
          })
        : (editingProduct.images || []).map((url, i) => {
            const meta = metaByUrl.get(url);
            return {
              id: meta?.id || `existing-img-${i}-${Date.now()}`,
              fileName: `Photo ${i + 1}`,
              url,
              largeUrl: meta?.largeUrl,
              cardUrl: meta?.cardUrl,
              thumbUrl: meta?.thumbUrl,
              hash: meta?.hash,
              width: meta?.width,
              height: meta?.height,
              sizeBytes: meta?.sizeBytes,
              largeSizeBytes: meta?.largeSizeBytes,
              cardSizeBytes: meta?.cardSizeBytes,
              thumbSizeBytes: meta?.thumbSizeBytes,
              originalSizeBytes: meta?.originalSizeBytes,
              optimizedSizeBytes: meta?.optimizedSizeBytes,
              savedPercent: meta?.savedPercent,
              role: i === 0 ? 'Main Product Image' : 'Other Images',
              caption: '',
            };
          });
    setMediaItems(normalizeOrderedProductImages(existingImages.slice(0, MAX_PRODUCT_IMAGES)));
    setMediaLimitError(null);

    const vids =
      editingProduct.productVideos && editingProduct.productVideos.length > 0
        ? editingProduct.productVideos
        : editingProduct.videoUrl
        ? [editingProduct.videoUrl]
        : [];
    setVideoItems(
      vids.map((url, i) => {
        const meta = metaByUrl.get(url);
        return {
          id: meta?.id || `existing-vid-${i}-${Date.now()}`,
          url,
          thumbUrl: meta?.thumbUrl,
          hash: meta?.hash,
          sizeBytes: meta?.sizeBytes,
          fileName: `Product Video ${i + 1}`,
          keyframes: meta?.keyframes || [],
        };
      })
    );

    setSaveErrorBanner(null);
    setCategoryError(null);
    setRetailPriceError(null);
    setForm({
      code: editingProduct.code || '',
      nameEn: editingProduct.title?.en || editingProduct.nameEn || '',
      nameUr: editingProduct.title?.ur || editingProduct.nameUr || '',
      brand: editingProduct.brand || editingProduct.watchBrand || '',
      collectionName: editingProduct.collectionName || '',
      collectionSlug: editingProduct.collectionSlug || '',
      season: editingProduct.season || '',
      productCategory: isValidProductCategory(editingProduct.productCategory)
        ? editingProduct.productCategory
        : '',
      categorySlug: editingProduct.categorySlug || '',
      subcategorySlug: editingProduct.subcategorySlug || '',
      productType: editingProduct.productType || '',
      pieceType: editingProduct.pieceType || '',
      tagsText: (Array.isArray(editingProduct.tags) ? editingProduct.tags : []).join(', '),
      featuresText: (Array.isArray(editingProduct.features) ? editingProduct.features : []).join('\n'),
      colorsText: (Array.isArray(editingProduct.colors) ? editingProduct.colors : []).join(', '),
      variantsText: (Array.isArray(editingProduct.variants) ? editingProduct.variants : []).join(', '),
      fabric: editingProduct.fabric || '',
      shirtFabric: editingProduct.shirtFabric || '',
      dupattaFabric: editingProduct.dupattaFabric || '',
      trouserFabric: editingProduct.trouserFabric || '',
      fabricQuality: editingProduct.fabricQuality || '',
      fabricDetails: editingProduct.fabricDetails || '',
      fabricMeasurements: editingProduct.fabricMeasurements || '',
      components: editingProduct.components || '',
      careInstructions: editingProduct.careInstructions || '',
      neckDesign: editingProduct.neckDesign || '',
      embroideryDetails: editingProduct.embroideryDetails || editingProduct.embroidery || '',
      sleevesDetails: editingProduct.sleevesDetails || '',
      frontDesign: editingProduct.frontDesign || '',
      backDesign: editingProduct.backDesign || '',
      dupattaDesign: editingProduct.dupattaDesign || '',
      trouserDesign: editingProduct.trouserDesign || '',
      retailPrice:
        typeof editingProduct.retailPrice === 'number' && editingProduct.retailPrice > 0
          ? String(editingProduct.retailPrice)
          : '',
      salePrice:
        typeof editingProduct.salePrice === 'number' && editingProduct.salePrice > 0
          ? String(editingProduct.salePrice)
          : '',
      stockQuantity:
        typeof editingProduct.stockQuantity === 'number' ? String(editingProduct.stockQuantity) : '',
      lowStockThreshold: String(editingProduct.lowStockThreshold ?? 5),
      isPreOrder: Boolean(editingProduct.isPreOrder),
      featured: Boolean(editingProduct.featured),
      isNewArrival: Boolean(editingProduct.isNewArrival),
      shortDescriptionEn: editingProduct.short_description?.en || editingProduct.shortDescriptionEn || '',
      shortDescriptionUr: editingProduct.short_description?.ur || editingProduct.shortDescriptionUr || '',
      descriptionEn: editingProduct.full_description?.en || editingProduct.descriptionEn || '',
      descriptionUr: editingProduct.full_description?.ur || editingProduct.descriptionUr || '',
      marketingDescriptionEn:
        editingProduct.marketing_description?.en || editingProduct.marketingDescriptionEn || '',
      marketingDescriptionUr:
        editingProduct.marketing_description?.ur || editingProduct.marketingDescriptionUr || '',
      seoTitleEn: editingProduct.seo?.titleEn || editingProduct.seoTitle || '',
      seoTitleUr: editingProduct.seo?.titleUr || '',
      seoDescriptionEn: editingProduct.seo?.descriptionEn || editingProduct.seoDescription || '',
      seoDescriptionUr: editingProduct.seo?.descriptionUr || '',
      seoKeywordsEn: (Array.isArray(editingProduct.seo?.keywordsEn)
        ? editingProduct.seo.keywordsEn
        : Array.isArray(editingProduct.tags)
        ? editingProduct.tags
        : []
      ).join(', '),
      seoKeywordsUr: (Array.isArray(editingProduct.seo?.keywordsUr) ? editingProduct.seo.keywordsUr : []).join(', '),
    });
    setInlineEditing(true);
    setStage('review');
  }, [editingProduct, catOptions]);

  const selectedCatObj = catOptions.find((c) => c.slug === form.categorySlug);
  const activeSubOptions = selectedCatObj?.subcategories || [];

  const parsedTags = useMemo(
    () =>
      form.tagsText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 24),
    [form.tagsText]
  );

  const parsedFeatures = useMemo(
    () =>
      form.featuresText
        .split(/\r?\n/)
        .map((s) => s.replace(/^[-*•]\s*/, '').trim())
        .filter(Boolean)
        .slice(0, 24),
    [form.featuresText]
  );

  const parsedColors = useMemo(
    () =>
      form.colorsText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 16),
    [form.colorsText]
  );

  const parsedVariants = useMemo(
    () =>
      form.variantsText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 24),
    [form.variantsText]
  );

  const orderedMediaItems = useMemo(
    () => normalizeOrderedProductImages(mediaItems),
    [mediaItems]
  );

  const activeQueuedImagesCount = useMemo(
    () =>
      uploadQueue.filter(
        (q) =>
          q.kind === 'image' &&
          (q.status === 'waiting' ||
            q.status === 'compressing' ||
            q.status === 'uploading' ||
            q.status === 'processing')
      ).length,
    [uploadQueue]
  );

  const totalImagesIncludingQueue = orderedMediaItems.length + activeQueuedImagesCount;
  const isImageSelectionDisabled = totalImagesIncludingQueue >= MAX_PRODUCT_IMAGES;
  const isAtMaxProductImages = orderedMediaItems.length >= MAX_PRODUCT_IMAGES;

  const qualityReport = useMemo(
    () =>
      evaluateProductQuality(
        {
          id: editingProductId,
          code: form.code,
          nameEn: form.nameEn,
          brand: form.brand,
          productCategory: form.productCategory,
          categorySlug: form.categorySlug,
          descriptionEn: form.descriptionEn,
          shortDescriptionEn: form.shortDescriptionEn,
          retailPrice: form.retailPrice.trim() !== '' ? Number(form.retailPrice) || 0 : undefined,
          stockQuantity: form.stockQuantity.trim() !== '' ? Number(form.stockQuantity) || 0 : undefined,
          isPreOrder: form.isPreOrder,
          images: orderedMediaItems.map((m) => m.url),
          fabric: form.fabric,
          shirtFabric: form.shirtFabric,
          dupattaFabric: form.dupattaFabric,
          trouserFabric: form.trouserFabric,
          fabricDetails: form.fabricDetails,
        },
        allProducts
      ),
    [editingProductId, form, orderedMediaItems, allProducts]
  );

  const applyFullAiResponse = (
    data: FullProductAnalysisResponse,
    showSuccessToast = true
  ) => {
    if (data.visualObservations) {
      setVisualAnalysis(data.visualObservations);
    }
    setAiCacheHit(Boolean(data.cacheHit));

    const ext = (data.extractedFields || {}) as Record<string, any>;
    const desc = (data.descriptions || {}) as AiGeneratedDescriptions;
    const seo = data.seo || {};
    setAiDescriptionsSnapshot(desc);

    if (Array.isArray(ext.subcategorySuggestions)) {
      setSuggestedSubcategories(ext.subcategorySuggestions.map(String));
    }

    const detectedCategorySlug = catOptions.some((c) => c.slug === ext.categorySlug)
      ? String(ext.categorySlug)
      : form.categorySlug;

    const matchedCollection = colOptions.find(
      (c) =>
        ext.collectionName &&
        (c.nameEn.toLowerCase().includes(String(ext.collectionName).toLowerCase()) ||
          String(ext.collectionName).toLowerCase().includes(c.nameEn.toLowerCase()))
    );

    const fallbackTitle = productTitle.trim();
    const fallbackDesc = productDescription.trim();

    setSaveErrorBanner(null);
    setForm((prev) => ({
      ...prev,
      code: ext.sku || prev.code,
      nameEn: ext.titleEn || fallbackTitle || prev.nameEn,
      nameUr: ext.titleUr || prev.nameUr,
      brand: ext.brand || prev.brand,
      collectionName: ext.collectionName || prev.collectionName,
      collectionSlug: matchedCollection?.slug || prev.collectionSlug,
      season: ext.season || prev.season,
      categorySlug: detectedCategorySlug,
      subcategorySlug: ext.subcategorySlug || prev.subcategorySlug,
      productType: ext.productType || prev.productType,
      pieceType: ext.pieceType || prev.pieceType,
      tagsText:
        Array.isArray(ext.tags) && ext.tags.length > 0 ? ext.tags.join(', ') : prev.tagsText,
      featuresText:
        Array.isArray(ext.features) && ext.features.length > 0
          ? ext.features.map(String).join('\n')
          : prev.featuresText,
      colorsText:
        Array.isArray(ext.colors) && ext.colors.length > 0
          ? ext.colors.join(', ')
          : prev.colorsText,
      variantsText:
        Array.isArray(ext.variants) && ext.variants.length > 0
          ? ext.variants.join(', ')
          : prev.variantsText,
      fabric: ext.fabric || prev.fabric,
      shirtFabric: ext.shirtFabric || prev.shirtFabric,
      dupattaFabric: ext.dupattaFabric || prev.dupattaFabric,
      trouserFabric: ext.trouserFabric || prev.trouserFabric,
      fabricQuality: ext.fabricQuality || prev.fabricQuality,
      fabricDetails: ext.fabricDetails || prev.fabricDetails,
      fabricMeasurements: ext.fabricMeasurements || prev.fabricMeasurements,
      components: ext.components || prev.components,
      careInstructions: ext.careInstructions || prev.careInstructions,
      neckDesign: ext.neckDesign || prev.neckDesign,
      embroideryDetails: ext.embroideryDetails || prev.embroideryDetails,
      sleevesDetails: ext.sleevesDetails || prev.sleevesDetails,
      frontDesign: ext.frontDesign || prev.frontDesign,
      backDesign: ext.backDesign || prev.backDesign,
      dupattaDesign: ext.dupattaDesign || prev.dupattaDesign,
      trouserDesign: ext.trouserDesign || prev.trouserDesign,
      retailPrice:
        prev.retailPrice ||
        (typeof ext.retailPrice === 'number' && ext.retailPrice > 0
          ? String(ext.retailPrice)
          : ''),
      salePrice:
        typeof ext.discountPrice === 'number' && ext.discountPrice > 0
          ? String(ext.discountPrice)
          : prev.salePrice,
      stockQuantity:
        typeof ext.stockQuantity === 'number' && ext.stockQuantity >= 0
          ? String(ext.stockQuantity)
          : prev.stockQuantity,
      shortDescriptionEn: desc.shortEn || prev.shortDescriptionEn,
      shortDescriptionUr: desc.shortUr || prev.shortDescriptionUr,
      descriptionEn: desc.fullEn || fallbackDesc || prev.descriptionEn,
      descriptionUr: desc.fullUr || prev.descriptionUr,
      marketingDescriptionEn: desc.marketingEn || prev.marketingDescriptionEn,
      marketingDescriptionUr: desc.marketingUr || prev.marketingDescriptionUr,
      seoTitleEn: seo.titleEn || ext.titleEn || fallbackTitle || prev.seoTitleEn,
      seoTitleUr: seo.titleUr || ext.titleUr || prev.seoTitleUr,
      seoDescriptionEn: seo.descriptionEn || desc.shortEn || prev.seoDescriptionEn,
      seoDescriptionUr: seo.descriptionUr || desc.shortUr || prev.seoDescriptionUr,
      seoKeywordsEn:
        Array.isArray(seo.keywordsEn) && seo.keywordsEn.length > 0
          ? seo.keywordsEn.join(', ')
          : prev.seoKeywordsEn,
      seoKeywordsUr:
        Array.isArray(seo.keywordsUr) && seo.keywordsUr.length > 0
          ? seo.keywordsUr.join(', ')
          : prev.seoKeywordsUr,
    }));

    if (Array.isArray(data.imageAssignments) && data.imageAssignments.length > 0) {
      const assignmentMap = new Map<number, { role: ProductImageRole; caption?: string }>();
      for (const a of data.imageAssignments) {
        if (typeof a.index === 'number' && IMAGE_ROLES.includes(a.role)) {
          assignmentMap.set(a.index, { role: a.role, caption: a.caption });
        }
      }
      setMediaItems((prev) =>
        prev.map((m, idx) => {
          const assigned = assignmentMap.get(idx);
          if (!assigned) return m;
          return {
            ...m,
            role: assigned.role,
            caption: assigned.caption || m.caption || '',
          };
        })
      );
    }

    setInlineEditing(false);
    setStage('review');
    if (showSuccessToast) {
      showToast(
        data.cacheHit
          ? 'Loaded cached AI product listing. Preview, save, or publish below.'
          : 'AI prepared your bilingual (English & Urdu) product listing. Preview, save, or publish below.',
        'success'
      );
    }
  };

  // Subscribe to persistent Firestore background AI jobs so browser refresh / tab switches preserve work
  useEffect(() => {
    if (!user || editingProduct) return;
    const q = query(
      collection(db, 'aiProductJobs'),
      where('createdBy', '==', user.uid),
      orderBy('updatedAt', 'desc'),
      limit(3)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const docs = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<AiProductJobDoc, 'id'>),
        }));
        const latest = docs[0];
        if (!latest) return;

        // Show recovery banner if user refreshed while an active or recent completed job exists
        if (!analyzingAi && !activeJobId && stage === 'intake' && mediaItems.length === 0) {
          if (
            ['Queued', 'Processing', 'Analyzing', 'Generating'].includes(latest.status) ||
            (latest.status === 'Completed' && latest.supplierDetails !== undefined)
          ) {
            setResumedJobDoc(latest);
          }
        }
      },
      () => {}
    );
    return () => unsub();
  }, [user, editingProduct, analyzingAi, activeJobId, stage, mediaItems.length]);

  // Poll active background job until completion, showing live progressive stages
  useEffect(() => {
    if (!user || !activeJobId || !analyzingAi) return;
    let cancelled = false;
    let consecutiveFailures = 0;
    const startedAt = Date.now();

    const timer = window.setInterval(async () => {
      if (cancelled) return;
      try {
        const statusRes = await getAiProductJobStatus(user, activeJobId);
        if (cancelled) return;
        consecutiveFailures = 0;

        setActiveJobStatus(statusRes.status);
        setAiStageIndex(statusRes.stageIndex);
        setAiStatusStep(statusRes.stageLabel);

        // Progressively populate partial visual & parsed fields as stages complete
        if (statusRes.partial?.visionResult) {
          setVisualAnalysis(statusRes.partial.visionResult);
        }

        if (statusRes.status === 'Completed' && statusRes.result) {
          window.clearInterval(timer);
          setAnalyzingAi(false);
          setAiStatusStep('');
          setActiveJobId(null);
          try {
            localStorage.removeItem('nz_active_ai_job_id');
          } catch {}
          void recordPerformanceMetric({
            metricType: 'ai_job',
            durationMs: statusRes.durationMs || Date.now() - startedAt,
            cacheHit: Boolean(statusRes.cacheHit),
            success: true,
            actorUid: user.uid,
          });
          applyFullAiResponse(statusRes.result, true);
        } else if (statusRes.status === 'Failed' || statusRes.status === 'Cancelled') {
          window.clearInterval(timer);
          setAnalyzingAi(false);
          setAiStatusStep('');
          if (statusRes.status === 'Failed') {
            const errMsg =
              statusRes.errorMessage ||
              'AI service is temporarily unavailable. Your product data is preserved (محفوظ).';
            setAiErrorBanner(errMsg);
            showToast(errMsg, 'error');
            void recordPerformanceMetric({
              metricType: 'ai_job',
              durationMs: statusRes.durationMs || Date.now() - startedAt,
              success: false,
              errorCode: statusRes.errorCode || 'AI_JOB_FAILED',
              errorMessage: errMsg,
              actorUid: user.uid,
            });
          } else {
            showToast('AI job cancelled.', 'info');
          }
        }
      } catch (err) {
        consecutiveFailures += 1;
        const status = (err as { status?: number })?.status;
        if (status === 404 || status === 401 || status === 403 || consecutiveFailures >= 5) {
          window.clearInterval(timer);
          setAnalyzingAi(false);
          setAiStatusStep('');
          setActiveJobId(null);
          try {
            localStorage.removeItem('nz_active_ai_job_id');
          } catch {}
          setAiErrorBanner(
            status === 404
              ? 'Previous AI job session expired. Your uploaded media & supplier details are preserved — click Generate with AI to continue.'
              : err instanceof Error
              ? err.message
              : 'AI job status check stopped due to connection errors.'
          );
        }
      }
    }, 1100);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [user, activeJobId, analyzingAi]);

  const sessionUploadedUrlsRef = useRef<Set<string>>(new Set());

  const trackSessionUploadedUrls = (urls: Array<string | undefined>) => {
    for (const u of urls) {
      if (u && u.trim()) sessionUploadedUrlsRef.current.add(u);
    }
  };

  const cleanupRemovedSessionMedia = (item: Pick<WorkingMediaItem, 'id' | 'url' | 'largeUrl' | 'cardUrl' | 'thumbUrl'>) => {
    if (!user) return;
    const candidates = [item.url, item.largeUrl, item.cardUrl, item.thumbUrl].filter(
      (u): u is string => Boolean(u && sessionUploadedUrlsRef.current.has(u))
    );
    if (candidates.length === 0) return;
    const stillUsedElsewhere = new Set<string>();
    for (const p of allProducts) {
      (p.images || []).forEach((u) => u && stillUsedElsewhere.add(u));
      (p.mediaMetadata || []).forEach((m) => {
        if (m.originalUrl) stillUsedElsewhere.add(m.originalUrl);
        if (m.largeUrl) stillUsedElsewhere.add(m.largeUrl);
        if (m.cardUrl) stillUsedElsewhere.add(m.cardUrl);
        if (m.thumbUrl) stillUsedElsewhere.add(m.thumbUrl);
      });
    }
    const unreferenced = candidates.filter((u) => !stillUsedElsewhere.has(u));
    if (unreferenced.length > 0) {
      unreferenced.forEach((u) => sessionUploadedUrlsRef.current.delete(u));
      void cleanupOrphanedProductMedia(user, unreferenced);
    }
  };

  const uploadSingleImageTask = async (qItem: UploadQueueItem, isFirstInBatch: boolean) => {
    const controller = qItem.abortController || new AbortController();
    setUploadQueue((prev) =>
      prev.map((q) =>
        q.id === qItem.id
          ? {
              ...q,
              status: 'compressing',
              compressionProgress: 0,
              originalSizeBytes: qItem.file.size,
              abortController: controller,
              errorMessage: undefined,
            }
          : q
      )
    );

    try {
      const hasExistingImages = mediaItemsRef.current.length > 0;
      const uploaded = await processAndUploadProductImage(qItem.file, {
        id: qItem.id,
        role: !hasExistingImages && isFirstInBatch ? 'Main Product Image' : 'Other Images',
        actorUid: user?.uid,
        signal: controller.signal,
        onThumbReady: (localThumbUrl) => {
          setUploadQueue((prev) =>
            prev.map((q) => {
              if (q.id !== qItem.id) return q;
              revokeBlobUrl(q.localPreviewUrl);
              return { ...q, localPreviewUrl: localThumbUrl };
            })
          );
        },
        onCompressionProgress: (pct) => {
          setUploadQueue((prev) =>
            prev.map((q) =>
              q.id === qItem.id ? { ...q, compressionProgress: pct } : q
            )
          );
        },
        onStageChange: (nextStage) => {
          setUploadQueue((prev) =>
            prev.map((q) =>
              q.id === qItem.id && q.status !== 'completed' && q.status !== 'failed'
                ? { ...q, status: nextStage }
                : q
            )
          );
        },
        onProgress: (transferred, total, pct, speed) => {
          setUploadQueue((prev) =>
            prev.map((q) =>
              q.id === qItem.id
                ? {
                    ...q,
                    bytesTransferred: transferred,
                    totalBytes: total,
                    progress: pct,
                    speedBytesPerSec: speed,
                  }
                : q
            )
          );
        },
      });

      trackSessionUploadedUrls([
        uploaded.originalUrl,
        uploaded.largeUrl,
        uploaded.cardUrl,
        uploaded.thumbUrl,
      ]);

      setUploadQueue((prev) =>
        prev.map((q) => {
          if (q.id !== qItem.id) return q;
          if (uploaded.thumbUrl) {
            revokeBlobUrl(q.localPreviewUrl);
          }
          return {
            ...q,
            status: 'completed',
            progress: 100,
            compressionProgress: 100,
            bytesTransferred: uploaded.sizeBytes,
            totalBytes: uploaded.sizeBytes,
            originalSizeBytes: uploaded.originalSizeBytes,
            optimizedSizeBytes: uploaded.optimizedSizeBytes,
            savedPercent: uploaded.savedPercent,
            deduplicated: uploaded.deduplicated,
            localPreviewUrl: uploaded.thumbUrl || q.localPreviewUrl,
            abortController: undefined,
          };
        })
      );

      setMediaItems((prev) => {
        const result = appendProductImageSafely(
          prev,
          {
            id: qItem.id,
            fileName: qItem.name,
            url: uploaded.originalUrl,
            largeUrl: uploaded.largeUrl,
            cardUrl: uploaded.cardUrl,
            thumbUrl: uploaded.thumbUrl,
            hash: uploaded.hash,
            width: uploaded.width,
            height: uploaded.height,
            sizeBytes: uploaded.sizeBytes,
            largeSizeBytes: uploaded.largeSizeBytes,
            cardSizeBytes: uploaded.cardSizeBytes,
            thumbSizeBytes: uploaded.thumbSizeBytes,
            originalSizeBytes: uploaded.originalSizeBytes,
            optimizedSizeBytes: uploaded.optimizedSizeBytes,
            savedPercent: uploaded.savedPercent,
            uploadMs: uploaded.uploadMs,
            mimeType: uploaded.mimeType,
            role:
              !prev.some((m) => m.role === 'Main Product Image') && (isFirstInBatch || prev.length === 0)
                ? ('Main Product Image' as ProductImageRole)
                : ('Other Images' as ProductImageRole),
            caption: '',
            aiDataUrl: uploaded.visionDataUrl,
          },
          MAX_PRODUCT_IMAGES
        );
        if (result.duplicated) {
          showToast(`Duplicate "${qItem.name}" reused existing uploaded photo.`, 'info');
          return prev;
        }
        if (result.limitReached) {
          setMediaLimitError(PRODUCT_IMAGE_LIMIT_MESSAGE);
          showToast(PRODUCT_IMAGE_LIMIT_MESSAGE, 'error');
          return prev;
        }
        return result.items;
      });
    } catch (err) {
      if (err instanceof UploadCancelledError) {
        setUploadQueue((prev) => prev.filter((q) => q.id !== qItem.id));
        showToast(`Cancelled upload "${qItem.name}".`, 'info');
        return;
      }
      const msg = err instanceof Error ? err.message : 'Upload failed. Please try again.';
      setUploadQueue((prev) =>
        prev.map((q) =>
          q.id === qItem.id
            ? { ...q, status: 'failed', errorMessage: msg, abortController: undefined }
            : q
        )
      );
      showToast(`"${qItem.name}": ${msg}`, 'error');
    }
  };

  const uploadSingleVideoTask = async (qItem: UploadQueueItem) => {
    const controller = qItem.abortController || new AbortController();
    setUploadQueue((prev) =>
      prev.map((q) =>
        q.id === qItem.id
          ? { ...q, status: 'uploading', abortController: controller, errorMessage: undefined }
          : q
      )
    );

    try {
      const uploaded = await processAndUploadProductVideo(qItem.file, {
        id: qItem.id,
        actorUid: user?.uid,
        signal: controller.signal,
        onStageChange: (nextStage) => {
          setUploadQueue((prev) =>
            prev.map((q) =>
              q.id === qItem.id && q.status !== 'completed' && q.status !== 'failed'
                ? { ...q, status: nextStage }
                : q
            )
          );
        },
        onProgress: (transferred, total, pct, speed) => {
          setUploadQueue((prev) =>
            prev.map((q) =>
              q.id === qItem.id
                ? {
                    ...q,
                    bytesTransferred: transferred,
                    totalBytes: total,
                    progress: pct,
                    speedBytesPerSec: speed,
                  }
                : q
            )
          );
        },
      });

      setUploadQueue((prev) =>
        prev.map((q) =>
          q.id === qItem.id
            ? {
                ...q,
                status: 'completed',
                progress: 100,
                bytesTransferred: uploaded.sizeBytes,
                totalBytes: uploaded.sizeBytes,
                deduplicated: uploaded.deduplicated,
                localPreviewUrl: uploaded.thumbUrl || q.localPreviewUrl,
                abortController: undefined,
              }
            : q
        )
      );

      setVideoItems((prev) => {
        if (prev.some((v) => v.hash && v.hash === uploaded.hash)) {
          showToast(`Duplicate "${qItem.name}" reused existing uploaded video.`, 'info');
          return prev;
        }
        return [
          ...prev,
          {
            id: qItem.id,
            url: uploaded.originalUrl,
            thumbUrl: uploaded.thumbUrl,
            hash: uploaded.hash,
            sizeBytes: uploaded.sizeBytes,
            uploadMs: uploaded.uploadMs,
            mimeType: uploaded.mimeType,
            fileName: qItem.name,
            aiVideoDataUrl: uploaded.videoDataUrl,
            keyframes: uploaded.keyframes,
          },
        ].slice(0, 4);
      });
    } catch (err) {
      if (err instanceof UploadCancelledError) {
        setUploadQueue((prev) => prev.filter((q) => q.id !== qItem.id));
        showToast(`Cancelled upload "${qItem.name}".`, 'info');
        return;
      }
      const msg = err instanceof Error ? err.message : 'Upload failed. Please try again.';
      setUploadQueue((prev) =>
        prev.map((q) =>
          q.id === qItem.id
            ? { ...q, status: 'failed', errorMessage: msg, abortController: undefined }
            : q
        )
      );
      showToast(`"${qItem.name}": ${msg}`, 'error');
    }
  };

  const handleCancelQueueItem = (id: string) => {
    const target = uploadQueue.find((q) => q.id === id);
    if (!target) return;
    if (target.abortController) {
      target.abortController.abort();
    } else {
      revokeBlobUrl(target.localPreviewUrl);
      setUploadQueue((prev) => prev.filter((q) => q.id !== id));
    }
  };

  const handleSetMainImage = (targetId: string) => {
    setMediaItems((prev) => setCoverProductImage(prev, targetId));
  };

  const handleMoveMediaItem = (targetId: string, direction: 'prev' | 'next') => {
    setMediaItems((prev) => moveProductImage(prev, targetId, direction));
  };

  const handleChangeMediaRole = (targetId: string, nextRole: ProductImageRole) => {
    setMediaItems((prev) => updateProductImageRole(prev, targetId, nextRole));
  };

  const handleRemoveMediaItem = (targetId: string) => {
    const target = mediaItemsRef.current.find((item) => item.id === targetId);
    if (target) {
      cleanupRemovedSessionMedia(target);
    }
    setMediaLimitError(null);
    setMediaItems((prev) => removeProductImage(prev, targetId));
  };

  const handleRetryQueueItem = async (id: string) => {
    const target = uploadQueueRef.current.find((q) => q.id === id);
    if (!target) return;
    if (target.kind === 'image') {
      const currentOccupied =
        mediaItemsRef.current.length +
        uploadQueueRef.current.filter(
          (q) =>
            q.id !== id &&
            q.kind === 'image' &&
            (q.status === 'waiting' ||
              q.status === 'compressing' ||
              q.status === 'uploading' ||
              q.status === 'processing')
        ).length;
      if (currentOccupied >= MAX_PRODUCT_IMAGES) {
        setMediaLimitError(PRODUCT_IMAGE_LIMIT_MESSAGE);
        showToast(PRODUCT_IMAGE_LIMIT_MESSAGE, 'error');
        return;
      }
    }
    const nextController = new AbortController();
    const retryItem: UploadQueueItem = {
      ...target,
      status: 'waiting',
      progress: 0,
      bytesTransferred: 0,
      speedBytesPerSec: 0,
      errorMessage: undefined,
      abortController: nextController,
    };
    setUploadQueue((prev) => prev.map((q) => (q.id === id ? retryItem : q)));
    if (retryItem.kind === 'image') {
      await uploadSingleImageTask(retryItem, mediaItemsRef.current.length === 0);
    } else {
      await uploadSingleVideoTask(retryItem);
    }
  };

  const handleRetryAllFailed = async () => {
    const failedItems = uploadQueueRef.current.filter((q) => q.status === 'failed');
    if (failedItems.length === 0) return;
    for (const item of failedItems) {
      await handleRetryQueueItem(item.id);
    }
  };

  const processIncomingFiles = async (rawFiles: File[]) => {
    if (rawFiles.length === 0) return;

    const candidateImages: File[] = [];
    const candidateVideos: File[] = [];
    const errors: string[] = [];

    for (const file of rawFiles) {
      const check = validateMediaFile(file);
      if (check.error) {
        errors.push(check.error);
      } else if (check.kind === 'image') {
        candidateImages.push(file);
      } else if (check.kind === 'video') {
        candidateVideos.push(file);
      }
    }

    const activeImgQueueCount = uploadQueueRef.current.filter(
      (q) =>
        q.kind === 'image' &&
        (q.status === 'waiting' ||
          q.status === 'compressing' ||
          q.status === 'uploading' ||
          q.status === 'processing')
    ).length;

    const activeVidQueueCount = uploadQueueRef.current.filter(
      (q) =>
        q.kind === 'video' &&
        (q.status === 'waiting' ||
          q.status === 'compressing' ||
          q.status === 'uploading' ||
          q.status === 'processing')
    ).length;

    const imageSlotPlan = allocateImageBatchSlots(
      mediaItemsRef.current.length,
      activeImgQueueCount,
      candidateImages.length,
      MAX_PRODUCT_IMAGES
    );

    const validatedImages = candidateImages.slice(0, imageSlotPlan.acceptedCount);
    const remainingVideoSlots = Math.max(
      0,
      MAX_PRODUCT_VIDEOS - (videoItemsRef.current.length + activeVidQueueCount)
    );
    const validatedVideos = candidateVideos.slice(0, remainingVideoSlots);

    if (imageSlotPlan.errorMessage) {
      setMediaLimitError(PRODUCT_IMAGE_LIMIT_MESSAGE);
      const overflowMsg =
        imageSlotPlan.acceptedCount > 0
          ? `${PRODUCT_IMAGE_LIMIT_MESSAGE} Added ${imageSlotPlan.acceptedCount} image(s) up to the ${MAX_PRODUCT_IMAGES}-image limit.`
          : PRODUCT_IMAGE_LIMIT_MESSAGE;
      errors.push(overflowMsg);
    } else if (candidateImages.length > 0) {
      setMediaLimitError(null);
    }

    if (candidateVideos.length > remainingVideoSlots) {
      errors.push(`Maximum ${MAX_PRODUCT_VIDEOS} videos allowed per product.`);
    }

    if (errors.length > 0) {
      showToast(errors[0], 'error');
    }

    if (validatedImages.length === 0 && validatedVideos.length === 0) return;

    const nowTs = Date.now();
    const imgQueueItems: UploadQueueItem[] = validatedImages.map((f, i) => ({
      id: `img-${nowTs}-${i}-${Math.random().toString(36).slice(2, 6)}`,
      file: f,
      name: f.name,
      kind: 'image',
      progress: 0,
      bytesTransferred: 0,
      totalBytes: f.size,
      speedBytesPerSec: 0,
      status: 'waiting',
      localPreviewUrl: registerBlobUrl(f),
      abortController: new AbortController(),
    }));

    const vidQueueItems: UploadQueueItem[] = validatedVideos.map((f, i) => ({
      id: `vid-${nowTs}-${i}-${Math.random().toString(36).slice(2, 6)}`,
      file: f,
      name: f.name,
      kind: 'video',
      progress: 0,
      bytesTransferred: 0,
      totalBytes: f.size,
      speedBytesPerSec: 0,
      status: 'waiting',
      abortController: new AbortController(),
    }));

    setUploadQueue((prev) => [
      ...prev.filter((q) => q.status !== 'completed'),
      ...imgQueueItems,
      ...vidQueueItems,
    ]);

    // Upload images in parallel AND videos independently & concurrently
    await Promise.all([
      runConcurrentQueue(imgQueueItems, UPLOAD_CONCURRENCY_IMAGES, (item, idx) =>
        uploadSingleImageTask(item, idx === 0)
      ),
      runConcurrentQueue(vidQueueItems, UPLOAD_CONCURRENCY_VIDEOS, (item) =>
        uploadSingleVideoTask(item)
      ),
    ]);
  };

  const handleReplacePhoto = async (file: File, targetId: string) => {
    const check = validateMediaFile(file, 'image');
    if (check.error) {
      showToast(check.error, 'error');
      return;
    }
    const qId = `rep-${targetId}`;
    const controller = new AbortController();
    setUploadQueue((prev) => [
      ...prev.filter((q) => q.status !== 'completed'),
      {
        id: qId,
        file,
        name: file.name,
        kind: 'image',
        progress: 0,
        compressionProgress: 0,
        bytesTransferred: 0,
        totalBytes: file.size,
        originalSizeBytes: file.size,
        speedBytesPerSec: 0,
        status: 'compressing',
        abortController: controller,
      },
    ]);
    try {
      const previousItem = mediaItems.find((m) => m.id === targetId);
      const uploaded = await processAndUploadProductImage(file, {
        id: targetId,
        actorUid: user?.uid,
        signal: controller.signal,
        onThumbReady: (localThumbUrl) => {
          setUploadQueue((prev) =>
            prev.map((q) => (q.id === qId ? { ...q, localPreviewUrl: localThumbUrl } : q))
          );
        },
        onCompressionProgress: (pct) => {
          setUploadQueue((prev) =>
            prev.map((q) => (q.id === qId ? { ...q, compressionProgress: pct } : q))
          );
        },
        onStageChange: (nextStage) => {
          setUploadQueue((prev) =>
            prev.map((q) => (q.id === qId ? { ...q, status: nextStage } : q))
          );
        },
        onProgress: (transferred, total, pct, speed) => {
          setUploadQueue((prev) =>
            prev.map((q) =>
              q.id === qId
                ? { ...q, bytesTransferred: transferred, totalBytes: total, progress: pct, speedBytesPerSec: speed }
                : q
            )
          );
        },
      });
      trackSessionUploadedUrls([
        uploaded.originalUrl,
        uploaded.largeUrl,
        uploaded.cardUrl,
        uploaded.thumbUrl,
      ]);
      if (previousItem) {
        cleanupRemovedSessionMedia(previousItem);
      }
      setUploadQueue((prev) =>
        prev.map((q) =>
          q.id === qId
            ? {
                ...q,
                status: 'completed',
                progress: 100,
                compressionProgress: 100,
                bytesTransferred: uploaded.sizeBytes,
                originalSizeBytes: uploaded.originalSizeBytes,
                optimizedSizeBytes: uploaded.optimizedSizeBytes,
                savedPercent: uploaded.savedPercent,
                localPreviewUrl: uploaded.thumbUrl,
                abortController: undefined,
              }
            : q
        )
      );
      setMediaItems((prev) =>
        prev.map((m) =>
          m.id === targetId
            ? {
                ...m,
                fileName: file.name,
                url: uploaded.originalUrl,
                largeUrl: uploaded.largeUrl,
                cardUrl: uploaded.cardUrl,
                thumbUrl: uploaded.thumbUrl,
                hash: uploaded.hash,
                width: uploaded.width,
                height: uploaded.height,
                sizeBytes: uploaded.sizeBytes,
                largeSizeBytes: uploaded.largeSizeBytes,
                cardSizeBytes: uploaded.cardSizeBytes,
                thumbSizeBytes: uploaded.thumbSizeBytes,
                originalSizeBytes: uploaded.originalSizeBytes,
                optimizedSizeBytes: uploaded.optimizedSizeBytes,
                savedPercent: uploaded.savedPercent,
                uploadMs: uploaded.uploadMs,
                mimeType: uploaded.mimeType,
                aiDataUrl: uploaded.visionDataUrl,
              }
            : m
        )
      );
      showToast('Compressed image & responsive variants replaced.', 'success');
    } catch (err) {
      if (err instanceof UploadCancelledError) {
        setUploadQueue((prev) => prev.filter((q) => q.id !== qId));
        return;
      }
      setUploadQueue((prev) =>
        prev.map((q) =>
          q.id === qId
            ? {
                ...q,
                status: 'failed',
                errorMessage: err instanceof Error ? err.message : 'Replace failed',
                abortController: undefined,
              }
            : q
        )
      );
      showToast('Could not replace photo. Retry or keep existing image.', 'error');
    }
  };

  const handleReplaceVideo = async (file: File, targetId: string) => {
    const check = validateMediaFile(file, 'video');
    if (check.error) {
      showToast(check.error, 'error');
      return;
    }
    const qId = `rep-vid-${targetId}`;
    const controller = new AbortController();
    setUploadQueue((prev) => [
      ...prev.filter((q) => q.status !== 'completed'),
      {
        id: qId,
        file,
        name: file.name,
        kind: 'video',
        progress: 0,
        bytesTransferred: 0,
        totalBytes: file.size,
        speedBytesPerSec: 0,
        status: 'uploading',
        abortController: controller,
      },
    ]);
    try {
      const uploaded = await processAndUploadProductVideo(file, {
        id: targetId,
        actorUid: user?.uid,
        signal: controller.signal,
        onStageChange: (nextStage) => {
          setUploadQueue((prev) =>
            prev.map((q) => (q.id === qId ? { ...q, status: nextStage } : q))
          );
        },
        onProgress: (transferred, total, pct, speed) => {
          setUploadQueue((prev) =>
            prev.map((q) =>
              q.id === qId
                ? { ...q, bytesTransferred: transferred, totalBytes: total, progress: pct, speedBytesPerSec: speed }
                : q
            )
          );
        },
      });
      setUploadQueue((prev) =>
        prev.map((q) =>
          q.id === qId
            ? {
                ...q,
                status: 'completed',
                progress: 100,
                bytesTransferred: uploaded.sizeBytes,
                localPreviewUrl: uploaded.thumbUrl,
                abortController: undefined,
              }
            : q
        )
      );
      setVideoItems((prev) =>
        prev.map((v) =>
          v.id === targetId
            ? {
                ...v,
                fileName: file.name,
                url: uploaded.originalUrl,
                thumbUrl: uploaded.thumbUrl,
                hash: uploaded.hash,
                sizeBytes: uploaded.sizeBytes,
                uploadMs: uploaded.uploadMs,
                mimeType: uploaded.mimeType,
                aiVideoDataUrl: uploaded.videoDataUrl,
                keyframes: uploaded.keyframes,
              }
            : v
        )
      );
      showToast('Product video replaced.', 'success');
    } catch (err) {
      if (err instanceof UploadCancelledError) {
        setUploadQueue((prev) => prev.filter((q) => q.id !== qId));
        return;
      }
      setUploadQueue((prev) =>
        prev.map((q) =>
          q.id === qId
            ? {
                ...q,
                status: 'failed',
                errorMessage: err instanceof Error ? err.message : 'Replace failed',
                abortController: undefined,
              }
            : q
        )
      );
      showToast('Could not replace video.', 'error');
    }
  };

  const resetWorkspace = () => {
    for (const q of uploadQueue) {
      q.abortController?.abort();
      revokeBlobUrl(q.localPreviewUrl);
    }
    setStage('intake');
    setEditingProductId(null);
    setProductTitle('');
    setProductDescription('');
    setMediaItems([]);
    setVideoItems([]);
    setUploadQueue([]);
    setVisualAnalysis(null);
    setAiDescriptionsSnapshot(null);
    setSuggestedSubcategories([]);
    setAiErrorBanner(null);
    setSaveErrorBanner(null);
    setMediaLimitError(null);
    setCategoryError(null);
    setRetailPriceError(null);
    setAiStageIndex(0);
    setAiCacheHit(false);
    setActiveJobId(null);
    setActiveJobStatus(null);
    setResumedJobDoc(null);
    setInlineEditing(false);
    setShowOptionalDetails(false);
    try {
      localStorage.removeItem('nz_active_ai_job_id');
      if (user) {
        localStorage.removeItem(`nz_intake_draft_${user.uid}`);
      }
    } catch {}
    setForm(emptyForm(colOptions[0]?.slug || ''));
    onClearEditingProduct?.();
  };

  const handleProceedDirectlyToReview = (openModal = false) => {
    const cleanT = productTitle.trim();
    const cleanD = productDescription.trim();
    if (!editingProductId && !isValidProductCategory(form.productCategory)) {
      const msg =
        language === 'ur'
          ? 'براہ کرم پروڈکٹ کیٹیگری منتخب کریں (فیبرکس یا گھڑیاں)۔'
          : 'Please select a Product Category (Fabrics or Watches) before continuing.';
      setCategoryError(msg);
      showToast(msg, 'error');
      return;
    }
    setCategoryError(null);
    const trimmedRetailPreview = form.retailPrice.replace(/,/g, '').trim();
    if (
      retailPriceError ||
      (trimmedRetailPreview !== '' &&
        (!/^\d+(\.\d+)?$/.test(trimmedRetailPreview) ||
          !Number.isFinite(Number(trimmedRetailPreview)) ||
          Number(trimmedRetailPreview) <= 0))
    ) {
      const msg =
        language === 'ur'
          ? 'ریٹیل قیمت (PKR) 0 سے زیادہ درست مثبت عدد ہونی چاہیے۔'
          : 'Retail Price (PKR) must be a valid positive number greater than 0.';
      setRetailPriceError(msg);
      showToast(msg, 'error');
      return;
    }
    setRetailPriceError(null);
    if (!cleanT && !cleanD && mediaItems.length === 0 && videoItems.length === 0) {
      showToast('Enter a Product Title or upload media to continue.', 'error');
      return;
    }
    setSaveErrorBanner(null);
    setForm((prev) => ({
      ...prev,
      nameEn: cleanT || prev.nameEn || 'Untitled Product',
      descriptionEn: cleanD || prev.descriptionEn,
      shortDescriptionEn:
        prev.shortDescriptionEn || (cleanD ? cleanD.slice(0, 220) : ''),
      seoTitleEn: cleanT || prev.seoTitleEn,
      seoDescriptionEn: prev.seoDescriptionEn || (cleanD ? cleanD.slice(0, 220) : ''),
    }));
    setInlineEditing(false);
    setStage('review');
    if (openModal) {
      setPreviewModalOpen(true);
    }
  };

  const handleGenerateWithAi = async (forceRerun = false) => {
    if (!user) {
      showToast('Sign in as NikZorah admin first.', 'error');
      return;
    }
    if (
      mediaItems.length === 0 &&
      videoItems.length === 0 &&
      !productTitle.trim() &&
      !productDescription.trim()
    ) {
      showToast(
        'Enter a Product Title, Description, or upload media to generate the listing.',
        'error'
      );
      return;
    }

    setAnalyzingAi(true);
    setAiErrorBanner(null);
    setAiStageIndex(1);
    setAiStatusStep(FIVE_STAGE_LABELS[0]);
    setActiveJobStatus('Processing');

    try {
      const imagePayload = await Promise.all(
        mediaItems.slice(0, 8).map(async (item, idx) => {
          const dataUrl =
            item.aiDataUrl || (item.url ? await createImageVisionDataUrlFromUrl(item.url) : '');
          return {
            index: idx,
            ...(dataUrl ? { dataUrl } : {}),
            ...(item.url ? { url: item.url } : {}),
            hash: item.hash,
          };
        })
      );

      const videoPayload = videoItems
        .flatMap((v, idx) =>
          v.aiVideoDataUrl
            ? [{ index: idx, dataUrl: v.aiVideoDataUrl, name: v.fileName, hash: v.hash }]
            : []
        )
        .slice(0, 2);

      const videoKeyframes = videoItems
        .flatMap((v) => v.keyframes)
        .slice(0, 6)
        .map((dataUrl, index) => ({ index, dataUrl }));

      const mediaItemsSummary = [
        ...mediaItems.map((m) => ({
          id: m.id,
          kind: 'image' as const,
          originalUrl: m.url,
          thumbUrl: m.thumbUrl,
          hash: m.hash,
          role: m.role,
          sizeBytes: m.sizeBytes,
        })),
        ...videoItems.map((v) => ({
          id: v.id,
          kind: 'video' as const,
          originalUrl: v.url,
          thumbUrl: v.thumbUrl,
          hash: v.hash,
          sizeBytes: v.sizeBytes,
        })),
      ];

      const jobStart = await startAiProductBackgroundJob({
        user,
        forceRerun,
        productTitle: productTitle.trim(),
        productDescription: productDescription.trim(),
        supplierDetails: buildCombinedAdminInput(),
        images: imagePayload,
        videos: videoPayload,
        videoKeyframes,
        availableCategories: catOptions,
        existingSkus: allProducts.map((p) => p.code || '').filter(Boolean),
        mediaItemsSummary,
      });

      if (jobStart.status === 'Completed' && jobStart.result) {
        setAnalyzingAi(false);
        setAiStatusStep('');
        applyFullAiResponse(jobStart.result, true);
        return;
      }

      if (jobStart.status === 'Failed') {
        setAnalyzingAi(false);
        setAiStatusStep('');
        const errMsg =
          jobStart.errorMessage ||
          'AI service is temporarily unavailable. Your product title, description, and media are preserved (محفوظ).';
        setAiErrorBanner(errMsg);
        showToast(errMsg, 'error');
        return;
      }

      setActiveJobId(jobStart.jobId);
      setActiveJobStatus(jobStart.status);
      setAiStageIndex(jobStart.stageIndex);
      setAiStatusStep(jobStart.stageLabel);
      try {
        localStorage.setItem('nz_active_ai_job_id', jobStart.jobId);
      } catch {}
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Unable to reach Gemini AI service right now.';
      setAiErrorBanner(msg);
      setAnalyzingAi(false);
      setAiStatusStep('');
      showToast(msg, 'error');
    }
  };

  const handleCancelAiJob = async () => {
    if (!user || !activeJobId) return;
    try {
      await cancelAiProductJob(user, activeJobId);
      setAnalyzingAi(false);
      setActiveJobStatus('Cancelled');
      setActiveJobId(null);
      localStorage.removeItem('nz_active_ai_job_id');
      showToast('AI job cancelled. Media and input text preserved.', 'info');
    } catch {
      setAnalyzingAi(false);
    }
  };

  const handleRetryAiJob = async () => {
    if (!user) return;
    if (activeJobId) {
      try {
        setAnalyzingAi(true);
        setAiErrorBanner(null);
        const res = await retryAiProductJob(user, activeJobId);
        if (res.status === 'Completed' && res.result) {
          setAnalyzingAi(false);
          setAiStatusStep('');
          applyFullAiResponse(res.result, true);
          return;
        }
        if (res.status === 'Failed') {
          setAnalyzingAi(false);
          setAiStatusStep('');
          const errMsg =
            res.errorMessage ||
            'AI service is temporarily unavailable. Your product data is preserved (محفوظ).';
          setAiErrorBanner(errMsg);
          showToast(errMsg, 'error');
          return;
        }
        setActiveJobStatus(res.status);
        setAiStageIndex(res.stageIndex);
        setAiStatusStep(res.stageLabel);
        return;
      } catch {
        // Fallback to starting a fresh job
      }
    }
    await handleGenerateWithAi(true);
  };

  const handleRestoreResumedJob = () => {
    if (!resumedJobDoc) return;
    const restoredTitle =
      (resumedJobDoc.parsedResult?.titleEn as string | undefined) || '';
    const restoredDesc = resumedJobDoc.supplierDetails || '';
    if (restoredTitle && !productTitle) setProductTitle(restoredTitle);
    setProductDescription(restoredDesc);
    const restoredImgs: WorkingMediaItem[] = (resumedJobDoc.mediaItems || [])
      .filter((m) => m.kind === 'image')
      .map((m, idx) => ({
        id: m.id,
        fileName: `Restored Photo ${idx + 1}`,
        url: m.originalUrl,
        thumbUrl: m.thumbUrl,
        hash: m.hash,
        sizeBytes: m.sizeBytes,
        role: m.role || 'Other Images',
        caption: '',
      }));
    const restoredVids: WorkingVideoItem[] = (resumedJobDoc.mediaItems || [])
      .filter((m) => m.kind === 'video')
      .map((v, idx) => ({
        id: v.id,
        fileName: `Restored Video ${idx + 1}`,
        url: v.originalUrl,
        thumbUrl: v.thumbUrl,
        hash: v.hash,
        sizeBytes: v.sizeBytes,
        keyframes: v.keyframes || [],
      }));
    if (restoredImgs.length > 0) setMediaItems(restoredImgs);
    if (restoredVids.length > 0) setVideoItems(restoredVids);

    if (resumedJobDoc.status === 'Completed') {
      const genCopy = (resumedJobDoc.generatedCopy || {}) as {
        descriptions?: AiGeneratedDescriptions;
        seo?: { titleEn?: string; titleUr?: string; descriptionEn?: string; descriptionUr?: string; keywordsEn?: string[]; keywordsUr?: string[] };
        imageAssignments?: Array<{ index: number; role: ProductImageRole; caption?: string }>;
      };
      applyFullAiResponse(
        {
          configured: true,
          cacheHit: resumedJobDoc.cacheHit,
          visualObservations: resumedJobDoc.visionResult as AiVisualAnalysisResult | undefined,
          extractedFields: resumedJobDoc.parsedResult || {},
          descriptions: genCopy.descriptions,
          seo: genCopy.seo,
          imageAssignments: genCopy.imageAssignments,
        },
        true
      );
      setResumedJobDoc(null);
    } else {
      setActiveJobId(resumedJobDoc.jobId);
      setActiveJobStatus(resumedJobDoc.status);
      setAiStageIndex(resumedJobDoc.stageIndex);
      setAiStatusStep(resumedJobDoc.stageLabel);
      setAnalyzingAi(true);
      setResumedJobDoc(null);
    }
  };

  const handleRegenerateDescriptions = async () => {
    if (!user) return;
    setRegeneratingDesc(true);
    try {
      const data = await regenerateProductCopyWithAi({
        user,
        productDraft: form,
        originalSupplierDetails: buildCombinedAdminInput(),
      });
      const d = (data.descriptions || {}) as AiGeneratedDescriptions;
      setAiDescriptionsSnapshot(d);
      setForm((prev) => ({
        ...prev,
        shortDescriptionEn: d.shortEn || prev.shortDescriptionEn,
        shortDescriptionUr: d.shortUr || prev.shortDescriptionUr,
        descriptionEn: d.fullEn || prev.descriptionEn,
        descriptionUr: d.fullUr || prev.descriptionUr,
        marketingDescriptionEn: d.marketingEn || prev.marketingDescriptionEn,
        marketingDescriptionUr: d.marketingUr || prev.marketingDescriptionUr,
      }));
      showToast('Product descriptions regenerated in English & Urdu.', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not regenerate descriptions.';
      showToast(msg, 'error');
    } finally {
      setRegeneratingDesc(false);
    }
  };

  const handleApplyAiEdit = (updates: AiProductEditUpdates) => {
    setForm((prev) => ({
      ...prev,
      ...(updates.nameEn ? { nameEn: updates.nameEn } : {}),
      ...(updates.nameUr ? { nameUr: updates.nameUr } : {}),
      ...(updates.shortDescriptionEn ? { shortDescriptionEn: updates.shortDescriptionEn } : {}),
      ...(updates.shortDescriptionUr ? { shortDescriptionUr: updates.shortDescriptionUr } : {}),
      ...(updates.descriptionEn ? { descriptionEn: updates.descriptionEn } : {}),
      ...(updates.descriptionUr ? { descriptionUr: updates.descriptionUr } : {}),
      ...(updates.marketingDescriptionEn
        ? { marketingDescriptionEn: updates.marketingDescriptionEn }
        : {}),
      ...(updates.marketingDescriptionUr
        ? { marketingDescriptionUr: updates.marketingDescriptionUr }
        : {}),
      ...(Array.isArray(updates.features) && updates.features.length > 0
        ? { featuresText: updates.features.join('\n') }
        : {}),
      ...(updates.shirtFabric ? { shirtFabric: updates.shirtFabric } : {}),
      ...(updates.dupattaFabric ? { dupattaFabric: updates.dupattaFabric } : {}),
      ...(updates.trouserFabric ? { trouserFabric: updates.trouserFabric } : {}),
      ...(updates.fabric ? { fabric: updates.fabric } : {}),
      ...(updates.fabricQuality ? { fabricQuality: updates.fabricQuality } : {}),
      ...(updates.fabricDetails ? { fabricDetails: updates.fabricDetails } : {}),
      ...(updates.fabricMeasurements ? { fabricMeasurements: updates.fabricMeasurements } : {}),
      ...(Array.isArray(updates.tags) && updates.tags.length > 0
        ? { tagsText: updates.tags.join(', ') }
        : {}),
    }));
    showToast('AI edits applied to listing.', 'success');
  };

  const handleSave = async (publishNow: boolean) => {
    setSaveErrorBanner(null);

    const hasPerm = hasStaffPermission(['product_manager']);
    console.info('[ProductSaveTrace]', {
      stage: 'auth_permission_check',
      mode: publishNow ? 'publish' : 'draft',
      editingProductId: editingProductId || null,
      uid: user?.uid || null,
      email: user?.email || null,
      emailVerified: Boolean(user?.emailVerified),
      isSuperAdmin,
      staffRole: staffRole ? { role: staffRole.role, active: staffRole.active } : null,
      hasProductManagerPermission: hasPerm,
    });

    if (!user) {
      const msg = '[unauthenticated] Your session expired. Sign in again as NikZorah admin to save products.';
      setSaveErrorBanner(msg);
      showToast(msg, 'error');
      return;
    }

    if (!user.emailVerified) {
      const msg = `[email-not-verified] Admin email (${user.email || user.uid}) must be verified before saving or publishing products.`;
      setSaveErrorBanner(msg);
      showToast(msg, 'error');
      return;
    }

    if (!hasPerm) {
      const msg = `[permission-denied] Account (${user.email || user.uid}) is not authorized. Product management is exclusively restricted to the verified Primary Super Admin (${PRIMARY_ADMIN_EMAIL}).`;
      setSaveErrorBanner(msg);
      showToast(msg, 'error');
      return;
    }

    const activeQueueCount = uploadQueue.filter(
      (q) =>
        q.status === 'waiting' ||
        q.status === 'compressing' ||
        q.status === 'uploading' ||
        q.status === 'processing'
    ).length;
    if (activeQueueCount > 0) {
      const msg = '[storage-upload-failed] Active image/video uploads are still running. Wait until uploads finish before saving.';
      setSaveErrorBanner(msg);
      showToast(msg, 'error');
      return;
    }

    if (orderedMediaItems.length > MAX_PRODUCT_IMAGES) {
      setMediaLimitError(PRODUCT_IMAGE_LIMIT_MESSAGE);
      setSaveErrorBanner(`[invalid-product-payload] ${PRODUCT_IMAGE_LIMIT_MESSAGE}`);
      showToast(PRODUCT_IMAGE_LIMIT_MESSAGE, 'error');
      return;
    }

    const hasUnpersistedUrl =
      orderedMediaItems.some(
        (m) => !m.url || m.url.startsWith('blob:') || m.url.startsWith('data:')
      ) ||
      videoItems.some(
        (v) => !v.url || v.url.startsWith('blob:') || v.url.startsWith('data:')
      );
    if (hasUnpersistedUrl) {
      const msg =
        '[storage-upload-failed] One or more media items still have temporary preview URLs instead of uploaded URLs. Retry upload before saving.';
      setSaveErrorBanner(msg);
      showToast(msg, 'error');
      return;
    }

    const rawCode = form.code.trim();
    const rawTitle = (form.nameEn || productTitle).trim();
    const cleanProductCategory = isValidProductCategory(form.productCategory)
      ? form.productCategory
      : '';
    if (!editingProductId && !cleanProductCategory) {
      const msg =
        '[missing-required-field] Product Category is required. Please select "Fabrics" or "Watches".';
      setCategoryError(msg);
      setSaveErrorBanner(msg);
      showToast(msg, 'error');
      return;
    }
    if (form.productCategory && !cleanProductCategory) {
      const msg = '[invalid-product-payload] Product Category must be either "fabrics" or "watches".';
      setCategoryError(msg);
      setSaveErrorBanner(msg);
      showToast(msg, 'error');
      return;
    }
    if (rawTitle.length < 2) {
      const msg = '[missing-required-field] Product Title must be at least 2 characters.';
      setSaveErrorBanner(msg);
      showToast(msg, 'error');
      return;
    }

    const trimmedRetailInput = form.retailPrice.replace(/,/g, '').trim();
    if (
      retailPriceError ||
      (trimmedRetailInput !== '' &&
        (!/^\d+(\.\d+)?$/.test(trimmedRetailInput) ||
          !Number.isFinite(Number(trimmedRetailInput)) ||
          Number(trimmedRetailInput) <= 0))
    ) {
      const msg =
        '[invalid-product-payload] Retail Price (PKR) must be a valid positive number greater than 0.';
      setRetailPriceError(msg);
      setSaveErrorBanner(msg);
      showToast(msg, 'error');
      return;
    }

    const parseOptionalMoney = (raw: string): number | undefined => {
      const trimmed = String(raw ?? '').replace(/,/g, '').trim();
      if (!trimmed) return undefined;
      if (!/^\d+(\.\d+)?$/.test(trimmed)) return undefined;
      const cleaned = Number(trimmed);
      return Number.isFinite(cleaned) && cleaned > 0 ? cleaned : undefined;
    };

    const parseOptionalInt = (raw: string): number | undefined => {
      const trimmed = String(raw ?? '').replace(/,/g, '').trim();
      if (!trimmed) return undefined;
      const cleaned = Number(trimmed);
      return Number.isFinite(cleaned) ? Math.max(0, Math.floor(cleaned)) : undefined;
    };

    const cleanCode = rawCode.slice(0, 40);
    const cleanTitle = rawTitle.slice(0, 160);
    const retailNum = parseOptionalMoney(form.retailPrice);
    const saleNum = parseOptionalMoney(form.salePrice);
    const stockNum = parseOptionalInt(form.stockQuantity);
    const cleanCategory = form.categorySlug.trim().slice(0, 80);
    const resolvedCategorySlug = cleanCategory || cleanProductCategory;
    const videoUrls = videoItems.map((v) => v.url).filter(Boolean).slice(0, 4);

    setSavingProduct(true);
    try {
      const organizedClean: OrganizedProductImage[] = orderedMediaItems.map((m) => ({
        url: m.url,
        role: m.role,
        ...(m.caption ? { caption: m.caption.slice(0, 140) } : {}),
      }));

      const mediaMetadataClean: ProductMediaMetadataItem[] = [
        ...orderedMediaItems.map((m) => ({
          id: m.id,
          kind: 'image' as const,
          originalUrl: m.url,
          ...(m.largeUrl ? { largeUrl: m.largeUrl } : {}),
          ...(m.cardUrl ? { cardUrl: m.cardUrl } : {}),
          ...(m.thumbUrl ? { thumbUrl: m.thumbUrl } : {}),
          ...(m.hash ? { hash: m.hash } : {}),
          ...(typeof m.width === 'number' && Number.isFinite(m.width) ? { width: m.width } : {}),
          ...(typeof m.height === 'number' && Number.isFinite(m.height) ? { height: m.height } : {}),
          ...(typeof m.sizeBytes === 'number' && Number.isFinite(m.sizeBytes) ? { sizeBytes: m.sizeBytes } : {}),
          ...(typeof m.largeSizeBytes === 'number' && Number.isFinite(m.largeSizeBytes) ? { largeSizeBytes: m.largeSizeBytes } : {}),
          ...(typeof m.cardSizeBytes === 'number' && Number.isFinite(m.cardSizeBytes) ? { cardSizeBytes: m.cardSizeBytes } : {}),
          ...(typeof m.thumbSizeBytes === 'number' && Number.isFinite(m.thumbSizeBytes) ? { thumbSizeBytes: m.thumbSizeBytes } : {}),
          ...(typeof m.originalSizeBytes === 'number' && Number.isFinite(m.originalSizeBytes) ? { originalSizeBytes: m.originalSizeBytes } : {}),
          ...(typeof m.optimizedSizeBytes === 'number' && Number.isFinite(m.optimizedSizeBytes) ? { optimizedSizeBytes: m.optimizedSizeBytes } : {}),
          ...(typeof m.savedPercent === 'number' && Number.isFinite(m.savedPercent) ? { savedPercent: m.savedPercent } : {}),
          ...(typeof m.uploadMs === 'number' && Number.isFinite(m.uploadMs) ? { uploadMs: m.uploadMs } : {}),
          ...(m.mimeType ? { mimeType: m.mimeType } : {}),
          role: m.role,
        })),
        ...videoItems.map((v) => ({
          id: v.id,
          kind: 'video' as const,
          originalUrl: v.url,
          ...(v.thumbUrl ? { thumbUrl: v.thumbUrl } : {}),
          ...(v.hash ? { hash: v.hash } : {}),
          ...(typeof v.sizeBytes === 'number' && Number.isFinite(v.sizeBytes) ? { sizeBytes: v.sizeBytes } : {}),
          ...(typeof v.uploadMs === 'number' && Number.isFinite(v.uploadMs) ? { uploadMs: v.uploadMs } : {}),
          ...(v.mimeType ? { mimeType: v.mimeType } : {}),
        })),
      ].slice(0, MAX_PRODUCT_MEDIA_METADATA);

      const seoKeywordsEnList = form.seoKeywordsEn
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 16);
      const seoKeywordsUrList = form.seoKeywordsUr
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 16);

      const cleanTitleUr = form.nameUr.trim().slice(0, 160);
      const cleanShortEn = form.shortDescriptionEn.trim().slice(0, 600);
      const cleanShortUr = form.shortDescriptionUr.trim().slice(0, 600);
      const cleanFullEn = (form.descriptionEn || productDescription).trim().slice(0, 3500);
      const cleanFullUr = form.descriptionUr.trim().slice(0, 3500);
      const cleanMktEn = form.marketingDescriptionEn.trim().slice(0, 2500);
      const cleanMktUr = form.marketingDescriptionUr.trim().slice(0, 2500);
      const combinedOriginalInput = buildCombinedAdminInput(cleanTitle, productDescription || cleanFullEn);

      const payload: Record<string, unknown> = {
        ...(cleanCode ? { code: cleanCode } : {}),
        nameEn: cleanTitle,
        nameUr: cleanTitleUr,
        title: { en: cleanTitle, ur: cleanTitleUr },
        brand: form.brand.trim().slice(0, 100),
        collectionName: form.collectionName.trim().slice(0, 120),
        collectionSlug: form.collectionSlug.trim().slice(0, 80),
        productType: form.productType.trim().slice(0, 80),
        tags: parsedTags,
        features: parsedFeatures,
        shortDescriptionEn: cleanShortEn,
        shortDescriptionUr: cleanShortUr,
        short_description: { en: cleanShortEn, ur: cleanShortUr },
        descriptionEn: cleanFullEn,
        descriptionUr: cleanFullUr,
        full_description: { en: cleanFullEn, ur: cleanFullUr },
        marketingDescriptionEn: cleanMktEn,
        marketingDescriptionUr: cleanMktUr,
        marketing_description: { en: cleanMktEn, ur: cleanMktUr },
        ...(cleanProductCategory ? { productCategory: cleanProductCategory } : {}),
        ...(resolvedCategorySlug ? { categorySlug: resolvedCategorySlug } : {}),
        subcategorySlug: form.subcategorySlug.trim().slice(0, 80),
        fabric: (form.fabric || form.shirtFabric).trim().slice(0, 80),
        shirtFabric: form.shirtFabric.trim().slice(0, 120),
        dupattaFabric: form.dupattaFabric.trim().slice(0, 120),
        trouserFabric: form.trouserFabric.trim().slice(0, 120),
        fabricQuality: form.fabricQuality.trim().slice(0, 160),
        fabricDetails: form.fabricDetails.trim().slice(0, 800),
        fabricMeasurements: form.fabricMeasurements.trim().slice(0, 400),
        pieceType: form.pieceType.trim().slice(0, 60),
        season: form.season.trim().slice(0, 60),
        embroidery: form.embroideryDetails.trim().slice(0, 160),
        neckDesign: form.neckDesign.trim().slice(0, 200),
        embroideryDetails: form.embroideryDetails.trim().slice(0, 400),
        sleevesDetails: form.sleevesDetails.trim().slice(0, 240),
        frontDesign: form.frontDesign.trim().slice(0, 300),
        backDesign: form.backDesign.trim().slice(0, 300),
        dupattaDesign: form.dupattaDesign.trim().slice(0, 300),
        trouserDesign: form.trouserDesign.trim().slice(0, 300),
        components: form.components.trim().slice(0, 240),
        careInstructions: form.careInstructions.trim().slice(0, 500),
        ...(retailNum !== undefined
          ? { retailPrice: retailNum }
          : editingProduct && typeof editingProduct.retailPrice === 'number'
          ? { retailPrice: editingProduct.retailPrice }
          : {}),
        ...(saleNum !== undefined && saleNum > 0 ? { salePrice: saleNum } : {}),
        ...(stockNum !== undefined ? { stockQuantity: stockNum } : {}),
        ...(stockNum !== undefined
          ? { lowStockThreshold: Math.max(1, Number(form.lowStockThreshold) || 5) }
          : {}),
        isPreOrder: Boolean(form.isPreOrder),
        images: orderedMediaItems.map((m) => m.url).slice(0, MAX_PRODUCT_IMAGES),
        organizedImages: organizedClean.slice(0, MAX_PRODUCT_IMAGES),
        mediaMetadata: mediaMetadataClean,
        videoUrl: (videoUrls[0] || '').slice(0, 512),
        productVideos: videoUrls,
        colors: parsedColors,
        variants: parsedVariants,
        originalSupplierDetails: combinedOriginalInput.slice(0, 5000),
        ...(visualAnalysis ? { aiVisualAnalysis: visualAnalysis } : {}),
        ...(aiDescriptionsSnapshot ? { aiGeneratedDescriptions: aiDescriptionsSnapshot } : {}),
        approvalStatus: publishNow ? 'approved' : 'draft',
        ...(publishNow
          ? {
              approvedBy: user.uid,
              approvedAt: new Date().toISOString().slice(0, 40),
            }
          : {}),
        createdBy: user.uid,
        featured: Boolean(form.featured),
        isNewArrival: Boolean(form.isNewArrival),
        published: publishNow,
        seoTitle: (form.seoTitleEn.trim() || cleanTitle).slice(0, 120),
        seoDescription: (form.seoDescriptionEn.trim() || cleanShortEn).slice(0, 320),
        seo: {
          titleEn: (form.seoTitleEn.trim() || cleanTitle).slice(0, 120),
          titleUr: (form.seoTitleUr.trim() || cleanTitleUr).slice(0, 120),
          descriptionEn: (form.seoDescriptionEn.trim() || cleanShortEn).slice(0, 320),
          descriptionUr: (form.seoDescriptionUr.trim() || cleanShortUr).slice(0, 320),
          keywordsEn: seoKeywordsEnList.length > 0 ? seoKeywordsEnList : parsedTags,
          keywordsUr: seoKeywordsUrList,
        },
      };

      const savedId = await saveInventoryProduct(
        editingProductId,
        payload,
        undefined,
        undefined,
        {
          onProductDocSaved: (persistedId) => {
            setEditingProductId(persistedId);
          },
          diagnosticContext: {
            uid: user.uid,
            email: user.email || null,
            emailVerified: user.emailVerified,
            isSuperAdmin,
            staffRole: staffRole ? `${staffRole.role}(active=${staffRole.active})` : null,
            hasProductManagerPermission: hasPerm,
          },
        }
      );

      onAudit(
        publishNow ? 'AI_APPROVE_PUBLISH_PRODUCT' : 'AI_SAVE_DRAFT',
        `products/${savedId}`,
        `${publishNow ? 'Published' : 'Saved'} ${cleanCode ? `${cleanCode} ` : ''}(${cleanTitle})`
      );
      showToast(
        publishNow
          ? `"${cleanTitle}" published to NikZorah catalog!`
          : `"${cleanTitle}" saved successfully.`,
        'success'
      );
      setPreviewModalOpen(false);
      resetWorkspace();
      onProductSaved?.();
    } catch (err) {
      const exactMsg = formatFirestoreErrorMessage(err);
      console.error('[ProductSaveError]', {
        stage: 'handleSave_catch',
        editingProductId: editingProductId || null,
        uid: user?.uid || null,
        emailVerified: Boolean(user?.emailVerified),
        hasPerm,
        exactMsg,
        rawErr: err instanceof Error ? err.message : String(err),
      });
      setSaveErrorBanner(exactMsg);
      showToast(exactMsg, 'error');
    } finally {
      setSavingProduct(false);
    }
  };

  // Hidden replacement file inputs
  const hiddenInputs = (
    <>
      <input
        ref={replacePhotoInputRef}
        type="file"
        accept=".jpg,.jpeg,.png,.webp,.avif,.gif,.svg,image/jpeg,image/png,image/webp,image/avif,image/gif,image/svg+xml"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file && replacingPhotoId) {
            handleReplacePhoto(file, replacingPhotoId);
          }
          setReplacingPhotoId(null);
        }}
      />
      <input
        ref={replaceVideoInputRef}
        type="file"
        accept=".mp4,.webm,video/mp4,video/webm"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file && replacingVideoId) {
            handleReplaceVideo(file, replacingVideoId);
          }
          setReplacingVideoId(null);
        }}
      />
    </>
  );

  // =========================================================================
  // STAGE 1: SIMPLE 2-FIELD AI PRODUCT MANAGER INTAKE VIEW
  // =========================================================================
  if (stage === 'intake') {
    const isUr = language === 'ur';
    const hasFailedUploads = uploadQueue.some((q) => q.status === 'failed');
    const activeUploadsCount = uploadQueue.filter(
      (q) =>
        q.status === 'waiting' ||
        q.status === 'compressing' ||
        q.status === 'uploading' ||
        q.status === 'processing'
    ).length;

    return (
      <div className="space-y-6">
        {hiddenInputs}

        {/* Page Header */}
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#F06A28]">
              {isUr ? 'نک زورا اسٹوڈیو' : 'NikZorah Studio'}
            </p>
            <h2 className="text-2xl font-semibold tracking-tight text-[#1E242B] dark:text-white mt-0.5">
              {isUr ? 'پروڈکٹ مینیجر' : 'PRODUCT MANAGER'}
            </h2>
            <p className="text-xs text-[#64748B] dark:text-[#9CA3AF] mt-1">
              {isUr
                ? 'تصاویر یا ویڈیوز اپلوڈ کریں، پروڈکٹ کا عنوان اور تفصیل درج کریں، پھر پیش نظارہ اور محفوظ کریں پر کلک کریں۔'
                : 'Upload product media, enter Product Title and Product Description, then click Preview & Save Directly.'}
            </p>
          </div>
          {(mediaItems.length > 0 ||
            videoItems.length > 0 ||
            productTitle.trim() ||
            productDescription.trim()) && (
            <button
              type="button"
              onClick={resetWorkspace}
              className="px-3 py-1.5 text-xs font-medium rounded-lg border border-[#E5E7EB] dark:border-white/10 text-[#64748B] hover:text-[#1E242B] dark:hover:text-white whitespace-nowrap shrink-0"
            >
              {isUr ? 'صاف کریں' : 'Clear Inputs'}
            </button>
          )}
        </div>

        {/* Saved Background Job Recovery Banner */}
        {resumedJobDoc && (
          <div className="rounded-xl border border-[#6366F1]/40 bg-[#EEF2FF]/70 dark:bg-[#6366F1]/15 p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-start gap-2.5 text-[#1E242B] dark:text-white">
              <Sparkles className="w-4 h-4 text-[#6366F1] shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold">
                  {isUr
                    ? `محفوظ شدہ AI سیشن ملا (${resumedJobDoc.status})`
                    : `Previous AI Background Job Found (${resumedJobDoc.status})`}
                </p>
                <p className="text-[11px] text-[#64748B] dark:text-[#9CA3AF] mt-0.5">
                  {resumedJobDoc.stageLabel} · {(resumedJobDoc.mediaItems || []).length}{' '}
                  {isUr ? 'میڈیا فائلیں' : 'media item(s)'}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleRestoreResumedJob}
                className="px-3.5 py-2 rounded-lg bg-[#6366F1] hover:bg-[#4F46E5] text-white font-semibold whitespace-nowrap shrink-0"
              >
                {isUr ? 'سیشن بحال کریں' : 'Resume AI Session'}
              </button>
              <button
                type="button"
                onClick={() => setResumedJobDoc(null)}
                className="px-3 py-2 rounded-lg border border-[#E5E7EB] dark:border-white/15 text-[#64748B] hover:text-[#1E242B] dark:hover:text-white whitespace-nowrap shrink-0"
              >
                {isUr ? 'برخاست کریں' : 'Dismiss'}
              </button>
            </div>
          </div>
        )}

        {/* Non-destructive AI Error Recovery Banner (preserves media & text) */}
        {aiErrorBanner && (
          <div className="rounded-xl border border-amber-300 dark:border-amber-700/60 bg-amber-50/80 dark:bg-amber-950/25 p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-start gap-2.5 text-amber-900 dark:text-amber-200">
              <FileWarning className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
              <div>
                <p className="font-semibold">
                  {isUr
                    ? 'AI تجزیہ عارضی طور پر رُک گیا — آپ کی اپلوڈ کردہ تصاویر اور تفصیلات محفوظ ہیں'
                    : 'AI Analysis Interrupted — Your Uploaded Media & Product Details Are Safe'}
                </p>
                <p className="text-[11px] opacity-90 mt-0.5">{aiErrorBanner}</p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleRetryAiJob}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#F06A28] hover:bg-[#D9581A] text-white font-semibold whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>{isUr ? 'دوبارہ کوشش کریں' : 'Retry AI'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setInlineEditing(true);
                  setStage('review');
                }}
                className="px-3.5 py-2 rounded-lg bg-[#1E242B] dark:bg-white text-white dark:text-[#0F1419] font-semibold whitespace-nowrap"
              >
                {isUr ? 'ڈرافٹ میں محفوظ کریں' : 'Continue in Draft Review'}
              </button>
            </div>
          </div>
        )}

        {/* ONLY TWO MAIN INPUT BOXES */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-stretch">
          {/* BOX 1: Upload Product Photos & Videos */}
          <section className={`${panelCls} p-5 sm:p-6 flex flex-col gap-4`}>
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-[#1E242B] dark:text-white">
                  {isUr ? 'پروڈکٹ کی تصاویر اور ویڈیوز اپلوڈ کریں' : 'Upload Product Photos & Videos'}
                </h3>
                <p className="text-[11px] text-[#64748B] mt-0.5">
                  {isUr
                    ? `خودکار WebP کمپریشن اور ریسپانسیو سائز (زیادہ سے زیادہ ${MAX_PRODUCT_IMAGES} تصاویر) · JPG, PNG, WEBP, AVIF, GIF, SVG, MP4, WEBM`
                    : `Auto-compressed to WebP responsive sizes (up to ${MAX_PRODUCT_IMAGES} photos) · JPG, PNG, WEBP, AVIF, GIF, SVG, MP4, WEBM`}
                </p>
              </div>
              <div className="text-right shrink-0" dir="ltr">
                <span
                  data-testid="product-image-counter"
                  className={`inline-block font-mono-tabular text-[11px] font-semibold px-2 py-0.5 rounded-md ${
                    isImageSelectionDisabled
                      ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300'
                      : 'bg-[#F8F9FB] text-[#1E242B] dark:bg-[#0D1117] dark:text-slate-200 border border-[#E5E7EB] dark:border-white/10'
                  }`}
                >
                  {formatProductImageCounter(orderedMediaItems.length)}
                </span>
                <p className="font-mono-tabular text-[10px] text-[#64748B] mt-0.5">
                  {videoItems.length} / {MAX_PRODUCT_VIDEOS} videos
                </p>
              </div>
            </div>

            {(isImageSelectionDisabled || mediaLimitError) && (
              <div
                role="alert"
                data-testid="product-image-limit-alert"
                className="px-3.5 py-2.5 rounded-xl border border-amber-300 dark:border-amber-700/60 bg-amber-50 dark:bg-amber-950/30 text-xs font-medium text-amber-900 dark:text-amber-200 flex items-center gap-2"
              >
                <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
                <span>{mediaLimitError || PRODUCT_IMAGE_LIMIT_MESSAGE}</span>
              </div>
            )}

            {/* Single Unified Drag & Drop Upload Zone */}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                if (!isImageSelectionDisabled) {
                  setIsDraggingMedia(true);
                }
              }}
              onDragLeave={() => setIsDraggingMedia(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDraggingMedia(false);
                const dropped = Array.from(e.dataTransfer.files || []);
                if (isImageSelectionDisabled) {
                  const hasDroppedImages = dropped.some((f) => validateMediaFile(f).kind === 'image');
                  if (hasDroppedImages) {
                    setMediaLimitError(PRODUCT_IMAGE_LIMIT_MESSAGE);
                    showToast(PRODUCT_IMAGE_LIMIT_MESSAGE, 'error');
                  }
                  const nonImageFiles = dropped.filter((f) => validateMediaFile(f).kind === 'video');
                  if (nonImageFiles.length > 0) {
                    processIncomingFiles(nonImageFiles);
                  }
                  return;
                }
                processIncomingFiles(dropped);
              }}
              onClick={() => {
                if (isImageSelectionDisabled) {
                  setMediaLimitError(PRODUCT_IMAGE_LIMIT_MESSAGE);
                  showToast(PRODUCT_IMAGE_LIMIT_MESSAGE, 'error');
                  return;
                }
                mediaInputRef.current?.click();
              }}
              role="button"
              aria-disabled={isImageSelectionDisabled}
              tabIndex={isImageSelectionDisabled ? -1 : 0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  if (isImageSelectionDisabled) {
                    setMediaLimitError(PRODUCT_IMAGE_LIMIT_MESSAGE);
                    showToast(PRODUCT_IMAGE_LIMIT_MESSAGE, 'error');
                    return;
                  }
                  mediaInputRef.current?.click();
                }
              }}
              className={`flex-1 min-h-[200px] rounded-xl border-2 border-dashed p-6 flex flex-col items-center justify-center text-center transition-colors ${
                isImageSelectionDisabled
                  ? 'border-amber-300 dark:border-amber-800/50 bg-[#F8F9FB]/70 dark:bg-[#0D1117]/60 opacity-65 cursor-not-allowed'
                  : isDraggingMedia
                  ? 'border-[#6366F1] bg-[#EEF2FF]/60 dark:bg-[#6366F1]/10 cursor-pointer'
                  : 'border-[#CBD5E1] dark:border-white/15 bg-[#F8F9FB] dark:bg-[#0D1117] hover:border-[#6366F1] cursor-pointer'
              }`}
            >
              <div className="w-12 h-12 rounded-xl bg-white dark:bg-[#161B22] border border-[#E5E7EB] dark:border-white/10 flex items-center justify-center text-[#6366F1] mb-3">
                <Upload className="w-5 h-5" />
              </div>
              <p className="text-sm font-semibold text-[#1E242B] dark:text-white">
                {isImageSelectionDisabled
                  ? PRODUCT_IMAGE_LIMIT_MESSAGE
                  : isUr
                  ? 'پروڈکٹ کی تصاویر یا ویڈیوز یہاں ڈراپ کریں'
                  : 'Drag & drop product photos or videos here'}
              </p>
              <p className="text-xs text-[#64748B] mt-1">
                {isImageSelectionDisabled
                  ? isUr
                    ? 'مزید تصاویر شامل کرنے کے لیے پہلے کوئی تصویر ہٹائیں۔'
                    : 'Remove an existing photo below if you want to upload a different image.'
                  : isUr
                  ? `یا ڈیوائس سے منتخب کریں (زیادہ سے زیادہ ${MAX_PRODUCT_IMAGES} تصاویر) · JPG, JPEG, PNG, WEBP, MP4, WEBM`
                  : `Select multiple images at once or add in batches (up to ${MAX_PRODUCT_IMAGES} images total)`}
              </p>
              <input
                ref={mediaInputRef}
                type="file"
                multiple
                disabled={isImageSelectionDisabled}
                accept=".jpg,.jpeg,.png,.webp,.avif,.gif,.svg,.mp4,.webm,image/jpeg,image/png,image/webp,image/avif,image/gif,image/svg+xml,video/mp4,video/webm"
                className="hidden"
                onChange={(e) => {
                  const files = Array.from(e.target.files || []);
                  e.target.value = '';
                  processIncomingFiles(files);
                }}
              />
            </div>

            {/* Real-Byte Upload Queue (WAITING / UPLOADING / PROCESSING / COMPLETED / FAILED) */}
            {uploadQueue.length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center justify-between text-[11px] text-[#64748B]">
                  <span className="font-medium">
                    {activeUploadsCount > 0
                      ? isUr
                        ? `${activeUploadsCount} فائل اپلوڈ ہو رہی ہے...`
                        : `Uploading ${activeUploadsCount} file(s)...`
                      : isUr
                      ? 'اپلوڈ اسٹیٹس'
                      : 'Upload Status'}
                  </span>
                  <div className="flex items-center gap-3">
                    {uploadQueue.some((q) => q.status === 'failed') && (
                      <button
                        type="button"
                        onClick={handleRetryAllFailed}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#F06A28] hover:underline"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>{isUr ? 'تمام ناکام دوبارہ کوشش کریں' : 'Retry All Failed'}</span>
                      </button>
                    )}
                    {uploadQueue.some((q) => q.status === 'completed') && (
                      <button
                        type="button"
                        onClick={() =>
                          setUploadQueue((prev) => prev.filter((q) => q.status !== 'completed'))
                        }
                        className="text-[11px] font-medium text-[#6366F1] hover:underline"
                      >
                        {isUr ? 'مکمل صاف کریں' : 'Clear completed'}
                      </button>
                    )}
                  </div>
                </div>

                {uploadQueue.map((item) => {
                  const mbDone = (item.bytesTransferred / (1024 * 1024)).toFixed(2);
                  const mbTotal = Math.max(0.01, item.totalBytes / (1024 * 1024)).toFixed(2);
                  const speedText = formatUploadSpeed(item.speedBytesPerSec);
                  const compPct = item.compressionProgress ?? 0;
                  const displayBarPct = item.status === 'compressing' ? compPct : item.progress;

                  const compressionSummary =
                    typeof item.originalSizeBytes === 'number' &&
                    typeof item.optimizedSizeBytes === 'number' &&
                    item.originalSizeBytes > 0
                      ? item.savedPercent && item.savedPercent > 0
                        ? `${formatByteLabel(item.originalSizeBytes)} -> ${formatByteLabel(item.optimizedSizeBytes)} · ${item.savedPercent}% saved`
                        : `${formatByteLabel(item.optimizedSizeBytes)} (WebP)`
                      : '';

                  const statusLabel =
                    item.status === 'waiting'
                      ? isUr
                        ? 'اپلوڈ کے لیے تیار ہے۔'
                        : 'Ready to optimize & upload.'
                      : item.status === 'compressing'
                      ? isUr
                        ? `WebP کمپریشن اور ریسپانسیو سائز تیار ہو رہے ہیں (${compPct}%)...`
                        : `Compressing & generating responsive variants (${compPct}%)...`
                      : item.status === 'processing'
                      ? item.kind === 'video'
                        ? isUr
                          ? 'ویڈیو پروسیس ہو رہی ہے...'
                          : 'Processing video...'
                        : isUr
                        ? 'تصویر پروسیس ہو رہی ہے...'
                        : 'Finalizing storage variants...'
                      : item.status === 'completed'
                      ? item.deduplicated
                        ? isUr
                          ? `اپلوڈ مکمل (${compressionSummary || 'موجودہ فائل دوبارہ استعمال کی گئی'})`
                          : `Uploaded${compressionSummary ? ` · ${compressionSummary}` : ' (reused)'}`
                        : isUr
                        ? `اپلوڈ مکمل${compressionSummary ? ` · ${compressionSummary}` : ''}`
                        : `Uploaded${compressionSummary ? ` · ${compressionSummary}` : ''}`
                      : item.status === 'failed'
                      ? item.errorMessage || (isUr ? 'اپلوڈ ناکام ہو گیا۔ دوبارہ کوشش کریں۔' : 'Upload failed. Please try again.')
                      : `Uploading variants · ${mbDone} / ${mbTotal} MB${speedText ? ` · ${speedText}` : ''}`;

                  const cardTone =
                    item.status === 'failed'
                      ? 'bg-red-50/75 dark:bg-red-950/25 border-red-200 dark:border-red-900/50'
                      : item.status === 'completed'
                      ? 'bg-emerald-50/70 dark:bg-emerald-950/20 border-emerald-200 dark:border-emerald-800/50'
                      : 'bg-[#F8F9FB] dark:bg-[#0D1117] border-[#E5E7EB] dark:border-white/10';

                  return (
                    <div
                      key={item.id}
                      className={`p-2.5 rounded-lg border space-y-1.5 text-[11px] ${cardTone}`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          {item.localPreviewUrl ? (
                            <img
                              src={item.localPreviewUrl}
                              alt={item.name}
                              className="w-8 h-8 rounded object-cover shrink-0 border border-[#E5E7EB] dark:border-white/10"
                            />
                          ) : item.kind === 'video' ? (
                            <div className="w-8 h-8 rounded bg-[#1E242B]/10 dark:bg-white/10 flex items-center justify-center shrink-0">
                              <Film className="w-4 h-4 text-[#F06A28]" />
                            </div>
                          ) : (
                            <div className="w-8 h-8 rounded bg-[#6366F1]/10 flex items-center justify-center shrink-0">
                              <ImageIcon className="w-4 h-4 text-[#6366F1]" />
                            </div>
                          )}

                          <div className="min-w-0">
                            <p className="truncate font-medium text-[#1E242B] dark:text-white">{item.name}</p>
                            <p
                              className={`text-[10px] font-mono-tabular truncate ${
                                item.status === 'failed'
                                  ? 'text-red-600 dark:text-red-400'
                                  : item.status === 'completed'
                                  ? 'text-emerald-700 dark:text-emerald-300'
                                  : item.status === 'compressing'
                                  ? 'text-amber-700 dark:text-amber-300'
                                  : 'text-[#64748B]'
                              }`}
                              dir={item.status === 'uploading' || item.status === 'completed' ? 'ltr' : undefined}
                            >
                              {item.status === 'failed' ? 'Upload failed. Please try again. ' : ''}
                              {statusLabel}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {item.status === 'failed' ? (
                            <>
                              <button
                                type="button"
                                onClick={() => handleRetryQueueItem(item.id)}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#F06A28] text-white font-semibold hover:bg-[#D9581A]"
                              >
                                <RotateCcw className="w-3 h-3" />
                                <span>{isUr ? 'دوبارہ' : 'Retry'}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  revokeBlobUrl(item.localPreviewUrl);
                                  setUploadQueue((prev) => prev.filter((q) => q.id !== item.id));
                                }}
                                aria-label="Dismiss failed upload"
                                className="text-[#64748B] hover:text-red-600 p-0.5"
                              >
                                <XCircle className="w-3.5 h-3.5" />
                              </button>
                            </>
                          ) : item.status === 'completed' ? (
                            <>
                              <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-300 font-semibold font-mono-tabular">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>100%</span>
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  revokeBlobUrl(item.localPreviewUrl);
                                  setUploadQueue((prev) => prev.filter((q) => q.id !== item.id));
                                }}
                                aria-label="Dismiss completed upload"
                                className="text-[#64748B] hover:text-[#1E242B] dark:hover:text-white p-0.5"
                              >
                                <XCircle className="w-3.5 h-3.5" />
                              </button>
                            </>
                          ) : (
                            <>
                              <span
                                className={`inline-flex items-center gap-1 font-mono-tabular font-semibold ${
                                  item.status === 'compressing' ? 'text-amber-600 dark:text-amber-300' : 'text-[#6366F1]'
                                }`}
                                dir="ltr"
                              >
                                {(item.status === 'compressing' || item.status === 'processing' || item.status === 'uploading') && (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                )}
                                <span>{displayBarPct}%</span>
                              </span>
                              <button
                                type="button"
                                onClick={() => handleCancelQueueItem(item.id)}
                                aria-label="Cancel upload"
                                title={isUr ? 'منسوخ کریں' : 'Cancel upload'}
                                className="text-[#64748B] hover:text-red-600 p-0.5"
                              >
                                <XCircle className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      </div>

                      {item.status !== 'failed' && (
                        <div className="w-full h-1.5 rounded-full bg-[#E5E7EB] dark:bg-white/10 overflow-hidden">
                          <div
                            className={`h-full transition-all duration-150 ${
                              item.status === 'completed'
                                ? 'bg-emerald-500'
                                : item.status === 'compressing'
                                ? 'bg-amber-500'
                                : item.status === 'processing'
                                ? 'bg-[#6366F1] animate-pulse'
                                : 'bg-[#6366F1]'
                            }`}
                            style={{ width: `${displayBarPct}%` }}
                          />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Uploaded Photos & Videos Previews with Set Cover / Reorder / Replace / Remove */}
            {(orderedMediaItems.length > 0 || videoItems.length > 0) && (
              <div className="space-y-3 pt-1">
                {orderedMediaItems.length > 0 && (
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5 max-h-[420px] overflow-y-auto pr-1">
                    {orderedMediaItems.map((m, idx) => {
                      const isMain =
                        m.role === 'Main Product Image' ||
                        (idx === 0 && !orderedMediaItems.some((item) => item.role === 'Main Product Image'));
                      return (
                      <div
                        key={m.id}
                        className={`group relative rounded-xl overflow-hidden border bg-[#F8F9FB] dark:bg-[#0D1117] ${
                          isMain
                            ? 'border-[#F06A28]'
                            : 'border-[#E5E7EB] dark:border-white/10'
                        }`}
                      >
                        <div className="aspect-square relative">
                          <SafeImage
                            src={m.thumbUrl || m.url}
                            alt={m.fileName || `Photo ${idx + 1}`}
                            className="w-full h-full object-cover"
                          />
                          <span className="absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded bg-black/70 text-white text-[9px] font-mono-tabular">
                            #{idx + 1}
                          </span>
                          {isMain && (
                            <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded bg-[#F06A28] text-white text-[10px] font-semibold">
                              {isUr ? 'کور تصویر' : 'Cover'}
                            </span>
                          )}
                          {typeof m.sizeBytes === 'number' && m.sizeBytes > 0 && (
                            <span
                              dir="ltr"
                              className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded bg-black/75 text-white text-[9px] font-mono-tabular"
                              title={
                                m.originalSizeBytes && m.savedPercent
                                  ? `Original: ${formatByteLabel(m.originalSizeBytes)} -> Optimized: ${formatByteLabel(m.sizeBytes)} (${m.savedPercent}% saved)`
                                  : undefined
                              }
                            >
                              {formatByteLabel(m.sizeBytes)}
                              {m.savedPercent && m.savedPercent > 0 ? ` · -${m.savedPercent}%` : ''}
                            </span>
                          )}
                        </div>
                        <div className="p-1.5 space-y-1 text-[10px]">
                          <div className="flex items-center justify-between gap-1">
                            <div className="flex items-center gap-1.5 min-w-0">
                              {!isMain && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleSetMainImage(m.id);
                                  }}
                                  className="text-[#F06A28] hover:underline font-medium shrink-0"
                                >
                                  {isUr ? 'کور بنائیں' : 'Set Cover'}
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setReplacingPhotoId(m.id);
                                  replacePhotoInputRef.current?.click();
                                }}
                                className="text-[#6366F1] hover:underline font-medium shrink-0"
                              >
                                {isUr ? 'تبدیل' : 'Replace'}
                              </button>
                            </div>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleRemoveMediaItem(m.id);
                              }}
                              aria-label="Remove photo"
                              className="text-red-500 hover:text-red-600 p-0.5 shrink-0"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                          {orderedMediaItems.length > 1 && (
                            <div className="flex items-center justify-between pt-0.5 border-t border-[#E5E7EB]/60 dark:border-white/5 text-[#64748B]">
                              <button
                                type="button"
                                disabled={idx === 0}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleMoveMediaItem(m.id, 'prev');
                                }}
                                aria-label="Move image earlier"
                                className="inline-flex items-center gap-0.5 hover:text-[#1E242B] dark:hover:text-white disabled:opacity-30"
                              >
                                <ArrowLeft className="w-3 h-3" />
                              </button>
                              <span className="font-mono-tabular text-[9px]">Order {idx + 1}</span>
                              <button
                                type="button"
                                disabled={idx === orderedMediaItems.length - 1}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleMoveMediaItem(m.id, 'next');
                                }}
                                aria-label="Move image later"
                                className="inline-flex items-center gap-0.5 hover:text-[#1E242B] dark:hover:text-white disabled:opacity-30"
                              >
                                <ArrowRight className="w-3 h-3" />
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                      );
                    })}
                  </div>
                )}

                {videoItems.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {videoItems.map((v) => (
                      <div
                        key={v.id}
                        className="rounded-xl overflow-hidden border border-[#E5E7EB] dark:border-white/10 bg-[#0D1117]"
                      >
                        <video
                          src={v.url}
                          poster={v.thumbUrl}
                          preload="metadata"
                          controls
                          className="w-full max-h-36 object-cover bg-black"
                        />
                        <div className="p-2 flex items-center justify-between gap-2 bg-white dark:bg-[#161B22] text-[11px]">
                          <span className="truncate text-[#64748B] flex items-center gap-1">
                            <Film className="w-3 h-3 text-[#F06A28] shrink-0" />
                            <span className="truncate">{v.fileName}</span>
                          </span>
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                setReplacingVideoId(v.id);
                                replaceVideoInputRef.current?.click();
                              }}
                              className="text-[#6366F1] hover:underline font-medium"
                            >
                              {isUr ? 'تبدیل' : 'Replace'}
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setVideoItems((prev) => prev.filter((item) => item.id !== v.id))
                              }
                              aria-label="Remove video"
                              className="text-red-500 hover:text-red-600"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </section>

          {/* BOX 2: ONLY TWO SIMPLE INPUT FIELDS (PRODUCT TITLE & PRODUCT DESCRIPTION) */}
          <section className={`${panelCls} p-5 sm:p-6 flex flex-col gap-4`}>
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-[#1E242B] dark:text-white">
                  {isUr ? 'پروڈکٹ کی معلومات' : 'Product Information'}
                </h3>
                <p className="text-[11px] text-[#64748B] mt-0.5">
                  {isUr
                    ? 'انگریزی یا اردو میں عنوان اور دستیاب تفصیلات اپنے الفاظ میں لکھیں'
                    : 'Enter Product Title and write all available details in your own words (English or اردو)'}
                </p>
              </div>
              <span className="font-mono-tabular text-[11px] text-[#64748B] shrink-0" dir="ltr">
                {productDescription.length} chars
              </span>
            </div>

            <div className="space-y-4 flex-1 flex flex-col">
              <div>
                <label
                  htmlFor="nz-product-category-select"
                  className="block text-[11px] font-semibold uppercase tracking-wider text-[#1E242B] dark:text-slate-200 mb-1.5"
                >
                  {isUr ? 'پروڈکٹ کیٹیگری' : 'Product Category'}{' '}
                  <span className="text-[#F06A28]" aria-hidden="true">*</span>
                </label>
                <select
                  id="nz-product-category-select"
                  required
                  value={form.productCategory}
                  onChange={(e) => {
                    const nextCat = e.target.value as ProductCategoryType | '';
                    setCategoryError(null);
                    setSaveErrorBanner(null);
                    setForm((prev) => ({
                      ...prev,
                      productCategory: nextCat,
                      categorySlug:
                        !prev.categorySlug ||
                        prev.categorySlug === 'fabrics' ||
                        prev.categorySlug === 'watches'
                          ? nextCat
                          : prev.categorySlug,
                    }));
                  }}
                  aria-invalid={Boolean(categoryError)}
                  className={`w-full px-3.5 py-2.5 text-sm rounded-xl border bg-[#F8F9FB] dark:bg-[#0D1117] text-[#1E242B] dark:text-white focus:outline-none focus:border-[#6366F1] ${
                    categoryError
                      ? 'border-red-400 dark:border-red-500/70'
                      : 'border-[#E5E7EB] dark:border-white/10'
                  }`}
                >
                  <option value="">
                    {isUr ? 'پروڈکٹ کیٹیگری منتخب کریں' : 'Select Product Category'}
                  </option>
                  <option value="fabrics">{isUr ? 'فیبرکس (Fabrics)' : 'Fabrics'}</option>
                  <option value="watches">{isUr ? 'گھڑیاں (Watches)' : 'Watches'}</option>
                </select>
                {categoryError && (
                  <p className="mt-1 text-[11px] text-red-600 dark:text-red-400" role="alert">
                    {categoryError}
                  </p>
                )}
              </div>

              <div>
                <label
                  htmlFor="nz-product-retail-price-input"
                  className="block text-[11px] font-semibold uppercase tracking-wider text-[#1E242B] dark:text-slate-200 mb-1.5"
                >
                  {isUr ? 'ریٹیل قیمت (PKR)' : 'RETAIL PRICE (PKR)'}
                </label>
                <div className="relative">
                  <span className="absolute inset-y-0 start-0 flex items-center ps-3.5 pointer-events-none text-xs font-semibold text-[#64748B] dark:text-[#94A3B8]">
                    PKR
                  </span>
                  <input
                    id="nz-product-retail-price-input"
                    type="number"
                    min="0.01"
                    step="any"
                    inputMode="decimal"
                    value={form.retailPrice}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val === '') {
                        if (e.target.validity?.badInput) {
                          setRetailPriceError(
                            isUr
                              ? 'صرف درست مثبت عدد درج کریں۔ منفی یا غلط الفاظ قابل قبول نہیں۔'
                              : 'Enter a valid positive number greater than 0. Negative values and invalid text are not allowed.'
                          );
                          return;
                        }
                        setRetailPriceError(null);
                        setForm((prev) => ({ ...prev, retailPrice: '' }));
                        return;
                      }
                      const normalized = val.replace(/,/g, '').trim();
                      if (
                        normalized.startsWith('-') ||
                        normalized.includes('-') ||
                        !/^\d+(\.\d+)?$/.test(normalized) ||
                        !Number.isFinite(Number(normalized)) ||
                        Number(normalized) <= 0
                      ) {
                        setRetailPriceError(
                          isUr
                            ? 'ریٹیل قیمت 0 سے زیادہ مثبت عدد ہونی چاہیے۔ منفی قیمت یا غلط تحریر قبول نہیں کی جائے گی۔'
                            : 'Retail price must be a valid positive number greater than 0. Negative values and invalid text are rejected.'
                        );
                        return;
                      }
                      setRetailPriceError(null);
                      setForm((prev) => ({ ...prev, retailPrice: normalized }));
                    }}
                    onKeyDown={(e) => {
                      if (e.key === '-' || e.key === '+' || e.key === 'e' || e.key === 'E') {
                        e.preventDefault();
                        setRetailPriceError(
                          isUr
                            ? 'صرف درست مثبت عدد درج کریں۔ منفی یا غلط الفاظ قابل قبول نہیں۔'
                            : 'Enter a valid positive number greater than 0. Negative values and invalid text are not allowed.'
                        );
                      }
                    }}
                    onPaste={(e) => {
                      const pasted = e.clipboardData.getData('text').replace(/,/g, '').trim();
                      if (
                        pasted !== '' &&
                        (!/^\d+(\.\d+)?$/.test(pasted) || !Number.isFinite(Number(pasted)) || Number(pasted) <= 0)
                      ) {
                        e.preventDefault();
                        setRetailPriceError(
                          isUr
                            ? 'ریٹیل قیمت 0 سے زیادہ مثبت عدد ہونی چاہیے۔ منفی قیمت یا غلط تحریر قبول نہیں کی جائے گی۔'
                            : 'Retail price must be a valid positive number greater than 0. Negative values and invalid text are rejected.'
                        );
                      }
                    }}
                    placeholder="Enter retail price in PKR"
                    aria-invalid={Boolean(retailPriceError)}
                    className={`w-full ps-14 pe-3.5 py-2.5 text-sm font-mono-tabular rounded-xl border bg-[#F8F9FB] dark:bg-[#0D1117] text-[#1E242B] dark:text-white focus:outline-none focus:border-[#6366F1] ${
                      retailPriceError
                        ? 'border-red-400 dark:border-red-500/70'
                        : 'border-[#E5E7EB] dark:border-white/10'
                    }`}
                  />
                </div>
                {retailPriceError && (
                  <p className="mt-1 text-[11px] text-red-600 dark:text-red-400" role="alert">
                    {retailPriceError}
                  </p>
                )}
              </div>

              <div>
                <label
                  htmlFor="nz-product-title-input"
                  className="block text-[11px] font-semibold uppercase tracking-wider text-[#1E242B] dark:text-slate-200 mb-1.5"
                >
                  {isUr ? 'پروڈکٹ کا عنوان' : 'PRODUCT TITLE'}
                </label>
                <input
                  id="nz-product-title-input"
                  type="text"
                  value={productTitle}
                  onChange={(e) => setProductTitle(e.target.value)}
                  maxLength={160}
                  placeholder={
                    isUr
                      ? 'مثلاً حسین ریہر ویلوٹ کلیکشن یا کڑھائی والا لان سوٹ...'
                      : 'Enter product title (e.g. Velvet Embroidered 3-Piece Suit)'
                  }
                  className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-[#E5E7EB] dark:border-white/10 bg-[#F8F9FB] dark:bg-[#0D1117] text-[#1E242B] dark:text-white focus:outline-none focus:border-[#6366F1]"
                />
              </div>

              <div className="flex-1 flex flex-col">
                <label
                  htmlFor="nz-product-description-input"
                  className="block text-[11px] font-semibold uppercase tracking-wider text-[#1E242B] dark:text-slate-200 mb-1.5"
                >
                  {isUr ? 'پروڈکٹ کی تفصیل' : 'PRODUCT DESCRIPTION'}
                </label>
                <textarea
                  id="nz-product-description-input"
                  value={productDescription}
                  onChange={(e) => setProductDescription(e.target.value)}
                  rows={10}
                  placeholder={
                    isUr
                      ? 'اپنے الفاظ میں پروڈکٹ کی تمام دستیاب تفصیلات لکھیں (انگریزی یا اردو)...'
                      : 'Describe all available product details in your own words (fabric, design, price, notes, or any message — English or اردو)...'
                  }
                  className="flex-1 w-full min-h-[210px] p-3.5 text-xs leading-relaxed rounded-xl border border-[#E5E7EB] dark:border-white/10 bg-[#F8F9FB] dark:bg-[#0D1117] text-[#1E242B] dark:text-white focus:outline-none focus:border-[#6366F1] resize-y"
                />
              </div>
            </div>
          </section>
        </div>

        {/* Live 5-Stage Non-Blocking Progress Tracker during AI Processing */}
        {analyzingAi && (
          <section className={`${panelCls} p-5 space-y-4 border-[#6366F1]/40`}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Loader2 className="w-4 h-4 animate-spin text-[#F06A28]" />
                <div>
                  <p className="text-xs font-semibold text-[#1E242B] dark:text-white">
                    {aiStatusStep || FIVE_STAGE_LABELS[Math.max(0, aiStageIndex - 1)]}
                    {activeJobStatus ? ` (${activeJobStatus})` : ''}
                  </p>
                  <p className="text-[11px] text-[#64748B]">
                    {isUr
                      ? 'بیک گراؤنڈ جاب محفوظ ہے — صفحہ ریفریش ہونے پر بھی کام ضائع نہیں ہوگا'
                      : 'Running safely in background job — persists if you refresh or inspect drafts'}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleProceedDirectlyToReview(false)}
                  className="px-3 py-1.5 rounded-lg border border-[#E5E7EB] dark:border-white/15 text-xs font-medium text-[#1E242B] dark:text-white hover:border-[#6366F1]"
                >
                  {isUr ? 'پیش نظارہ / محفوظ کریں' : 'Preview & Save Now'}
                </button>
                <button
                  type="button"
                  onClick={handleCancelAiJob}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-red-200 dark:border-red-900/40 text-xs font-medium text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"
                >
                  <XCircle className="w-3.5 h-3.5" />
                  <span>{isUr ? 'منسوخ کریں' : 'Cancel'}</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
              {FIVE_STAGE_LABELS.map((label, idx) => {
                const stepNum = idx + 1;
                const done = aiStageIndex > stepNum;
                const active = aiStageIndex === stepNum;
                return (
                  <div
                    key={label}
                    className={`p-2.5 rounded-xl border text-[11px] transition-colors ${
                      done
                        ? 'border-emerald-300 bg-emerald-50/70 text-emerald-800 dark:border-emerald-800/50 dark:bg-emerald-950/25 dark:text-emerald-300'
                        : active
                        ? 'border-[#F06A28] bg-[#FFF7ED] text-[#C2410C] dark:bg-[#F06A28]/15 dark:text-[#FDBA74] font-semibold'
                        : 'border-[#E5E7EB] dark:border-white/10 text-[#64748B]'
                    }`}
                  >
                    <p className="font-mono-tabular text-[10px] opacity-75">
                      0{stepNum}
                    </p>
                    <p className="mt-0.5 leading-snug">{label}</p>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* PRIMARY MANUAL PREVIEW & SAVE ACTION */}
        <div className="flex flex-col items-center gap-3 pt-1">
          <div className="flex flex-wrap items-center justify-center gap-3 w-full">
            <button
              type="button"
              disabled={analyzingAi || activeUploadsCount > 0}
              onClick={() => handleProceedDirectlyToReview(true)}
              className="w-full sm:w-auto min-w-[260px] inline-flex items-center justify-center gap-2.5 px-7 py-3.5 text-sm font-semibold rounded-xl bg-[#F06A28] hover:bg-[#D9581A] text-white shadow-sm disabled:opacity-55 transition-colors whitespace-nowrap"
            >
              {activeUploadsCount > 0 ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Eye className="w-4 h-4" />
              )}
              <span>
                {activeUploadsCount > 0
                  ? isUr
                    ? `اپلوڈ مکمل ہو رہا ہے (${activeUploadsCount})...`
                    : `Finishing Media Upload (${activeUploadsCount})...`
                  : isUr
                  ? 'پیش نظارہ اور محفوظ کریں'
                  : 'Preview & Save Directly'}
              </span>
            </button>
          </div>
          {hasFailedUploads && (
            <p className="text-[11px] text-red-600 dark:text-red-400">
              {isUr
                ? 'کچھ فائلیں اپلوڈ نہیں ہو سکیں — اوپر Retry بٹن دبائیں یا غیر ضروری فائل ہٹا دیں۔'
                : 'Some files failed to upload — use Retry above or dismiss before saving.'}
            </p>
          )}
        </div>
      </div>
    );
  }

  // =========================================================================
  // STAGE 2: AI-GENERATED LISTING PREVIEW, EDITING & APPROVAL VIEW
  // =========================================================================
  const previewTitle =
    previewLang === 'ur' && form.nameUr.trim()
      ? form.nameUr.trim()
      : form.nameEn.trim() || 'Untitled Product';
  const previewShort =
    previewLang === 'ur' && form.shortDescriptionUr.trim()
      ? form.shortDescriptionUr.trim()
      : form.shortDescriptionEn.trim();
  const previewFull =
    previewLang === 'ur' && form.descriptionUr.trim()
      ? form.descriptionUr.trim()
      : form.descriptionEn.trim();
  const previewMarketing =
    previewLang === 'ur' && form.marketingDescriptionUr.trim()
      ? form.marketingDescriptionUr.trim()
      : form.marketingDescriptionEn.trim();

  return (
    <div className="space-y-6">
      {hiddenInputs}

      {/* Top Header & Mode Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <button
            type="button"
            onClick={() => {
              if (editingProductId) {
                resetWorkspace();
              } else {
                setStage('intake');
              }
            }}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#64748B] hover:text-[#1E242B] dark:hover:text-white mb-1"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>{editingProductId ? 'Back to New AI Product Manager' : 'Back to Media & Product Input'}</span>
          </button>
          <h2 className="text-xl font-semibold text-[#1E242B] dark:text-white">
            {editingProductId ? `Edit Listing${form.code ? ` (${form.code})` : ''}` : 'AI PRODUCT MANAGER — Preview & Publish'}
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-[#E5E7EB] dark:border-white/10 overflow-hidden text-xs">
            <button
              type="button"
              onClick={() => setPreviewLang('en')}
              className={`px-3 py-1.5 font-medium ${
                previewLang === 'en'
                  ? 'bg-[#1E242B] text-white dark:bg-white dark:text-[#0F1419]'
                  : 'text-[#64748B]'
              }`}
            >
              English
            </button>
            <button
              type="button"
              onClick={() => setPreviewLang('ur')}
              className={`px-3 py-1.5 font-medium ${
                previewLang === 'ur'
                  ? 'bg-[#1E242B] text-white dark:bg-white dark:text-[#0F1419]'
                  : 'text-[#64748B]'
              }`}
            >
              اردو
            </button>
          </div>

          <button
            type="button"
            onClick={() => setInlineEditing((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
              inlineEditing
                ? 'border-[#6366F1] bg-[#EEF2FF] text-[#4F46E5] dark:bg-[#6366F1]/20 dark:text-[#A5B4FC]'
                : 'border-[#E5E7EB] dark:border-white/15 text-[#1E242B] dark:text-white hover:border-[#6366F1]'
            }`}
          >
            <Edit3 className="w-3.5 h-3.5" />
            <span>{inlineEditing ? 'Done Editing' : 'Edit Fields'}</span>
          </button>

          <button
            type="button"
            onClick={() => setShowAiEditor((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border border-[#E5E7EB] dark:border-white/15 text-[#1E242B] dark:text-white hover:border-[#6366F1] whitespace-nowrap shrink-0"
          >
            <Wand2 className="w-3.5 h-3.5 text-[#6366F1]" />
            <span>AI Refine</span>
          </button>

          <button
            type="button"
            onClick={() => setPreviewModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border border-[#E5E7EB] dark:border-white/15 text-[#1E242B] dark:text-white hover:border-[#F06A28] whitespace-nowrap shrink-0"
          >
            <Eye className="w-3.5 h-3.5 text-[#F06A28]" />
            <span>Preview Product</span>
          </button>
        </div>
      </div>

      {/* Minimal Title Check Only (zero missing-specification blockers or questions) */}
      {qualityReport.blockers.length > 0 && (
        <div className="rounded-xl border border-amber-300 dark:border-amber-700/60 bg-amber-50/70 dark:bg-amber-950/25 p-4 text-xs space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-semibold text-amber-900 dark:text-amber-300 flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>Product Title Required</span>
            </p>
            {!inlineEditing && (
              <button
                type="button"
                onClick={() => setInlineEditing(true)}
                className="text-xs font-semibold text-[#F06A28] hover:underline"
              >
                Edit Title
              </button>
            )}
          </div>
          {qualityReport.blockers.map((b) => (
            <p key={b.id} className="text-red-700 dark:text-red-300">
              • {b.message}
            </p>
          ))}
        </div>
      )}

      {showAiEditor && (
        <AiProductEditorPanel
          productDraft={form}
          originalSupplierDetails={buildCombinedAdminInput()}
          onApplyUpdates={handleApplyAiEdit}
          onClose={() => setShowAiEditor(false)}
        />
      )}

      {/* Main Preview & Editing Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Column: Media Gallery & Video Management */}
        <section className={`${panelCls} lg:col-span-5 p-5 space-y-4`}>
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-[#1E242B] dark:text-white flex items-center gap-1.5">
                <ImageIcon className="w-4 h-4 text-[#6366F1]" />
                <span>Media Gallery</span>
              </h3>
              <p
                data-testid="review-image-counter"
                className="text-[11px] font-mono-tabular text-[#64748B] mt-0.5"
              >
                {formatProductImageCounter(orderedMediaItems.length)} · {videoItems.length} / {MAX_PRODUCT_VIDEOS} videos
              </p>
            </div>
            <label
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold rounded-lg border ${
                isImageSelectionDisabled
                  ? 'border-amber-300 dark:border-amber-800/50 bg-amber-50/70 dark:bg-amber-950/20 text-amber-800 dark:text-amber-300 opacity-65 cursor-not-allowed'
                  : 'border-[#E5E7EB] dark:border-white/15 hover:border-[#6366F1] cursor-pointer'
              }`}
            >
              <Plus className="w-3.5 h-3.5 text-[#6366F1]" />
              <span>{isImageSelectionDisabled ? 'Limit Reached' : 'Add Media'}</span>
              <input
                type="file"
                multiple
                disabled={isImageSelectionDisabled}
                accept=".jpg,.jpeg,.png,.webp,.avif,.gif,.svg,.mp4,.webm,image/jpeg,image/png,image/webp,image/avif,image/gif,image/svg+xml,video/mp4,video/webm"
                className="hidden"
                onChange={(e) => {
                  const files = Array.from(e.target.files || []);
                  e.target.value = '';
                  processIncomingFiles(files);
                }}
              />
            </label>
          </div>

          {(isImageSelectionDisabled || mediaLimitError) && (
            <div
              role="alert"
              data-testid="review-image-limit-alert"
              className="px-3 py-2 rounded-lg border border-amber-300 dark:border-amber-700/60 bg-amber-50 dark:bg-amber-950/30 text-[11px] font-medium text-amber-900 dark:text-amber-200 flex items-center gap-2"
            >
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
              <span>{mediaLimitError || PRODUCT_IMAGE_LIMIT_MESSAGE}</span>
            </div>
          )}

          {uploadQueue.length > 0 && (
            <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
              {uploadQueue.map((item) => {
                const mbDone = (item.bytesTransferred / (1024 * 1024)).toFixed(2);
                const mbTotal = Math.max(0.01, item.totalBytes / (1024 * 1024)).toFixed(2);
                const speedText = formatUploadSpeed(item.speedBytesPerSec);
                const compPct = item.compressionProgress ?? 0;
                const displayBarPct = item.status === 'compressing' ? compPct : item.progress;
                return (
                  <div
                    key={item.id}
                    className={`p-2 rounded-lg border space-y-1 text-[11px] ${
                      item.status === 'failed'
                        ? 'bg-red-50/75 dark:bg-red-950/25 border-red-200 dark:border-red-900/50'
                        : item.status === 'completed'
                        ? 'bg-emerald-50/70 dark:bg-emerald-950/20 border-emerald-200 dark:border-emerald-800/50'
                        : 'bg-[#F8F9FB] dark:bg-[#0D1117] border-[#E5E7EB] dark:border-white/10'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-medium text-[#1E242B] dark:text-white">{item.name}</span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {item.status === 'failed' ? (
                          <button
                            type="button"
                            onClick={() => handleRetryQueueItem(item.id)}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#F06A28] text-white font-semibold"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>Retry</span>
                          </button>
                        ) : item.status === 'completed' ? (
                          <button
                            type="button"
                            onClick={() =>
                              setUploadQueue((prev) => prev.filter((q) => q.id !== item.id))
                            }
                            className="text-emerald-700 dark:text-emerald-300 font-semibold font-mono-tabular"
                          >
                            100% ×
                          </button>
                        ) : (
                          <>
                            <span className="font-mono-tabular text-[#6366F1] font-semibold" dir="ltr">
                              {displayBarPct}%
                            </span>
                            <button
                              type="button"
                              onClick={() => handleCancelQueueItem(item.id)}
                              aria-label="Cancel upload"
                              className="text-[#64748B] hover:text-red-600"
                            >
                              <XCircle className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                    <p
                      className={`text-[10px] font-mono-tabular truncate ${
                        item.status === 'failed' ? 'text-red-600 dark:text-red-400' : 'text-[#64748B]'
                      }`}
                    >
                      {item.status === 'waiting'
                        ? 'Ready to upload.'
                        : item.status === 'compressing'
                        ? `Compressing & preparing variants (${compPct}%)...`
                        : item.status === 'processing'
                        ? item.kind === 'video'
                          ? 'Processing video...'
                          : 'Processing image...'
                        : item.status === 'completed'
                        ? 'Upload completed successfully'
                        : item.status === 'failed'
                        ? `Upload failed. Please try again. ${item.errorMessage || ''}`
                        : `${mbDone} / ${mbTotal} MB${speedText ? ` · ${speedText}` : ''}`}
                    </p>
                    {item.status !== 'failed' && (
                      <div className="w-full h-1 rounded-full bg-[#E5E7EB] dark:bg-white/10 overflow-hidden">
                        <div
                          className={`h-full transition-all ${
                            item.status === 'completed' ? 'bg-emerald-500' : 'bg-[#6366F1]'
                          }`}
                          style={{ width: `${displayBarPct}%` }}
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {orderedMediaItems.length === 0 ? (
            <div className="aspect-[4/3] rounded-xl border border-dashed border-[#E5E7EB] dark:border-white/15 flex items-center justify-center text-xs text-[#64748B]">
              No product photos uploaded yet.
            </div>
          ) : (
            <div className="space-y-3">
              <div className="aspect-[4/5] rounded-xl overflow-hidden bg-[#F7F6F4] dark:bg-[#0D1117] border border-[#E5E7EB] dark:border-white/10 relative">
                <SafeImage
                  src={orderedMediaItems[0].url}
                  alt={previewTitle}
                  className="w-full h-full object-cover"
                />
                <span className="absolute bottom-2.5 left-2.5 px-2.5 py-1 rounded-md bg-black/75 text-white text-[11px] font-medium">
                  Cover · {orderedMediaItems[0].role}
                </span>
              </div>

              <div className="space-y-2 max-h-96 overflow-y-auto pr-1">
                {orderedMediaItems.map((m, idx) => {
                  const isCover =
                    m.role === 'Main Product Image' ||
                    (idx === 0 && !orderedMediaItems.some((item) => item.role === 'Main Product Image'));
                  return (
                  <div
                    key={m.id}
                    className={`flex items-center gap-2.5 p-2 rounded-xl border bg-[#F8F9FB] dark:bg-[#0D1117] ${
                      isCover ? 'border-[#F06A28]/70' : 'border-[#E5E7EB] dark:border-white/10'
                    }`}
                  >
                    <div className="relative shrink-0">
                      <SafeImage
                        src={m.thumbUrl || m.url}
                        alt={m.role}
                        className="w-12 h-12 rounded-lg object-cover"
                      />
                      <span className="absolute -top-1 -left-1 px-1 rounded bg-[#1E242B] text-white text-[9px] font-mono-tabular">
                        #{idx + 1}
                      </span>
                    </div>
                    <div className="flex-1 min-w-0 space-y-1">
                      <div className="flex items-center gap-1.5">
                        <select
                          value={m.role}
                          onChange={(e) =>
                            handleChangeMediaRole(m.id, e.target.value as ProductImageRole)
                          }
                          className="w-full px-2 py-1 text-[11px] rounded-md border border-[#E5E7EB] dark:border-white/10 bg-white dark:bg-[#161B22] text-[#1E242B] dark:text-white"
                        >
                          {IMAGE_ROLES.map((role) => (
                            <option key={role} value={role}>
                              {role}
                            </option>
                          ))}
                        </select>
                        {isCover && (
                          <span className="px-1.5 py-0.5 rounded bg-[#F06A28]/15 text-[#F06A28] text-[10px] font-semibold shrink-0">
                            Cover
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-3 text-[10px]">
                        {!isCover && (
                          <button
                            type="button"
                            onClick={() => handleSetMainImage(m.id)}
                            className="text-[#F06A28] hover:underline font-medium"
                          >
                            Set Cover
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => handleMoveMediaItem(m.id, 'prev')}
                          aria-label={`Move photo ${idx + 1} up`}
                          className="inline-flex items-center gap-0.5 text-[#64748B] hover:text-[#1E242B] dark:hover:text-white disabled:opacity-30 font-medium"
                        >
                          <ArrowUp className="w-3 h-3" />
                          <span>Up</span>
                        </button>
                        <button
                          type="button"
                          disabled={idx === orderedMediaItems.length - 1}
                          onClick={() => handleMoveMediaItem(m.id, 'next')}
                          aria-label={`Move photo ${idx + 1} down`}
                          className="inline-flex items-center gap-0.5 text-[#64748B] hover:text-[#1E242B] dark:hover:text-white disabled:opacity-30 font-medium"
                        >
                          <ArrowDown className="w-3 h-3" />
                          <span>Down</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setReplacingPhotoId(m.id);
                            replacePhotoInputRef.current?.click();
                          }}
                          className="text-[#6366F1] hover:underline font-medium"
                        >
                          Replace
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemoveMediaItem(m.id)}
                          className="text-red-500 hover:underline font-medium"
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  </div>
                  );
                })}
              </div>
            </div>
          )}

          {videoItems.length > 0 && (
            <div className="space-y-2.5 pt-2 border-t border-[#E5E7EB] dark:border-white/10">
              <p className="text-xs font-semibold text-[#1E242B] dark:text-white flex items-center gap-1.5">
                <Film className="w-3.5 h-3.5 text-[#F06A28]" />
                <span>Product Videos ({videoItems.length})</span>
              </p>
              {videoItems.map((v) => (
                <div
                  key={v.id}
                  className="rounded-xl overflow-hidden border border-[#E5E7EB] dark:border-white/10"
                >
                  <video src={v.url} controls className="w-full max-h-44 bg-black" />
                  <div className="px-3 py-1.5 flex items-center justify-between text-[11px] bg-[#F8F9FB] dark:bg-[#0D1117]">
                    <span className="truncate text-[#64748B]">{v.fileName}</span>
                    <div className="flex items-center gap-2.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setReplacingVideoId(v.id);
                          replaceVideoInputRef.current?.click();
                        }}
                        className="text-[#6366F1] hover:underline font-medium"
                      >
                        Replace
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setVideoItems((prev) => prev.filter((item) => item.id !== v.id))
                        }
                        className="text-red-500 hover:underline font-medium"
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Right Column: Organized Listing Preview & Inline Editing */}
        <div className="lg:col-span-7 space-y-5">
          {/* Core Bilingual Product Title & Optional Details Drawer */}
          <section className={`${panelCls} p-5 sm:p-6 space-y-5`}>
            {inlineEditing ? (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-[#1E242B] dark:text-white">
                    Product Title (English &amp; اردو)
                  </h3>
                  <button
                    type="button"
                    onClick={() => setShowOptionalDetails((v) => !v)}
                    className="text-[11px] font-semibold text-[#6366F1] hover:underline"
                  >
                    {showOptionalDetails
                      ? 'Hide Optional Storefront Details'
                      : 'Show Optional Storefront Details (Category, Price, Stock, SKU)'}
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                  <div>
                    <label
                      htmlFor="nz-review-product-category-select"
                      className="text-[11px] text-[#64748B] block mb-1"
                    >
                      Product Category {!editingProductId ? '*' : ''}
                    </label>
                    <select
                      id="nz-review-product-category-select"
                      value={form.productCategory}
                      onChange={(e) => {
                        const nextCat = e.target.value as ProductCategoryType | '';
                        setCategoryError(null);
                        setSaveErrorBanner(null);
                        setForm((prev) => ({
                          ...prev,
                          productCategory: nextCat,
                          categorySlug:
                            !prev.categorySlug ||
                            prev.categorySlug === 'fabrics' ||
                            prev.categorySlug === 'watches'
                              ? nextCat
                              : prev.categorySlug,
                        }));
                      }}
                      className={inputCls}
                    >
                      <option value="">Select Product Category</option>
                      <option value="fabrics">Fabrics</option>
                      <option value="watches">Watches</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-[11px] text-[#64748B] block mb-1">Product Title (English)</label>
                    <input
                      value={form.nameEn}
                      onChange={(e) => setForm({ ...form, nameEn: e.target.value })}
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-[#64748B] block mb-1">Product Title (اردو)</label>
                    <input
                      dir="rtl"
                      value={form.nameUr}
                      onChange={(e) => setForm({ ...form, nameUr: e.target.value })}
                      className={inputCls}
                    />
                  </div>
                </div>

                {showOptionalDetails && (
                  <div className="pt-3 border-t border-[#E5E7EB] dark:border-white/10 space-y-4 text-xs">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="text-[11px] text-[#64748B] block mb-1">Category (Optional)</label>
                        <select
                          value={form.categorySlug}
                          onChange={(e) =>
                            setForm({ ...form, categorySlug: e.target.value, subcategorySlug: '' })
                          }
                          className={inputCls}
                        >
                          <option value="">Unspecified / General</option>
                          {catOptions.map((c) => (
                            <option key={c.slug} value={c.slug}>
                              {c.nameEn}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="text-[11px] text-[#64748B] block mb-1">Subcategory (Optional)</label>
                        <select
                          value={form.subcategorySlug}
                          onChange={(e) => setForm({ ...form, subcategorySlug: e.target.value })}
                          className={inputCls}
                        >
                          <option value="">None</option>
                          {activeSubOptions.map((s) => (
                            <option key={s.slug} value={s.slug}>
                              {s.nameEn}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="text-[11px] text-[#64748B] block mb-1">SKU / Code (Optional)</label>
                        <input
                          value={form.code}
                          onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })}
                          placeholder="Optional"
                          className={`${inputCls} font-mono-tabular`}
                        />
                      </div>
                      <div>
                        <label className="text-[11px] text-[#64748B] block mb-1">Brand (Optional)</label>
                        <input
                          value={form.brand}
                          onChange={(e) => setForm({ ...form, brand: e.target.value })}
                          placeholder="Optional"
                          className={inputCls}
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label
                          htmlFor="nz-review-retail-price-input"
                          className="text-[11px] text-[#64748B] block mb-1"
                        >
                          Retail Price (PKR)
                        </label>
                        <div className="relative">
                          <span className="absolute inset-y-0 start-0 flex items-center ps-2.5 pointer-events-none text-[11px] font-semibold text-[#64748B]">
                            PKR
                          </span>
                          <input
                            id="nz-review-retail-price-input"
                            type="number"
                            min="0.01"
                            step="any"
                            inputMode="decimal"
                            value={form.retailPrice}
                            onChange={(e) => {
                              const val = e.target.value;
                              if (val === '') {
                                if (e.target.validity?.badInput) {
                                  setRetailPriceError(
                                    'Enter a valid positive number greater than 0. Negative values and invalid text are not allowed.'
                                  );
                                  return;
                                }
                                setRetailPriceError(null);
                                setForm((prev) => ({ ...prev, retailPrice: '' }));
                                return;
                              }
                              const normalized = val.replace(/,/g, '').trim();
                              if (
                                normalized.startsWith('-') ||
                                normalized.includes('-') ||
                                !/^\d+(\.\d+)?$/.test(normalized) ||
                                !Number.isFinite(Number(normalized)) ||
                                Number(normalized) <= 0
                              ) {
                                setRetailPriceError(
                                  'Retail price must be a valid positive number greater than 0. Negative values and invalid text are rejected.'
                                );
                                return;
                              }
                              setRetailPriceError(null);
                              setForm((prev) => ({ ...prev, retailPrice: normalized }));
                            }}
                            onKeyDown={(e) => {
                              if (e.key === '-' || e.key === '+' || e.key === 'e' || e.key === 'E') {
                                e.preventDefault();
                                setRetailPriceError(
                                  'Enter a valid positive number greater than 0. Negative values and invalid text are not allowed.'
                                );
                              }
                            }}
                            onPaste={(e) => {
                              const pasted = e.clipboardData.getData('text').replace(/,/g, '').trim();
                              if (
                                pasted !== '' &&
                                (!/^\d+(\.\d+)?$/.test(pasted) || !Number.isFinite(Number(pasted)) || Number(pasted) <= 0)
                              ) {
                                e.preventDefault();
                                setRetailPriceError(
                                  'Retail price must be a valid positive number greater than 0. Negative values and invalid text are rejected.'
                                );
                              }
                            }}
                            placeholder="Enter retail price in PKR"
                            className={`${inputCls} ps-11 font-mono-tabular ${
                              retailPriceError ? 'border-red-400 dark:border-red-500/70' : ''
                            }`}
                          />
                        </div>
                        {retailPriceError && (
                          <p className="mt-1 text-[10px] text-red-600 dark:text-red-400" role="alert">
                            {retailPriceError}
                          </p>
                        )}
                      </div>
                      <div>
                        <label className="text-[11px] text-[#64748B] block mb-1">Sale Price PKR (Optional)</label>
                        <input
                          type="number"
                          min={0}
                          value={form.salePrice}
                          onChange={(e) => setForm({ ...form, salePrice: e.target.value })}
                          placeholder="Optional"
                          className={`${inputCls} font-mono-tabular`}
                        />
                      </div>
                      <div>
                        <label className="text-[11px] text-[#64748B] block mb-1">Stock Qty (Optional)</label>
                        <input
                          type="number"
                          min={0}
                          value={form.stockQuantity}
                          onChange={(e) => setForm({ ...form, stockQuantity: e.target.value })}
                          placeholder="Optional"
                          className={`${inputCls} font-mono-tabular`}
                        />
                      </div>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-4" dir={previewLang === 'ur' ? 'rtl' : 'ltr'}>
                {[form.code, form.brand, form.collectionName, form.productCategory || form.categorySlug, form.subcategorySlug].some(Boolean) && (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono-tabular text-[#64748B]">
                    <span>
                      {[form.code, form.brand, form.collectionName, form.productCategory || form.categorySlug, form.subcategorySlug]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                    <span>
                      {[form.pieceType || form.productType, form.season].filter(Boolean).join(' · ')}
                    </span>
                  </div>
                )}

                <div>
                  <h3 className="font-display text-2xl font-semibold text-[#1E242B] dark:text-white">
                    {previewTitle}
                  </h3>
                  {previewLang === 'en' && form.nameUr.trim() && (
                    <p className="text-sm text-[#64748B] mt-1" dir="rtl">
                      {form.nameUr}
                    </p>
                  )}
                </div>

                {(Number(form.retailPrice) > 0 || form.stockQuantity !== '') && (
                  <div className="grid grid-cols-2 gap-3 pt-2 border-t border-[#E5E7EB] dark:border-white/10 text-xs" dir="ltr">
                    <div>
                      <p className="text-[11px] text-[#64748B]">Retail Price</p>
                      <p className="font-mono-tabular font-semibold text-[#1E242B] dark:text-white">
                        {Number(form.retailPrice) > 0
                          ? `PKR ${Number(form.retailPrice).toLocaleString()}`
                          : 'Price on Request'}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-[#64748B]">Stock</p>
                      <p className="font-mono-tabular font-semibold text-[#1E242B] dark:text-white">
                        {form.stockQuantity !== '' ? `${form.stockQuantity} pcs` : 'Available'}
                      </p>
                    </div>
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Confirmed Specs & Visual Traits (only rendered when populated or editing) */}
          {(() => {
            const specRows = [
              ['Shirt Fabric', form.shirtFabric || form.fabric],
              ['Dupatta Fabric', form.dupattaFabric],
              ['Trouser Fabric', form.trouserFabric],
              ['Fabric Quality', form.fabricQuality],
              ['Measurements', form.fabricMeasurements],
              ['Neckline', form.neckDesign],
              ['Embroidery', form.embroideryDetails],
              ['Sleeves / Back', [form.sleevesDetails, form.backDesign].filter(Boolean).join(' · ')],
              ['Components', form.components],
            ].filter(([, val]) => Boolean(val && String(val).trim()));

            const visualRows = visualAnalysis
              ? [
                  ['Presentation', visualAnalysis.clothingType],
                  ['Surface Texture', visualAnalysis.visibleFabricAppearance],
                  ['Visible Colors', (visualAnalysis.colors || []).join(', ')],
                  ['Visible Embroidery', visualAnalysis.visibleEmbroidery],
                  ['Printed Patterns', visualAnalysis.printedPatterns],
                  ['Design Style', visualAnalysis.designStyle],
                  ['Dupatta Appearance', visualAnalysis.dupattaAppearance],
                  ['Trouser Appearance', visualAnalysis.trouserAppearance],
                ].filter(([, val]) => Boolean(val && String(val).trim()))
              : [];

            if (!inlineEditing && specRows.length === 0 && visualRows.length === 0) {
              return null;
            }

            return (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {(inlineEditing || specRows.length > 0) && (
                  <section className={`${panelCls} p-5 space-y-3`}>
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                      Provided Specifications
                    </h4>
                    {inlineEditing ? (
                      <div className="space-y-2.5 text-xs">
                        <input
                          value={form.shirtFabric}
                          onChange={(e) => setForm({ ...form, shirtFabric: e.target.value })}
                          placeholder="Shirt Fabric (optional)"
                          className={inputCls}
                        />
                        <input
                          value={form.dupattaFabric}
                          onChange={(e) => setForm({ ...form, dupattaFabric: e.target.value })}
                          placeholder="Dupatta Fabric (optional)"
                          className={inputCls}
                        />
                        <input
                          value={form.trouserFabric}
                          onChange={(e) => setForm({ ...form, trouserFabric: e.target.value })}
                          placeholder="Trouser Fabric (optional)"
                          className={inputCls}
                        />
                        <input
                          value={form.fabricQuality}
                          onChange={(e) => setForm({ ...form, fabricQuality: e.target.value })}
                          placeholder="Fabric Quality (optional)"
                          className={inputCls}
                        />
                        <input
                          value={form.fabricMeasurements}
                          onChange={(e) => setForm({ ...form, fabricMeasurements: e.target.value })}
                          placeholder="Measurements (optional)"
                          className={inputCls}
                        />
                        <input
                          value={form.neckDesign}
                          onChange={(e) => setForm({ ...form, neckDesign: e.target.value })}
                          placeholder="Neck Design (optional)"
                          className={inputCls}
                        />
                        <input
                          value={form.embroideryDetails}
                          onChange={(e) => setForm({ ...form, embroideryDetails: e.target.value })}
                          placeholder="Embroidery Details (optional)"
                          className={inputCls}
                        />
                        <input
                          value={form.sleevesDetails}
                          onChange={(e) => setForm({ ...form, sleevesDetails: e.target.value })}
                          placeholder="Sleeves / Front / Back Notes (optional)"
                          className={inputCls}
                        />
                        <input
                          value={form.components}
                          onChange={(e) => setForm({ ...form, components: e.target.value })}
                          placeholder="Product Components (optional)"
                          className={inputCls}
                        />
                      </div>
                    ) : (
                      <dl className="space-y-2 text-xs">
                        {specRows.map(([label, val]) => (
                          <div key={String(label)} className="flex justify-between gap-2 border-b border-[#E5E7EB]/60 dark:border-white/5 pb-1.5">
                            <dt className="text-[#64748B] shrink-0">{label}</dt>
                            <dd className="font-medium text-right text-[#1E242B] dark:text-white">
                              {val}
                            </dd>
                          </div>
                        ))}
                      </dl>
                    )}
                  </section>
                )}

                {visualRows.length > 0 && (
                  <section className={`${panelCls} p-5 space-y-3`}>
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-[#6366F1]">
                      AI-Observed Visual Traits (From Media)
                    </h4>
                    <dl className="space-y-2 text-xs">
                      {visualRows.map(([label, val]) => (
                        <div key={String(label)} className="flex justify-between gap-2 border-b border-[#E5E7EB]/60 dark:border-white/5 pb-1.5">
                          <dt className="text-[#64748B] shrink-0">{label}</dt>
                          <dd className="font-medium text-right text-[#1E242B] dark:text-white">
                            {val}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </section>
                )}
              </div>
            );
          })()}

          {/* Bilingual Descriptions, Product Features & SEO Metadata */}
          <section className={`${panelCls} p-5 sm:p-6 space-y-4`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <h4 className="text-sm font-semibold text-[#1E242B] dark:text-white">
                  Product Descriptions (EN &amp; اردو), Features &amp; SEO
                </h4>
                {aiCacheHit && (
                  <span
                    dir="ltr"
                    className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-sky-100 text-sky-800 dark:bg-sky-950/40 dark:text-sky-300"
                  >
                    CACHED
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={regeneratingDesc}
                  onClick={handleRegenerateDescriptions}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#E5E7EB] dark:border-white/10 hover:border-[#6366F1] disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${regeneratingDesc ? 'animate-spin' : ''}`} />
                  <span>
                    {regeneratingDesc ? 'Regenerating...' : 'Regenerate Bilingual Copy'}
                  </span>
                </button>
              </div>
            </div>

            {inlineEditing ? (
              <div className="space-y-3 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-[11px] text-[#64748B] block mb-1">
                      Short Description (English)
                    </label>
                    <textarea
                      rows={2}
                      value={form.shortDescriptionEn}
                      onChange={(e) => setForm({ ...form, shortDescriptionEn: e.target.value })}
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-[#64748B] block mb-1">
                      Short Description (اردو)
                    </label>
                    <textarea
                      dir="rtl"
                      rows={2}
                      value={form.shortDescriptionUr}
                      onChange={(e) => setForm({ ...form, shortDescriptionUr: e.target.value })}
                      className={inputCls}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-[11px] text-[#64748B] block mb-1">
                      Product Description (English)
                    </label>
                    <textarea
                      rows={4}
                      value={form.descriptionEn}
                      onChange={(e) => setForm({ ...form, descriptionEn: e.target.value })}
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-[#64748B] block mb-1">
                      Product Description (اردو)
                    </label>
                    <textarea
                      dir="rtl"
                      rows={4}
                      value={form.descriptionUr}
                      onChange={(e) => setForm({ ...form, descriptionUr: e.target.value })}
                      className={inputCls}
                    />
                  </div>
                </div>

                <div>
                  <label className="text-[11px] text-[#64748B] block mb-1">
                    Product Features (one bullet point per line)
                  </label>
                  <textarea
                    rows={4}
                    value={form.featuresText}
                    onChange={(e) => setForm({ ...form, featuresText: e.target.value })}
                    placeholder="One feature per line..."
                    className={inputCls}
                  />
                </div>

                <div>
                  <label className="text-[11px] text-[#64748B] block mb-1">
                    Social Media Marketing Caption
                  </label>
                  <textarea
                    rows={2}
                    value={form.marketingDescriptionEn}
                    onChange={(e) => setForm({ ...form, marketingDescriptionEn: e.target.value })}
                    className={inputCls}
                  />
                </div>

                <div className="pt-2 border-t border-[#E5E7EB] dark:border-white/10 space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="text-[11px] text-[#64748B] block mb-1">SEO Title</label>
                      <input
                        value={form.seoTitleEn}
                        onChange={(e) => setForm({ ...form, seoTitleEn: e.target.value })}
                        placeholder="Auto-filled from product title"
                        className={inputCls}
                      />
                    </div>
                    <div>
                      <label className="text-[11px] text-[#64748B] block mb-1">SEO Description</label>
                      <input
                        value={form.seoDescriptionEn}
                        onChange={(e) => setForm({ ...form, seoDescriptionEn: e.target.value })}
                        className={inputCls}
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="text-[11px] text-[#64748B] block mb-1">
                        SEO Keywords (comma separated)
                      </label>
                      <input
                        value={form.seoKeywordsEn}
                        onChange={(e) => setForm({ ...form, seoKeywordsEn: e.target.value })}
                        className={inputCls}
                      />
                    </div>
                    <div>
                      <label className="text-[11px] text-[#64748B] block mb-1">
                        Product Colors (comma separated)
                      </label>
                      <input
                        value={form.colorsText}
                        onChange={(e) => setForm({ ...form, colorsText: e.target.value })}
                        className={inputCls}
                      />
                    </div>
                    <div>
                      <label className="text-[11px] text-[#64748B] block mb-1">
                        Product Tags (comma separated)
                      </label>
                      <input
                        value={form.tagsText}
                        onChange={(e) => setForm({ ...form, tagsText: e.target.value })}
                        className={inputCls}
                      />
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-3 text-xs" dir={previewLang === 'ur' ? 'rtl' : 'ltr'}>
                {previewShort && (
                  <p className="p-3 rounded-xl bg-[#F8F9FB] dark:bg-[#0D1117] text-[#1E242B] dark:text-slate-200 leading-relaxed">
                    {previewShort}
                  </p>
                )}
                {previewFull && (
                  <p className="text-[#475569] dark:text-[#94A3B8] leading-relaxed whitespace-pre-line">
                    {previewFull}
                  </p>
                )}
                {parsedFeatures.length > 0 && (
                  <div className="p-3 rounded-xl bg-[#F8F9FB] dark:bg-[#0D1117] border border-[#E5E7EB] dark:border-white/10 space-y-1.5" dir="ltr">
                    <p className="text-[11px] font-semibold text-[#1E242B] dark:text-white">
                      Product Features
                    </p>
                    <ul className="list-disc list-inside space-y-1 text-[#475569] dark:text-[#94A3B8]">
                      {parsedFeatures.map((feat, idx) => (
                        <li key={idx}>{feat}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {previewMarketing && (
                  <div className="p-3 rounded-xl bg-[#FFF7ED] dark:bg-[#1E1B18] border border-[#F06A28]/25">
                    <p className="font-semibold text-[#F06A28] mb-1">
                      Social Media Marketing Caption
                    </p>
                    <p className="text-[#475569] dark:text-slate-300 whitespace-pre-line">
                      {previewMarketing}
                    </p>
                  </div>
                )}
                {(form.seoTitleEn || form.seoDescriptionEn) && (
                  <div className="p-3 rounded-xl bg-[#F8F9FB] dark:bg-[#0D1117] border border-[#E5E7EB] dark:border-white/10 space-y-1" dir="ltr">
                    <p className="text-[11px] font-semibold text-[#6366F1]">SEO</p>
                    <p className="font-medium text-[#1E242B] dark:text-white">
                      {form.seoTitleEn || form.nameEn}
                    </p>
                    {form.seoDescriptionEn && (
                      <p className="text-[11px] text-[#64748B]">{form.seoDescriptionEn}</p>
                    )}
                  </div>
                )}
                {(parsedColors.length > 0 || parsedTags.length > 0 || suggestedSubcategories.length > 0) && (
                  <p className="text-[11px] text-[#64748B]" dir="ltr">
                    {parsedColors.length > 0 ? `Colors: ${parsedColors.join(', ')}` : ''}
                    {parsedColors.length > 0 && parsedTags.length > 0 ? ' · ' : ''}
                    {parsedTags.length > 0 ? `Tags: ${parsedTags.join(', ')}` : ''}
                  </p>
                )}
              </div>
            )}
          </section>
        </div>
      </div>

      {/* Save Error Banner (preserves all uploaded media & form edits) */}
      {saveErrorBanner && (
        <div className="rounded-xl border border-red-300 dark:border-red-700/60 bg-red-50/90 dark:bg-red-950/30 p-4 flex items-start justify-between gap-3 text-xs text-red-800 dark:text-red-200">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 shrink-0 text-red-600 dark:text-red-400 mt-0.5" />
            <div>
              <p className="font-semibold">Unable to Save Product</p>
              <p className="mt-0.5">{saveErrorBanner}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setSaveErrorBanner(null)}
            className="text-red-600 hover:text-red-800 dark:text-red-300 font-semibold shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Bottom Save & Publish Action Bar (No mandatory extra confirmations) */}
      <section className={`${panelCls} p-5 flex flex-wrap items-center justify-between gap-4`}>
        <p className="text-xs text-[#64748B]">
          Save your product draft anytime or publish directly to the NikZorah storefront.
        </p>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={savingProduct || !qualityReport.canPublish}
            onClick={() => handleSave(false)}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold rounded-lg border border-[#E5E7EB] dark:border-white/15 bg-white dark:bg-[#0D1117] text-[#1E242B] dark:text-white hover:border-[#6366F1] disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <Save className="w-3.5 h-3.5" />
            <span>SAVE PRODUCT</span>
          </button>

          <button
            type="button"
            disabled={savingProduct || !qualityReport.canPublish}
            onClick={() => handleSave(true)}
            className="inline-flex items-center gap-1.5 px-5 py-2.5 text-xs font-semibold rounded-lg bg-[#F06A28] hover:bg-[#D9581A] text-white disabled:opacity-45 transition-colors whitespace-nowrap shrink-0"
          >
            {savingProduct ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <CheckCircle2 className="w-3.5 h-3.5" />
            )}
            <span>PUBLISH PRODUCT</span>
          </button>
        </div>
      </section>

      <ProductPreviewModal
        open={previewModalOpen}
        onClose={() => setPreviewModalOpen(false)}
        product={{
          code: form.code,
          nameEn: form.nameEn,
          nameUr: form.nameUr,
          brand: form.brand,
          collectionName: form.collectionName,
          productCategory: form.productCategory,
          categorySlug: form.categorySlug,
          subcategorySlug: form.subcategorySlug,
          productType: form.productType,
          pieceType: form.pieceType,
          season: form.season,
          tags: parsedTags,
          features: parsedFeatures,
          colors: parsedColors,
          variants: parsedVariants,
          retailPrice: form.retailPrice.trim() !== '' ? Number(form.retailPrice) || 0 : undefined,
          salePrice: form.salePrice.trim() !== '' ? Number(form.salePrice) || 0 : undefined,
          stockQuantity:
            form.stockQuantity.trim() !== '' ? Math.floor(Number(form.stockQuantity) || 0) : undefined,
          shortDescriptionEn: form.shortDescriptionEn,
          shortDescriptionUr: form.shortDescriptionUr,
          descriptionEn: form.descriptionEn,
          descriptionUr: form.descriptionUr,
          marketingDescriptionEn: form.marketingDescriptionEn,
          marketingDescriptionUr: form.marketingDescriptionUr,
          fabric: form.fabric,
          shirtFabric: form.shirtFabric,
          dupattaFabric: form.dupattaFabric,
          trouserFabric: form.trouserFabric,
          fabricQuality: form.fabricQuality,
          fabricDetails: form.fabricDetails,
          fabricMeasurements: form.fabricMeasurements,
          neckDesign: form.neckDesign,
          embroideryDetails: form.embroideryDetails,
          sleevesDetails: form.sleevesDetails,
          frontDesign: form.frontDesign,
          backDesign: form.backDesign,
          dupattaDesign: form.dupattaDesign,
          trouserDesign: form.trouserDesign,
          organizedImages: orderedMediaItems,
          productVideos: videoItems.map((v) => v.url),
        }}
        quality={qualityReport}
        approved={true}
        saving={savingProduct}
        onSaveDraft={() => handleSave(false)}
        onPublish={() => handleSave(true)}
      />
    </div>
  );
};
