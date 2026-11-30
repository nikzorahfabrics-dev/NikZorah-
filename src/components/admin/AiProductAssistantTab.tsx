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
  Wand2,
  Plus,
  Image as ImageIcon,
  FileWarning,
  RotateCcw,
  XCircle,
  Languages,
} from 'lucide-react';
import { collection, limit, onSnapshot, orderBy, query, where } from 'firebase/firestore';
import { useApp } from '../../contexts/AppContext';
import { db } from '../../lib/firebase';
import { saveInventoryProduct } from '../../lib/firestore';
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
  translateMissingProductFieldsService,
  type FullProductAnalysisResponse,
} from '../../services/aiProductVisionService';
import {
  UPLOAD_CONCURRENCY_IMAGES,
  UPLOAD_CONCURRENCY_VIDEOS,
  UploadCancelledError,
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
  'Uploading Media',
  'Analyzing Product Images',
  'Reading Supplier Details',
  'Generating Product Information',
  'Preparing Product Preview',
] as const;

interface WorkingMediaItem extends OrganizedProductImage {
  id: string;
  fileName: string;
  thumbUrl?: string;
  hash?: string;
  width?: number;
  height?: number;
  sizeBytes?: number;
  thumbSizeBytes?: number;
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
  bytesTransferred: number;
  totalBytes: number;
  speedBytesPerSec?: number;
  status: 'waiting' | 'uploading' | 'processing' | 'completed' | 'failed';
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

const panelCls =
  'rounded-2xl bg-white dark:bg-[#161B22] border border-[#E5E7EB] dark:border-white/10';
const inputCls =
  'w-full px-3 py-2 text-xs rounded-lg border border-[#E5E7EB] dark:border-white/10 bg-white dark:bg-[#0D1117] text-[#1E242B] dark:text-white focus:outline-none focus:border-[#6366F1]';

function emptyForm(defaultCategorySlug: string, defaultCollectionSlug: string) {
  return {
    code: '',
    nameEn: '',
    nameUr: '',
    brand: '',
    collectionName: '',
    collectionSlug: defaultCollectionSlug,
    season: '',
    categorySlug: defaultCategorySlug,
    subcategorySlug: '',
    productType: '',
    pieceType: '',
    tagsText: '',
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
    wholesalePrice: '',
    retailPrice: '',
    resellerPrice: '',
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
  const { user, language, categories, collections, tierPricing, showToast } = useApp();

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
  const [supplierDetails, setSupplierDetails] = useState('');
  const [mediaItems, setMediaItems] = useState<WorkingMediaItem[]>([]);
  const [videoItems, setVideoItems] = useState<WorkingVideoItem[]>([]);
  const [uploadQueue, setUploadQueue] = useState<UploadQueueItem[]>([]);
  const [isDraggingMedia, setIsDraggingMedia] = useState(false);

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
  const [regeneratingDesc, setRegeneratingDesc] = useState(false);
  const [translatingMissing, setTranslatingMissing] = useState(false);
  const [savingProduct, setSavingProduct] = useState(false);

  const [inlineEditing, setInlineEditing] = useState(false);
  const [previewLang, setPreviewLang] = useState<'en' | 'ur'>(language === 'ur' ? 'ur' : 'en');
  const [previewModalOpen, setPreviewModalOpen] = useState(false);
  const [showAiEditor, setShowAiEditor] = useState(false);
  const [adminApproved, setAdminApproved] = useState(false);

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

  const [form, setForm] = useState(() =>
    emptyForm(catOptions[0]?.slug || 'fabrics', colOptions[0]?.slug || '')
  );
  const draftRestoredRef = useRef<string | null>(null);

  // Restore saved intake media & supplier draft across page refreshes
  useEffect(() => {
    if (!user || editingProduct) return;
    const draftKey = `nz_intake_draft_${user.uid}`;
    if (draftRestoredRef.current === draftKey) return;
    draftRestoredRef.current = draftKey;
    try {
      const raw = localStorage.getItem(draftKey);
      if (!raw) return;
      const parsed = JSON.parse(raw) as {
        supplierDetails?: string;
        mediaItems?: WorkingMediaItem[];
        videoItems?: WorkingVideoItem[];
      };
      if (typeof parsed.supplierDetails === 'string' && !supplierDetails) {
        setSupplierDetails(parsed.supplierDetails);
      }
      if (Array.isArray(parsed.mediaItems) && parsed.mediaItems.length > 0 && mediaItems.length === 0) {
        setMediaItems(parsed.mediaItems.filter((m) => Boolean(m && m.url)));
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

  // Persist intake media URLs & supplier text cleanly to localStorage so refresh retains uploaded files
  useEffect(() => {
    if (!user || editingProduct || editingProductId || stage !== 'intake') return;
    const draftKey = `nz_intake_draft_${user.uid}`;
    try {
      if (mediaItems.length === 0 && videoItems.length === 0 && !supplierDetails.trim()) {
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
          supplierDetails,
          mediaItems: slimMedia,
          videoItems: slimVideos,
        })
      );
    } catch {
      // Non-fatal if storage quota full
    }
  }, [user, editingProduct, editingProductId, stage, supplierDetails, mediaItems, videoItems]);

  // Sync external editingProduct prop (from Catalog "Edit") into Review workspace
  useEffect(() => {
    if (!editingProduct) return;
    const tp = tierPricing[editingProduct.id];
    setEditingProductId(editingProduct.id);
    setSupplierDetails(editingProduct.originalSupplierDetails || '');
    setVisualAnalysis(editingProduct.aiVisualAnalysis || null);
    setAiDescriptionsSnapshot(editingProduct.aiGeneratedDescriptions || null);
    setAdminApproved(Boolean(editingProduct.approvalStatus === 'approved' && editingProduct.published));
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
              thumbUrl: meta?.thumbUrl,
              hash: meta?.hash,
              width: meta?.width,
              height: meta?.height,
              sizeBytes: meta?.sizeBytes,
              thumbSizeBytes: meta?.thumbSizeBytes,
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
              thumbUrl: meta?.thumbUrl,
              hash: meta?.hash,
              width: meta?.width,
              height: meta?.height,
              sizeBytes: meta?.sizeBytes,
              thumbSizeBytes: meta?.thumbSizeBytes,
              role: i === 0 ? 'Main Product Image' : 'Other Images',
              caption: '',
            };
          });
    setMediaItems(existingImages);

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

    setForm({
      code: editingProduct.code,
      nameEn: editingProduct.title?.en || editingProduct.nameEn,
      nameUr: editingProduct.title?.ur || editingProduct.nameUr || '',
      brand: editingProduct.brand || editingProduct.watchBrand || '',
      collectionName: editingProduct.collectionName || '',
      collectionSlug: editingProduct.collectionSlug || '',
      season: editingProduct.season || '',
      categorySlug: editingProduct.categorySlug || catOptions[0]?.slug || 'fabrics',
      subcategorySlug: editingProduct.subcategorySlug || '',
      productType: editingProduct.productType || '',
      pieceType: editingProduct.pieceType || '',
      tagsText: (editingProduct.tags || []).join(', '),
      colorsText: (editingProduct.colors || []).join(', '),
      variantsText: (editingProduct.variants || []).join(', '),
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
      wholesalePrice: tp?.wholesale?.price ? String(tp.wholesale.price) : '',
      retailPrice: editingProduct.retailPrice > 0 ? String(editingProduct.retailPrice) : '',
      resellerPrice: tp?.reseller?.price ? String(tp.reseller.price) : '',
      salePrice: editingProduct.salePrice && editingProduct.salePrice > 0 ? String(editingProduct.salePrice) : '',
      stockQuantity: String(editingProduct.stockQuantity ?? ''),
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
      seoKeywordsEn: (editingProduct.seo?.keywordsEn || editingProduct.tags || []).join(', '),
      seoKeywordsUr: (editingProduct.seo?.keywordsUr || []).join(', '),
    });
    setInlineEditing(true);
    setStage('review');
  }, [editingProduct, tierPricing, catOptions]);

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

  const orderedMediaItems = useMemo(() => {
    const main = mediaItems.filter((m) => m.role === 'Main Product Image');
    const others = mediaItems.filter((m) => m.role !== 'Main Product Image');
    return [...main, ...others];
  }, [mediaItems]);

  const qualityReport = useMemo(
    () =>
      evaluateProductQuality(
        {
          id: editingProductId,
          code: form.code,
          nameEn: form.nameEn,
          brand: form.brand,
          categorySlug: form.categorySlug,
          descriptionEn: form.descriptionEn,
          shortDescriptionEn: form.shortDescriptionEn,
          retailPrice: Number(form.retailPrice) || 0,
          stockQuantity: Number(form.stockQuantity) || 0,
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

    setForm((prev) => ({
      ...prev,
      code: ext.sku || prev.code || `NZ-${Date.now().toString().slice(-5)}`,
      nameEn: ext.titleEn || prev.nameEn,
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
      colorsText:
        Array.isArray(ext.colors) && ext.colors.length > 0
          ? ext.colors.join(', ')
          : Array.isArray(data.visualObservations?.colors) &&
            data.visualObservations.colors.length > 0
          ? data.visualObservations.colors.join(', ')
          : prev.colorsText,
      variantsText: prev.variantsText || (ext.pieceType ? 'Unstitched' : ''),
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
      wholesalePrice:
        typeof ext.wholesalePrice === 'number' && ext.wholesalePrice > 0
          ? String(ext.wholesalePrice)
          : prev.wholesalePrice,
      retailPrice:
        typeof ext.retailPrice === 'number' && ext.retailPrice > 0
          ? String(ext.retailPrice)
          : prev.retailPrice,
      resellerPrice:
        typeof ext.resellerPrice === 'number' && ext.resellerPrice > 0
          ? String(ext.resellerPrice)
          : prev.resellerPrice,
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
      descriptionEn: desc.fullEn || prev.descriptionEn,
      descriptionUr: desc.fullUr || prev.descriptionUr,
      marketingDescriptionEn: desc.marketingEn || prev.marketingDescriptionEn,
      marketingDescriptionUr: desc.marketingUr || prev.marketingDescriptionUr,
      seoTitleEn: seo.titleEn || ext.titleEn || prev.seoTitleEn,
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

    setAdminApproved(false);
    setInlineEditing(false);
    setStage('review');
    if (showSuccessToast) {
      showToast(
        data.cacheHit
          ? 'Loaded instant cached AI result! Review & approve below.'
          : 'AI prepared your complete NikZorah listing. Review & approve below.',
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

  const uploadSingleImageTask = async (qItem: UploadQueueItem, isFirstInBatch: boolean) => {
    const controller = qItem.abortController || new AbortController();
    setUploadQueue((prev) =>
      prev.map((q) =>
        q.id === qItem.id
          ? { ...q, status: 'uploading', abortController: controller, errorMessage: undefined }
          : q
      )
    );

    try {
      const uploaded = await processAndUploadProductImage(qItem.file, {
        id: qItem.id,
        role: mediaItems.length === 0 && isFirstInBatch ? 'Main Product Image' : 'Other Images',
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
        prev.map((q) => {
          if (q.id !== qItem.id) return q;
          if (uploaded.thumbUrl) {
            revokeBlobUrl(q.localPreviewUrl);
          }
          return {
            ...q,
            status: 'completed',
            progress: 100,
            bytesTransferred: uploaded.sizeBytes,
            totalBytes: uploaded.sizeBytes,
            deduplicated: uploaded.deduplicated,
            localPreviewUrl: uploaded.thumbUrl || q.localPreviewUrl,
            abortController: undefined,
          };
        })
      );

      setMediaItems((prev) => {
        if (prev.some((m) => m.hash && m.hash === uploaded.hash)) {
          showToast(`Duplicate "${qItem.name}" reused existing uploaded photo.`, 'info');
          return prev;
        }
        return [
          ...prev,
          {
            id: qItem.id,
            fileName: qItem.name,
            url: uploaded.originalUrl,
            thumbUrl: uploaded.thumbUrl,
            hash: uploaded.hash,
            width: uploaded.width,
            height: uploaded.height,
            sizeBytes: uploaded.sizeBytes,
            thumbSizeBytes: uploaded.thumbSizeBytes,
            uploadMs: uploaded.uploadMs,
            mimeType: uploaded.mimeType,
            role: (prev.length === 0 && isFirstInBatch ? 'Main Product Image' : 'Other Images') as ProductImageRole,
            caption: '',
            aiDataUrl: uploaded.visionDataUrl,
          },
        ].slice(0, 12);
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
    setMediaItems((prev) => {
      const chosen = prev.find((item) => item.id === targetId);
      if (!chosen) return prev;
      const others = prev
        .filter((item) => item.id !== targetId)
        .map((item) =>
          item.role === 'Main Product Image'
            ? { ...item, role: 'Other Images' as ProductImageRole }
            : item
        );
      return [{ ...chosen, role: 'Main Product Image' as ProductImageRole }, ...others];
    });
  };

  const handleRetryQueueItem = async (id: string) => {
    const target = uploadQueue.find((q) => q.id === id);
    if (!target) return;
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
      await uploadSingleImageTask(retryItem, mediaItems.length === 0);
    } else {
      await uploadSingleVideoTask(retryItem);
    }
  };

  const processIncomingFiles = async (rawFiles: File[]) => {
    const validatedImages: File[] = [];
    const validatedVideos: File[] = [];
    const errors: string[] = [];

    for (const file of rawFiles) {
      const check = validateMediaFile(file);
      if (check.error) {
        errors.push(check.error);
      } else if (check.kind === 'image' && validatedImages.length < 10) {
        validatedImages.push(file);
      } else if (check.kind === 'video' && validatedVideos.length < 3) {
        validatedVideos.push(file);
      }
    }

    if (errors.length > 0) {
      showToast(errors[0], 'error');
    }

    if (validatedImages.length === 0 && validatedVideos.length === 0) return;

    const imgQueueItems: UploadQueueItem[] = validatedImages.map((f, i) => ({
      id: `img-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 5)}`,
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
      id: `vid-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 5)}`,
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
        bytesTransferred: 0,
        totalBytes: file.size,
        speedBytesPerSec: 0,
        status: 'uploading',
        abortController: controller,
      },
    ]);
    try {
      const uploaded = await processAndUploadProductImage(file, {
        id: targetId,
        actorUid: user?.uid,
        signal: controller.signal,
        onThumbReady: (localThumbUrl) => {
          setUploadQueue((prev) =>
            prev.map((q) => (q.id === qId ? { ...q, localPreviewUrl: localThumbUrl } : q))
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
      setMediaItems((prev) =>
        prev.map((m) =>
          m.id === targetId
            ? {
                ...m,
                fileName: file.name,
                url: uploaded.originalUrl,
                thumbUrl: uploaded.thumbUrl,
                hash: uploaded.hash,
                width: uploaded.width,
                height: uploaded.height,
                sizeBytes: uploaded.sizeBytes,
                thumbSizeBytes: uploaded.thumbSizeBytes,
                uploadMs: uploaded.uploadMs,
                mimeType: uploaded.mimeType,
                aiDataUrl: uploaded.visionDataUrl,
              }
            : m
        )
      );
      showToast('Original photo & WebP thumbnail replaced.', 'success');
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
    setSupplierDetails('');
    setMediaItems([]);
    setVideoItems([]);
    setUploadQueue([]);
    setVisualAnalysis(null);
    setAiDescriptionsSnapshot(null);
    setSuggestedSubcategories([]);
    setAiErrorBanner(null);
    setAiStageIndex(0);
    setAiCacheHit(false);
    setActiveJobId(null);
    setActiveJobStatus(null);
    setResumedJobDoc(null);
    setInlineEditing(false);
    setAdminApproved(false);
    try {
      localStorage.removeItem('nz_active_ai_job_id');
      if (user) {
        localStorage.removeItem(`nz_intake_draft_${user.uid}`);
      }
    } catch {}
    setForm(emptyForm(catOptions[0]?.slug || 'fabrics', colOptions[0]?.slug || ''));
    onClearEditingProduct?.();
  };

  const handleGenerateWithAi = async (forceRerun = false) => {
    if (!user) {
      showToast('Sign in as NikZorah admin first.', 'error');
      return;
    }
    if (mediaItems.length === 0 && videoItems.length === 0 && !supplierDetails.trim()) {
      showToast(
        'Upload at least one photo/video or enter supplier details to generate the listing.',
        'error'
      );
      return;
    }

    setAnalyzingAi(true);
    setAiErrorBanner(null);
    setAiStageIndex(1);
    setAiStatusStep(FIVE_STAGE_LABELS[0]);
    setActiveJobStatus('Queued');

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
        supplierDetails: supplierDetails.trim(),
        images: imagePayload,
        videos: videoPayload,
        videoKeyframes,
        availableCategories: catOptions,
        existingSkus: allProducts.map((p) => p.code),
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
          'AI service is temporarily unavailable. Your product data is preserved (محفوظ).';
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
      showToast('AI job cancelled. Media and supplier text preserved.', 'info');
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
    setSupplierDetails(resumedJobDoc.supplierDetails || '');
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
        originalSupplierDetails: supplierDetails,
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
      showToast(
        language === 'ur' ? 'انگریزی اور اردو تفصیلات دوبارہ تیار ہو گئیں۔' : 'Bilingual descriptions regenerated.',
        'success'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not regenerate descriptions.';
      showToast(msg, 'error');
    } finally {
      setRegeneratingDesc(false);
    }
  };

  const bilingualStatus = useMemo(() => {
    const enChecks = [
      Boolean(form.nameEn.trim()),
      Boolean(form.shortDescriptionEn.trim()),
      Boolean(form.descriptionEn.trim()),
      Boolean(form.seoTitleEn.trim() || form.nameEn.trim()),
    ];
    const urChecks = [
      Boolean(form.nameUr.trim()),
      Boolean(form.shortDescriptionUr.trim()),
      Boolean(form.descriptionUr.trim()),
      Boolean(form.seoTitleUr.trim() || form.nameUr.trim()),
    ];
    const enDone = enChecks.filter(Boolean).length;
    const urDone = urChecks.filter(Boolean).length;
    const missingPairs =
      (!form.nameEn.trim() !== !form.nameUr.trim() ? 1 : 0) +
      (!form.shortDescriptionEn.trim() !== !form.shortDescriptionUr.trim() ? 1 : 0) +
      (!form.descriptionEn.trim() !== !form.descriptionUr.trim() ? 1 : 0) +
      (!form.marketingDescriptionEn.trim() !== !form.marketingDescriptionUr.trim() ? 1 : 0) +
      (!form.seoTitleEn.trim() !== !form.seoTitleUr.trim() ? 1 : 0) +
      (!form.seoDescriptionEn.trim() !== !form.seoDescriptionUr.trim() ? 1 : 0);
    return {
      enComplete: enDone === enChecks.length,
      urComplete: urDone === urChecks.length,
      enCount: enDone,
      urCount: urDone,
      totalPerLang: enChecks.length,
      hasMissingPairs: missingPairs > 0,
    };
  }, [form]);

  const handleTranslateMissingFields = async () => {
    if (!user) return;
    setTranslatingMissing(true);
    try {
      const res = await translateMissingProductFieldsService({
        user,
        fields: {
          titleEn: form.nameEn,
          titleUr: form.nameUr,
          shortEn: form.shortDescriptionEn,
          shortUr: form.shortDescriptionUr,
          fullEn: form.descriptionEn,
          fullUr: form.descriptionUr,
          marketingEn: form.marketingDescriptionEn,
          marketingUr: form.marketingDescriptionUr,
          seoTitleEn: form.seoTitleEn,
          seoTitleUr: form.seoTitleUr,
          seoDescEn: form.seoDescriptionEn,
          seoDescUr: form.seoDescriptionUr,
        },
      });
      const tr = res.translations || {};
      const filledCount = Object.keys(tr).length;
      if (filledCount === 0) {
        showToast(
          language === 'ur'
            ? 'تمام انگریزی اور اردو فیلڈز پہلے سے مکمل ہیں۔'
            : 'All available EN / اردو fields are already translated.',
          'info'
        );
        return;
      }
      setForm((prev) => ({
        ...prev,
        nameEn: prev.nameEn.trim() ? prev.nameEn : tr.titleEn || prev.nameEn,
        nameUr: prev.nameUr.trim() ? prev.nameUr : tr.titleUr || prev.nameUr,
        shortDescriptionEn: prev.shortDescriptionEn.trim()
          ? prev.shortDescriptionEn
          : tr.shortEn || prev.shortDescriptionEn,
        shortDescriptionUr: prev.shortDescriptionUr.trim()
          ? prev.shortDescriptionUr
          : tr.shortUr || prev.shortDescriptionUr,
        descriptionEn: prev.descriptionEn.trim()
          ? prev.descriptionEn
          : tr.fullEn || prev.descriptionEn,
        descriptionUr: prev.descriptionUr.trim()
          ? prev.descriptionUr
          : tr.fullUr || prev.descriptionUr,
        marketingDescriptionEn: prev.marketingDescriptionEn.trim()
          ? prev.marketingDescriptionEn
          : tr.marketingEn || prev.marketingDescriptionEn,
        marketingDescriptionUr: prev.marketingDescriptionUr.trim()
          ? prev.marketingDescriptionUr
          : tr.marketingUr || prev.marketingDescriptionUr,
        seoTitleEn: prev.seoTitleEn.trim() ? prev.seoTitleEn : tr.seoTitleEn || prev.seoTitleEn,
        seoTitleUr: prev.seoTitleUr.trim() ? prev.seoTitleUr : tr.seoTitleUr || prev.seoTitleUr,
        seoDescriptionEn: prev.seoDescriptionEn.trim()
          ? prev.seoDescriptionEn
          : tr.seoDescEn || prev.seoDescriptionEn,
        seoDescriptionUr: prev.seoDescriptionUr.trim()
          ? prev.seoDescriptionUr
          : tr.seoDescUr || prev.seoDescriptionUr,
      }));
      showToast(
        language === 'ur'
          ? `${filledCount} گمشدہ تراجم مکمل کر دیے گئے۔`
          : `Filled ${filledCount} missing translation field(s).`,
        'success'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Translation request failed.';
      showToast(msg, 'error');
    } finally {
      setTranslatingMissing(false);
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
    if (!user) return;
    const activeQueueCount = uploadQueue.filter(
      (q) => q.status === 'waiting' || q.status === 'uploading' || q.status === 'processing'
    ).length;
    if (activeQueueCount > 0) {
      showToast('Please wait for active image/video uploads to finish before saving.', 'error');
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
      showToast(
        'One or more media URLs are temporary previews instead of uploaded URLs. Retry upload before saving.',
        'error'
      );
      return;
    }

    if (publishNow && (!qualityReport.canPublish || !adminApproved)) {
      showToast(
        'Resolve missing required fields (title, price, image, SKU) and check the approval confirmation box.',
        'error'
      );
      return;
    }

    const cleanCode = (form.code.trim() || `NZ-${Date.now().toString().slice(-6)}`).slice(0, 40);
    const cleanTitle = (form.nameEn.trim() || 'Untitled Draft Product').slice(0, 160);
    const retailNum = Math.max(0, Number(form.retailPrice) || 0);
    const stockNum = Math.max(0, Number(form.stockQuantity) || 0);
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
          ...(m.thumbUrl ? { thumbUrl: m.thumbUrl } : {}),
          ...(m.hash ? { hash: m.hash } : {}),
          ...(typeof m.width === 'number' ? { width: m.width } : {}),
          ...(typeof m.height === 'number' ? { height: m.height } : {}),
          ...(typeof m.sizeBytes === 'number' ? { sizeBytes: m.sizeBytes } : {}),
          ...(typeof m.thumbSizeBytes === 'number' ? { thumbSizeBytes: m.thumbSizeBytes } : {}),
          ...(typeof m.uploadMs === 'number' ? { uploadMs: m.uploadMs } : {}),
          ...(m.mimeType ? { mimeType: m.mimeType } : {}),
          role: m.role,
        })),
        ...videoItems.map((v) => ({
          id: v.id,
          kind: 'video' as const,
          originalUrl: v.url,
          ...(v.thumbUrl ? { thumbUrl: v.thumbUrl } : {}),
          ...(v.hash ? { hash: v.hash } : {}),
          ...(typeof v.sizeBytes === 'number' ? { sizeBytes: v.sizeBytes } : {}),
          ...(typeof v.uploadMs === 'number' ? { uploadMs: v.uploadMs } : {}),
          ...(v.mimeType ? { mimeType: v.mimeType } : {}),
        })),
      ].slice(0, 16);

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
      const cleanFullEn = form.descriptionEn.trim().slice(0, 3500);
      const cleanFullUr = form.descriptionUr.trim().slice(0, 3500);
      const cleanMktEn = form.marketingDescriptionEn.trim().slice(0, 2500);
      const cleanMktUr = form.marketingDescriptionUr.trim().slice(0, 2500);

      const payload: Record<string, unknown> = {
        code: cleanCode,
        nameEn: cleanTitle,
        nameUr: cleanTitleUr,
        title: { en: cleanTitle, ur: cleanTitleUr },
        brand: form.brand.trim().slice(0, 100),
        collectionName: form.collectionName.trim().slice(0, 120),
        collectionSlug: form.collectionSlug.trim().slice(0, 80),
        productType: form.productType.trim().slice(0, 80),
        tags: parsedTags,
        shortDescriptionEn: cleanShortEn,
        shortDescriptionUr: cleanShortUr,
        short_description: { en: cleanShortEn, ur: cleanShortUr },
        descriptionEn: cleanFullEn,
        descriptionUr: cleanFullUr,
        full_description: { en: cleanFullEn, ur: cleanFullUr },
        marketingDescriptionEn: cleanMktEn,
        marketingDescriptionUr: cleanMktUr,
        marketing_description: { en: cleanMktEn, ur: cleanMktUr },
        categorySlug: form.categorySlug || 'fabrics',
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
        retailPrice: retailNum,
        salePrice: Number(form.salePrice) > 0 ? Number(form.salePrice) : 0,
        stockQuantity: stockNum,
        lowStockThreshold: Math.max(1, Number(form.lowStockThreshold) || 5),
        isPreOrder: form.isPreOrder,
        images: orderedMediaItems.map((m) => m.url).slice(0, 12),
        organizedImages: organizedClean.slice(0, 12),
        mediaMetadata: mediaMetadataClean,
        videoUrl: videoUrls[0] || '',
        productVideos: videoUrls,
        colors: parsedColors,
        variants: parsedVariants,
        originalSupplierDetails: supplierDetails.trim().slice(0, 5000),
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
        featured: form.featured,
        isNewArrival: form.isNewArrival,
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

      const savedId = await saveInventoryProduct(editingProductId, payload, undefined, {
        wholesalePrice: Number(form.wholesalePrice) || undefined,
        resellerPrice: Number(form.resellerPrice) || undefined,
      });

      onAudit(
        publishNow ? 'AI_APPROVE_PUBLISH_PRODUCT' : 'AI_SAVE_DRAFT',
        `products/${savedId}`,
        `${publishNow ? 'Approved & published' : 'Saved draft'} ${cleanCode} (${cleanTitle})`
      );
      showToast(
        publishNow
          ? `"${cleanTitle}" approved & added to NikZorah catalog!`
          : `"${cleanTitle}" saved as Draft.`,
        'success'
      );
      setPreviewModalOpen(false);
      resetWorkspace();
      onProductSaved?.();
    } catch {
      showToast('Failed to save product. Check required fields or permissions.', 'error');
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
        accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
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

  // Compute missing essentials list combining AI report & current form fields
  const computedMissingEssentials = useMemo(() => {
    const missing = new Set<string>(visualAnalysis?.missingEssentialInfo || []);
    if (!form.nameEn.trim()) missing.add('Product Title');
    if (!(Number(form.retailPrice) > 0)) missing.add('Retail Price (PKR)');
    if (form.stockQuantity === '' || Number.isNaN(Number(form.stockQuantity))) {
      missing.add('Stock Quantity');
    }
    if (
      form.categorySlug !== 'watches' &&
      !form.fabric.trim() &&
      !form.shirtFabric.trim() &&
      !form.fabricDetails.trim()
    ) {
      missing.add('Confirmed Fabric Material');
    }
    return Array.from(missing);
  }, [visualAnalysis, form]);

  const conflicts = visualAnalysis?.conflicts || [];

  // =========================================================================
  // STAGE 1: CLEAN TWO-BOX AI PRODUCT MANAGER INTAKE VIEW
  // =========================================================================
  if (stage === 'intake') {
    const isUr = language === 'ur';
    const hasFailedUploads = uploadQueue.some((q) => q.status === 'failed');
    const activeUploadsCount = uploadQueue.filter(
      (q) => q.status === 'waiting' || q.status === 'uploading' || q.status === 'processing'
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
              {isUr ? 'AI پروڈکٹ مینیجر' : 'AI PRODUCT MANAGER'}
            </h2>
            <p className="text-xs text-[#64748B] dark:text-[#9CA3AF] mt-1">
              {isUr
                ? 'پروڈکٹ کی تصاویر یا ویڈیوز اپلوڈ کریں، سپلائر کی تفصیلات درج کریں اور AI سے مکمل لسٹنگ تیار کروائیں۔'
                : 'Upload product media, provide supplier details, and let AI prepare your complete product listing.'}
            </p>
          </div>
          {(mediaItems.length > 0 || videoItems.length > 0 || supplierDetails.trim()) && (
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
                    ? 'AI تجزیہ عارضی طور پر رُک گیا — آپ کی اپلوڈ کردہ تصاویر اور سپلائر نوٹس محفوظ ہیں'
                    : 'AI Analysis Interrupted — Your Uploaded Media & Supplier Notes Are Safe'}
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
                  setForm((prev) => ({
                    ...prev,
                    code: prev.code || `NZ-${Date.now().toString().slice(-5)}`,
                  }));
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
                    ? 'اصل کوالٹی محفوظ رہتی ہے + فوری WebP تھمب نیلز متوازی طور پر اپلوڈ ہوتے ہیں'
                    : 'Original quality preserved + fast parallel WebP thumbnails (JPG, PNG, WEBP, MP4, WEBM)'}
                </p>
              </div>
              <span className="font-mono-tabular text-[11px] text-[#64748B] shrink-0" dir="ltr">
                {mediaItems.length} photos · {videoItems.length} videos
              </span>
            </div>

            {/* Single Unified Drag & Drop Upload Zone */}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDraggingMedia(true);
              }}
              onDragLeave={() => setIsDraggingMedia(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDraggingMedia(false);
                processIncomingFiles(Array.from(e.dataTransfer.files || []));
              }}
              onClick={() => mediaInputRef.current?.click()}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  mediaInputRef.current?.click();
                }
              }}
              className={`flex-1 min-h-[220px] rounded-xl border-2 border-dashed p-6 flex flex-col items-center justify-center text-center cursor-pointer transition-colors ${
                isDraggingMedia
                  ? 'border-[#6366F1] bg-[#EEF2FF]/60 dark:bg-[#6366F1]/10'
                  : 'border-[#CBD5E1] dark:border-white/15 bg-[#F8F9FB] dark:bg-[#0D1117] hover:border-[#6366F1]'
              }`}
            >
              <div className="w-12 h-12 rounded-xl bg-white dark:bg-[#161B22] border border-[#E5E7EB] dark:border-white/10 flex items-center justify-center text-[#6366F1] mb-3">
                <Upload className="w-5 h-5" />
              </div>
              <p className="text-sm font-semibold text-[#1E242B] dark:text-white">
                {isUr ? 'پروڈکٹ کی تصاویر یا ویڈیوز یہاں ڈراپ کریں' : 'Drag & drop product photos or videos here'}
              </p>
              <p className="text-xs text-[#64748B] mt-1">
                {isUr
                  ? 'یا ڈیوائس سے منتخب کریں · JPG, JPEG, PNG, WEBP, MP4, WEBM'
                  : 'or click to browse from your device · Concurrent upload with SHA-256 deduplication'}
              </p>
              <input
                ref={mediaInputRef}
                type="file"
                multiple
                accept=".jpg,.jpeg,.png,.webp,.mp4,.webm,image/jpeg,image/png,image/webp,video/mp4,video/webm"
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

                {uploadQueue.map((item) => {
                  const mbDone = (item.bytesTransferred / (1024 * 1024)).toFixed(2);
                  const mbTotal = Math.max(0.01, item.totalBytes / (1024 * 1024)).toFixed(2);
                  const speedText = formatUploadSpeed(item.speedBytesPerSec);

                  const statusLabel =
                    item.status === 'waiting'
                      ? isUr
                        ? 'اپلوڈ کے لیے تیار ہے۔'
                        : 'Ready to upload.'
                      : item.status === 'processing'
                      ? item.kind === 'video'
                        ? isUr
                          ? 'ویڈیو پروسیس ہو رہی ہے...'
                          : 'Processing video...'
                        : isUr
                        ? 'تصویر پروسیس ہو رہی ہے...'
                        : 'Processing image...'
                      : item.status === 'completed'
                      ? item.deduplicated
                        ? isUr
                          ? 'اپلوڈ مکمل (موجودہ فائل دوبارہ استعمال کی گئی)'
                          : 'Upload completed successfully (existing file reused)'
                        : isUr
                        ? 'اپلوڈ کامیابی سے مکمل ہو گیا'
                        : 'Upload completed successfully'
                      : item.status === 'failed'
                      ? item.errorMessage || (isUr ? 'اپلوڈ ناکام ہو گیا۔ دوبارہ کوشش کریں۔' : 'Upload failed. Please try again.')
                      : `${mbDone} / ${mbTotal} MB${speedText ? ` · ${speedText}` : ''}`;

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
                                  : 'text-[#64748B]'
                              }`}
                              dir={item.status === 'uploading' ? 'ltr' : undefined}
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
                              <span className="inline-flex items-center gap-1 font-mono-tabular text-[#6366F1] font-semibold" dir="ltr">
                                {(item.status === 'processing' || item.status === 'uploading') && (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                )}
                                <span>{item.progress}%</span>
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
                                : item.status === 'processing'
                                ? 'bg-[#6366F1] animate-pulse'
                                : 'bg-[#6366F1]'
                            }`}
                            style={{ width: `${item.progress}%` }}
                          />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Uploaded Photos & Videos Previews with Set Main / Replace / Remove */}
            {(mediaItems.length > 0 || videoItems.length > 0) && (
              <div className="space-y-3 pt-1">
                {mediaItems.length > 0 && (
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5">
                    {mediaItems.map((m, idx) => {
                      const isMain = m.role === 'Main Product Image' || (idx === 0 && !mediaItems.some((item) => item.role === 'Main Product Image'));
                      return (
                      <div
                        key={m.id}
                        className="group relative rounded-xl overflow-hidden border border-[#E5E7EB] dark:border-white/10 bg-[#F8F9FB] dark:bg-[#0D1117]"
                      >
                        <div className="aspect-square relative">
                          <SafeImage
                            src={m.thumbUrl || m.url}
                            alt={m.fileName || `Photo ${idx + 1}`}
                            className="w-full h-full object-cover"
                          />
                          {isMain && (
                            <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded bg-black/75 text-white text-[10px] font-medium">
                              {isUr ? 'مرکزی' : 'Main'}
                            </span>
                          )}
                          {typeof m.sizeBytes === 'number' && m.sizeBytes > 0 && (
                            <span
                              dir="ltr"
                              className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded bg-black/65 text-white text-[9px] font-mono-tabular"
                            >
                              {(m.sizeBytes / (1024 * 1024)).toFixed(1)}MB
                            </span>
                          )}
                        </div>
                        <div className="p-1.5 flex items-center justify-between gap-1 text-[10px]">
                          <div className="flex items-center gap-2 min-w-0">
                            {!isMain && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleSetMainImage(m.id);
                                }}
                                className="text-[#F06A28] hover:underline font-medium shrink-0"
                              >
                                {isUr ? 'مرکزی بنائیں' : 'Set Main'}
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
                              setMediaItems((prev) => prev.filter((item) => item.id !== m.id));
                            }}
                            aria-label="Remove photo"
                            className="text-red-500 hover:text-red-600 p-0.5 shrink-0"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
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

          {/* BOX 2: Enter Complete Supplier Details */}
          <section className={`${panelCls} p-5 sm:p-6 flex flex-col gap-4`}>
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-[#1E242B] dark:text-white">
                  {isUr ? 'سپلائر کی مکمل تفصیلات درج کریں' : 'Enter Complete Supplier Details'}
                </h3>
                <p className="text-[11px] text-[#64748B] mt-0.5">
                  {isUr
                    ? 'انگریزی یا اردو میں سپلائر واٹس ایپ میسجز پیسٹ کریں'
                    : 'Paste WhatsApp supplier messages in English or Urdu (optional if unavailable)'}
                </p>
              </div>
              <span className="font-mono-tabular text-[11px] text-[#64748B] shrink-0" dir="ltr">
                {supplierDetails.length} chars
              </span>
            </div>

            <textarea
              value={supplierDetails}
              onChange={(e) => setSupplierDetails(e.target.value)}
              rows={13}
              placeholder={`Paste supplier details in any format (English or اردو)...\n\nExample:\nHussain Rehar Velvet Collection 2026\n03 Pieces Unstitched Suit\nShirt: Velvet Micro 9000\nDupatta: Velvet Shawl\nTrouser: Velvet\nNeck: Sequence Embroidered\nFront: Embroidered · Back: Plain · Sleeves: Embroidered\nPrice: Rs. 6,850 · Wholesale Price: Rs. 5,500 · Stock: 20 Pieces`}
              className="flex-1 w-full min-h-[270px] p-4 text-xs leading-relaxed rounded-xl border border-[#E5E7EB] dark:border-white/10 bg-[#F8F9FB] dark:bg-[#0D1117] text-[#1E242B] dark:text-white focus:outline-none focus:border-[#6366F1] resize-y"
            />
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
                  onClick={() => {
                    setInlineEditing(true);
                    setStage('review');
                  }}
                  className="px-3 py-1.5 rounded-lg border border-[#E5E7EB] dark:border-white/15 text-xs font-medium text-[#1E242B] dark:text-white hover:border-[#6366F1]"
                >
                  {isUr ? 'ڈرافٹ کھولیں' : 'Save / Edit Draft Now'}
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

        {/* ONE MAIN AI PROCESSING BUTTON */}
        <div className="flex flex-col items-center gap-2 pt-1">
          <button
            type="button"
            disabled={analyzingAi || activeUploadsCount > 0}
            onClick={() => handleGenerateWithAi(false)}
            className="w-full sm:w-auto min-w-[280px] inline-flex items-center justify-center gap-2.5 px-7 py-3.5 text-sm font-semibold rounded-xl bg-[#F06A28] hover:bg-[#D9581A] text-white shadow-sm disabled:opacity-55 transition-colors whitespace-nowrap"
          >
            {analyzingAi ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Sparkles className="w-4 h-4" />
            )}
            <span>
              {analyzingAi
                ? aiStatusStep || (isUr ? 'AI لسٹنگ تیار ہو رہی ہے...' : 'Generating Product Listing...')
                : activeUploadsCount > 0
                ? isUr
                  ? `اپلوڈ مکمل ہو رہا ہے (${activeUploadsCount})...`
                  : `Finishing Media Upload (${activeUploadsCount})...`
                : isUr
                ? 'AI سے پروڈکٹ تیار کریں'
                : 'GENERATE PRODUCT WITH AI'}
            </span>
          </button>
          {hasFailedUploads && (
            <p className="text-[11px] text-red-600 dark:text-red-400">
              {isUr
                ? 'کچھ فائلیں اپلوڈ نہیں ہو سکیں — اوپر Retry بٹن دبائیں یا غیر ضروری فائل ہٹا دیں۔'
                : 'Some files failed to upload — use Retry above or dismiss before generating.'}
            </p>
          )}
          {!geminiConfigured && (
            <p className="text-[11px] text-amber-700 dark:text-amber-300">
              {isUr
                ? 'سرور پر GEMINI_API_KEY سیٹ نہیں ہے، لیکن آپ میڈیا اپلوڈ کر کے ڈرافٹ محفوظ کر سکتے ہیں۔'
                : 'GEMINI_API_KEY is not configured in server secrets yet. You can still upload media and recover as a draft if AI is unavailable.'}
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
            <span>{editingProductId ? 'Back to New AI Product Manager' : 'Back to Media & Supplier Input'}</span>
          </button>
          <h2 className="text-xl font-semibold text-[#1E242B] dark:text-white">
            {editingProductId ? `Edit Listing (${form.code})` : 'AI PRODUCT MANAGER — Review & Approve'}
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
            <span>Storefront Preview</span>
          </button>
        </div>
      </div>

      {/* Conflict, Missing Essentials & Quality Alert Strip */}
      {(conflicts.length > 0 ||
        computedMissingEssentials.length > 0 ||
        qualityReport.blockers.length > 0 ||
        qualityReport.warnings.length > 0) && (
        <div className="space-y-3">
          {conflicts.length > 0 && (
            <div className="rounded-xl border border-red-300 dark:border-red-700/60 bg-red-50/70 dark:bg-red-950/25 p-4 text-xs space-y-1.5">
              <p className="font-semibold text-red-800 dark:text-red-300 flex items-center gap-1.5">
                <ShieldAlert className="w-4 h-4 shrink-0" />
                <span>Conflict Detected Between Supplier Details &amp; Uploaded Media ({conflicts.length})</span>
              </p>
              {conflicts.map((c, i) => (
                <p key={i} className="text-red-700 dark:text-red-200">
                  • {c}
                </p>
              ))}
            </div>
          )}

          {(computedMissingEssentials.length > 0 ||
            qualityReport.blockers.length > 0 ||
            qualityReport.warnings.length > 0) && (
            <div className="rounded-xl border border-amber-300 dark:border-amber-700/60 bg-amber-50/70 dark:bg-amber-950/25 p-4 text-xs space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-semibold text-amber-900 dark:text-amber-300 flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>
                    Review Required Before Publishing (
                    {computedMissingEssentials.length + qualityReport.blockers.length} items)
                  </span>
                </p>
                {!inlineEditing && (
                  <button
                    type="button"
                    onClick={() => setInlineEditing(true)}
                    className="text-xs font-semibold text-[#F06A28] hover:underline"
                  >
                    Fill Missing Fields Now
                  </button>
                )}
              </div>
              {computedMissingEssentials.length > 0 && (
                <p className="text-amber-800 dark:text-amber-200">
                  Missing / Unconfirmed: {computedMissingEssentials.join(' · ')}
                </p>
              )}
              {qualityReport.blockers.map((b) => (
                <p key={b.id} className="text-red-700 dark:text-red-300">
                  • {b.field}: {b.message}
                </p>
              ))}
            </div>
          )}
        </div>
      )}

      {showAiEditor && (
        <AiProductEditorPanel
          productDraft={form}
          originalSupplierDetails={supplierDetails}
          onApplyUpdates={handleApplyAiEdit}
          onClose={() => setShowAiEditor(false)}
        />
      )}

      {/* Main Preview & Editing Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Column: Media Gallery & Video Management */}
        <section className={`${panelCls} lg:col-span-5 p-5 space-y-4`}>
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-[#1E242B] dark:text-white flex items-center gap-1.5">
              <ImageIcon className="w-4 h-4 text-[#6366F1]" />
              <span>Media Gallery ({orderedMediaItems.length} photos · {videoItems.length} videos)</span>
            </h3>
            <label className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold rounded-lg border border-[#E5E7EB] dark:border-white/15 hover:border-[#6366F1] cursor-pointer">
              <Plus className="w-3.5 h-3.5 text-[#6366F1]" />
              <span>Add Media</span>
              <input
                type="file"
                multiple
                accept=".jpg,.jpeg,.png,.webp,.mp4,.webm,image/jpeg,image/png,image/webp,video/mp4,video/webm"
                className="hidden"
                onChange={(e) => {
                  const files = Array.from(e.target.files || []);
                  e.target.value = '';
                  processIncomingFiles(files);
                }}
              />
            </label>
          </div>

          {uploadQueue.length > 0 && (
            <div className="space-y-2">
              {uploadQueue.map((item) => {
                const mbDone = (item.bytesTransferred / (1024 * 1024)).toFixed(2);
                const mbTotal = Math.max(0.01, item.totalBytes / (1024 * 1024)).toFixed(2);
                const speedText = formatUploadSpeed(item.speedBytesPerSec);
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
                              {item.progress}%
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
                    <p className="text-[10px] font-mono-tabular text-[#64748B] truncate">
                      {item.status === 'waiting'
                        ? 'Ready to upload.'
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
                          style={{ width: `${item.progress}%` }}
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
                  {orderedMediaItems[0].role}
                </span>
              </div>

              <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
                {orderedMediaItems.map((m) => (
                  <div
                    key={m.id}
                    className="flex items-center gap-2.5 p-2 rounded-xl border border-[#E5E7EB] dark:border-white/10 bg-[#F8F9FB] dark:bg-[#0D1117]"
                  >
                    <SafeImage
                      src={m.thumbUrl || m.url}
                      alt={m.role}
                      className="w-12 h-12 rounded-lg object-cover shrink-0"
                    />
                    <div className="flex-1 min-w-0 space-y-1">
                      <select
                        value={m.role}
                        onChange={(e) => {
                          const nextRole = e.target.value as ProductImageRole;
                          setMediaItems((prev) =>
                            prev.map((item) =>
                              item.id === m.id ? { ...item, role: nextRole } : item
                            )
                          );
                        }}
                        className="w-full px-2 py-1 text-[11px] rounded-md border border-[#E5E7EB] dark:border-white/10 bg-white dark:bg-[#161B22] text-[#1E242B] dark:text-white"
                      >
                        {IMAGE_ROLES.map((role) => (
                          <option key={role} value={role}>
                            {role}
                          </option>
                        ))}
                      </select>
                      <div className="flex flex-wrap items-center gap-3 text-[10px]">
                        {m.role !== 'Main Product Image' && (
                          <button
                            type="button"
                            onClick={() => handleSetMainImage(m.id)}
                            className="text-[#F06A28] hover:underline font-medium"
                          >
                            Set Main
                          </button>
                        )}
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
                          onClick={() =>
                            setMediaItems((prev) => prev.filter((item) => item.id !== m.id))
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
          {/* Identity, Category, SKU & Pricing */}
          <section className={`${panelCls} p-5 sm:p-6 space-y-5`}>
            {inlineEditing ? (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-[#1E242B] dark:text-white">
                    Edit Identity, Categorization &amp; Pricing
                  </h3>
                  <span className="font-mono-tabular text-[11px] text-[#64748B]">
                    SKU: {form.code || 'Auto'}
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div>
                    <label className="text-[11px] text-[#64748B] block mb-1">Product Title (EN) *</label>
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
                  <div>
                    <label className="text-[11px] text-[#64748B] block mb-1">Confirmed Brand</label>
                    <input
                      value={form.brand}
                      onChange={(e) => setForm({ ...form, brand: e.target.value })}
                      placeholder="Not Provided"
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-[#64748B] block mb-1">Collection Name</label>
                    <input
                      value={form.collectionName}
                      onChange={(e) => setForm({ ...form, collectionName: e.target.value })}
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-[#64748B] block mb-1">Category *</label>
                    <select
                      value={form.categorySlug}
                      onChange={(e) =>
                        setForm({ ...form, categorySlug: e.target.value, subcategorySlug: '' })
                      }
                      className={inputCls}
                    >
                      {catOptions.map((c) => (
                        <option key={c.slug} value={c.slug}>
                          {c.nameEn}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-[11px] text-[#64748B] block mb-1">Subcategory</label>
                    <select
                      value={form.subcategorySlug}
                      onChange={(e) => setForm({ ...form, subcategorySlug: e.target.value })}
                      className={inputCls}
                    >
                      <option value="">Select Subcategory</option>
                      {activeSubOptions.map((s) => (
                        <option key={s.slug} value={s.slug}>
                          {s.nameEn}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-[11px] text-[#64748B] block mb-1">Store Collection Placement</label>
                    <select
                      value={form.collectionSlug}
                      onChange={(e) => setForm({ ...form, collectionSlug: e.target.value })}
                      className={inputCls}
                    >
                      <option value="">None</option>
                      {colOptions.map((c) => (
                        <option key={c.slug} value={c.slug}>
                          {c.nameEn}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-[11px] text-[#64748B] block mb-1">Unique SKU *</label>
                    <input
                      value={form.code}
                      onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })}
                      className={`${inputCls} font-mono-tabular`}
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-[#64748B] block mb-1">Product Type / Pieces</label>
                    <input
                      value={form.pieceType || form.productType}
                      onChange={(e) =>
                        setForm({ ...form, pieceType: e.target.value, productType: e.target.value })
                      }
                      placeholder="e.g. 03 Pieces Unstitched"
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-[#64748B] block mb-1">Season</label>
                    <input
                      value={form.season}
                      onChange={(e) => setForm({ ...form, season: e.target.value })}
                      placeholder="Winter / Summer / Festive"
                      className={inputCls}
                    />
                  </div>
                </div>

                {/* Commercial Pricing & Stock */}
                <div className="pt-3 border-t border-[#E5E7EB] dark:border-white/10 grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
                  <div>
                    <label className="text-[11px] text-[#64748B] block mb-1">Retail Price (PKR) *</label>
                    <input
                      type="number"
                      min={0}
                      value={form.retailPrice}
                      onChange={(e) => setForm({ ...form, retailPrice: e.target.value })}
                      placeholder="Required"
                      className={`${inputCls} font-mono-tabular`}
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-[#64748B] block mb-1">Discount Price</label>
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
                    <label className="text-[11px] text-[#64748B] block mb-1">Wholesale Price</label>
                    <input
                      type="number"
                      min={0}
                      value={form.wholesalePrice}
                      onChange={(e) => setForm({ ...form, wholesalePrice: e.target.value })}
                      placeholder="If supplied"
                      className={`${inputCls} font-mono-tabular`}
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-[#64748B] block mb-1">Reseller Price</label>
                    <input
                      type="number"
                      min={0}
                      value={form.resellerPrice}
                      onChange={(e) => setForm({ ...form, resellerPrice: e.target.value })}
                      placeholder="If supplied"
                      className={`${inputCls} font-mono-tabular`}
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-[#64748B] block mb-1">Stock Qty *</label>
                    <input
                      type="number"
                      min={0}
                      value={form.stockQuantity}
                      onChange={(e) => setForm({ ...form, stockQuantity: e.target.value })}
                      placeholder="Required"
                      className={`${inputCls} font-mono-tabular`}
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-5 pt-2 text-xs">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.isNewArrival}
                      onChange={(e) => setForm({ ...form, isNewArrival: e.target.checked })}
                      className="accent-[#6366F1]"
                    />
                    <span>New Arrival</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.featured}
                      onChange={(e) => setForm({ ...form, featured: e.target.checked })}
                      className="accent-[#6366F1]"
                    />
                    <span>Featured Collection Pick</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.isPreOrder}
                      onChange={(e) => setForm({ ...form, isPreOrder: e.target.checked })}
                      className="accent-[#6366F1]"
                    />
                    <span>Pre-Order</span>
                  </label>
                </div>
              </div>
            ) : (
              <div className="space-y-4" dir={previewLang === 'ur' ? 'rtl' : 'ltr'}>
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono-tabular text-[#64748B]">
                  <span>
                    {[
                      form.code || 'SKU-PENDING',
                      form.brand || 'Brand: Not Provided',
                      form.collectionName || null,
                      form.categorySlug,
                      form.subcategorySlug || null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                  <span>
                    {[form.pieceType || form.productType, form.season].filter(Boolean).join(' · ')}
                  </span>
                </div>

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

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-[#E5E7EB] dark:border-white/10 text-xs" dir="ltr">
                  <div>
                    <p className="text-[11px] text-[#64748B]">Retail Price</p>
                    <p className="font-mono-tabular font-semibold text-[#1E242B] dark:text-white">
                      {Number(form.retailPrice) > 0
                        ? `PKR ${Number(form.retailPrice).toLocaleString()}`
                        : 'Not Provided'}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-[#64748B]">Wholesale Price</p>
                    <p className="font-mono-tabular font-semibold text-[#1E242B] dark:text-white">
                      {Number(form.wholesalePrice) > 0
                        ? `PKR ${Number(form.wholesalePrice).toLocaleString()}`
                        : 'Not Provided'}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-[#64748B]">Reseller Price</p>
                    <p className="font-mono-tabular font-semibold text-[#1E242B] dark:text-white">
                      {Number(form.resellerPrice) > 0
                        ? `PKR ${Number(form.resellerPrice).toLocaleString()}`
                        : 'Not Provided'}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-[#64748B]">Stock Available</p>
                    <p className="font-mono-tabular font-semibold text-[#1E242B] dark:text-white">
                      {form.stockQuantity !== '' ? `${form.stockQuantity} pcs` : 'Not Provided'}
                    </p>
                  </div>
                </div>
              </div>
            )}
          </section>

          {/* Strict Separation: Supplier-Confirmed Specifications VS AI Visual Observations */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Supplier-Confirmed Specs */}
            <section className={`${panelCls} p-5 space-y-3`}>
              <h4 className="text-xs font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                Supplier-Confirmed Specifications
              </h4>
              {inlineEditing ? (
                <div className="space-y-2.5 text-xs">
                  <input
                    value={form.shirtFabric}
                    onChange={(e) => setForm({ ...form, shirtFabric: e.target.value })}
                    placeholder="Shirt Fabric (only if confirmed)"
                    className={inputCls}
                  />
                  <input
                    value={form.dupattaFabric}
                    onChange={(e) => setForm({ ...form, dupattaFabric: e.target.value })}
                    placeholder="Dupatta Fabric (only if confirmed)"
                    className={inputCls}
                  />
                  <input
                    value={form.trouserFabric}
                    onChange={(e) => setForm({ ...form, trouserFabric: e.target.value })}
                    placeholder="Trouser Fabric (only if confirmed)"
                    className={inputCls}
                  />
                  <input
                    value={form.fabricQuality}
                    onChange={(e) => setForm({ ...form, fabricQuality: e.target.value })}
                    placeholder="Fabric Quality (e.g. Velvet Micro 9000)"
                    className={inputCls}
                  />
                  <input
                    value={form.fabricMeasurements}
                    onChange={(e) => setForm({ ...form, fabricMeasurements: e.target.value })}
                    placeholder="Measurements (if supplied)"
                    className={inputCls}
                  />
                  <input
                    value={form.neckDesign}
                    onChange={(e) => setForm({ ...form, neckDesign: e.target.value })}
                    placeholder="Neck Design"
                    className={inputCls}
                  />
                  <input
                    value={form.embroideryDetails}
                    onChange={(e) => setForm({ ...form, embroideryDetails: e.target.value })}
                    placeholder="Embroidery Details"
                    className={inputCls}
                  />
                  <input
                    value={form.sleevesDetails}
                    onChange={(e) => setForm({ ...form, sleevesDetails: e.target.value })}
                    placeholder="Sleeves / Front / Back Notes"
                    className={inputCls}
                  />
                </div>
              ) : (
                <dl className="space-y-2 text-xs">
                  {[
                    ['Shirt Fabric', form.shirtFabric || form.fabric],
                    ['Dupatta Fabric', form.dupattaFabric],
                    ['Trouser Fabric', form.trouserFabric],
                    ['Fabric Quality', form.fabricQuality],
                    ['Measurements', form.fabricMeasurements],
                    ['Neckline', form.neckDesign],
                    ['Embroidery', form.embroideryDetails],
                    ['Sleeves / Back', [form.sleevesDetails, form.backDesign].filter(Boolean).join(' · ')],
                  ].map(([label, val]) => (
                    <div key={label} className="flex justify-between gap-2 border-b border-[#E5E7EB]/60 dark:border-white/5 pb-1.5">
                      <dt className="text-[#64748B] shrink-0">{label}</dt>
                      <dd className="font-medium text-right text-[#1E242B] dark:text-white">
                        {displayOrNotProvided(val)}
                      </dd>
                    </div>
                  ))}
                </dl>
              )}
            </section>

            {/* AI Visual Observations (Strictly Visually Observed) */}
            <section className={`${panelCls} p-5 space-y-3`}>
              <h4 className="text-xs font-semibold uppercase tracking-wider text-[#6366F1]">
                AI-Observed Visual Traits (From Media)
              </h4>
              {visualAnalysis ? (
                <dl className="space-y-2 text-xs">
                  {[
                    ['Presentation', visualAnalysis.clothingType],
                    ['Surface Texture', visualAnalysis.visibleFabricAppearance],
                    ['Visible Colors', (visualAnalysis.colors || []).join(', ')],
                    ['Visible Embroidery', visualAnalysis.visibleEmbroidery],
                    ['Printed Patterns', visualAnalysis.printedPatterns],
                    ['Design Style', visualAnalysis.designStyle],
                    ['Dupatta Appearance', visualAnalysis.dupattaAppearance],
                    ['Trouser Appearance', visualAnalysis.trouserAppearance],
                  ].map(([label, val]) => (
                    <div key={String(label)} className="flex justify-between gap-2 border-b border-[#E5E7EB]/60 dark:border-white/5 pb-1.5">
                      <dt className="text-[#64748B] shrink-0">{label}</dt>
                      <dd className="font-medium text-right text-[#1E242B] dark:text-white">
                        {displayOrNotProvided(val)}
                      </dd>
                    </div>
                  ))}
                </dl>
              ) : (
                <p className="text-xs text-[#64748B]">
                  No media visual observations recorded yet.
                </p>
              )}
            </section>
          </div>

          {/* Bilingual Descriptions, Completeness Status & SEO EN/UR */}
          <section className={`${panelCls} p-5 sm:p-6 space-y-4`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <h4 className="text-sm font-semibold text-[#1E242B] dark:text-white">
                  {language === 'ur'
                    ? 'دو لسانی تفصیلات اور SEO میٹا ڈیٹا'
                    : 'Bilingual Product Descriptions & SEO Metadata'}
                </h4>
                <span
                  dir="ltr"
                  className={`px-2 py-0.5 rounded-md text-[10px] font-semibold font-mono-tabular ${
                    bilingualStatus.enComplete
                      ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300'
                      : 'bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300'
                  }`}
                >
                  EN {bilingualStatus.enComplete ? '✓' : `${bilingualStatus.enCount}/${bilingualStatus.totalPerLang}`}
                </span>
                <span
                  dir="ltr"
                  className={`px-2 py-0.5 rounded-md text-[10px] font-semibold font-mono-tabular ${
                    bilingualStatus.urComplete
                      ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300'
                      : 'bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300'
                  }`}
                >
                  UR {bilingualStatus.urComplete ? '✓' : `${bilingualStatus.urCount}/${bilingualStatus.totalPerLang}`}
                </span>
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
                  disabled={translatingMissing}
                  onClick={handleTranslateMissingFields}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#E5E7EB] dark:border-white/10 hover:border-[#6366F1] disabled:opacity-50"
                >
                  <Languages className={`w-3.5 h-3.5 text-[#6366F1] ${translatingMissing ? 'animate-pulse' : ''}`} />
                  <span>
                    {translatingMissing
                      ? language === 'ur'
                        ? 'ترجمہ ہو رہا ہے...'
                        : 'Translating...'
                      : language === 'ur'
                      ? 'گمشدہ ترجمہ تیار کریں'
                      : 'Generate Missing Translation'}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={regeneratingDesc}
                  onClick={handleRegenerateDescriptions}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#E5E7EB] dark:border-white/10 hover:border-[#6366F1] disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${regeneratingDesc ? 'animate-spin' : ''}`} />
                  <span>
                    {regeneratingDesc
                      ? language === 'ur'
                        ? 'تیاری جاری...'
                        : 'Regenerating...'
                      : language === 'ur'
                      ? 'تفصیلات دوبارہ بنائیں'
                      : 'Regenerate EN / اردو Copy'}
                  </span>
                </button>
              </div>
            </div>

            {inlineEditing ? (
              <div className="space-y-3 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-[11px] text-[#64748B] block mb-1">Short Description (EN)</label>
                    <textarea
                      rows={2}
                      value={form.shortDescriptionEn}
                      onChange={(e) => setForm({ ...form, shortDescriptionEn: e.target.value })}
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-[#64748B] block mb-1">Short Description (اردو)</label>
                    <textarea
                      rows={2}
                      dir="rtl"
                      value={form.shortDescriptionUr}
                      onChange={(e) => setForm({ ...form, shortDescriptionUr: e.target.value })}
                      className={inputCls}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-[11px] text-[#64748B] block mb-1">Full Description (EN)</label>
                    <textarea
                      rows={4}
                      value={form.descriptionEn}
                      onChange={(e) => setForm({ ...form, descriptionEn: e.target.value })}
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-[#64748B] block mb-1">Full Description (اردو)</label>
                    <textarea
                      rows={4}
                      dir="rtl"
                      value={form.descriptionUr}
                      onChange={(e) => setForm({ ...form, descriptionUr: e.target.value })}
                      className={inputCls}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-[11px] text-[#64748B] block mb-1">Social Marketing Copy (EN)</label>
                    <textarea
                      rows={2}
                      value={form.marketingDescriptionEn}
                      onChange={(e) => setForm({ ...form, marketingDescriptionEn: e.target.value })}
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-[#64748B] block mb-1">Social Marketing Copy (اردو)</label>
                    <textarea
                      rows={2}
                      dir="rtl"
                      value={form.marketingDescriptionUr}
                      onChange={(e) => setForm({ ...form, marketingDescriptionUr: e.target.value })}
                      className={inputCls}
                    />
                  </div>
                </div>

                {/* SEO Title & Description (EN + UR) */}
                <div className="pt-2 border-t border-[#E5E7EB] dark:border-white/10 space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="text-[11px] text-[#64748B] block mb-1">SEO Page Title (EN)</label>
                      <input
                        value={form.seoTitleEn}
                        onChange={(e) => setForm({ ...form, seoTitleEn: e.target.value })}
                        placeholder="Auto-filled from product title"
                        className={inputCls}
                      />
                    </div>
                    <div>
                      <label className="text-[11px] text-[#64748B] block mb-1">SEO Page Title (اردو)</label>
                      <input
                        dir="rtl"
                        value={form.seoTitleUr}
                        onChange={(e) => setForm({ ...form, seoTitleUr: e.target.value })}
                        placeholder="اردو SEO عنوان"
                        className={inputCls}
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="text-[11px] text-[#64748B] block mb-1">SEO Meta Description (EN)</label>
                      <input
                        value={form.seoDescriptionEn}
                        onChange={(e) => setForm({ ...form, seoDescriptionEn: e.target.value })}
                        className={inputCls}
                      />
                    </div>
                    <div>
                      <label className="text-[11px] text-[#64748B] block mb-1">SEO Meta Description (اردو)</label>
                      <input
                        dir="rtl"
                        value={form.seoDescriptionUr}
                        onChange={(e) => setForm({ ...form, seoDescriptionUr: e.target.value })}
                        className={inputCls}
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="text-[11px] text-[#64748B] block mb-1">SEO Keywords (EN, comma separated)</label>
                      <input
                        value={form.seoKeywordsEn}
                        onChange={(e) => setForm({ ...form, seoKeywordsEn: e.target.value })}
                        className={inputCls}
                      />
                    </div>
                    <div>
                      <label className="text-[11px] text-[#64748B] block mb-1">SEO Keywords (اردو, comma separated)</label>
                      <input
                        dir="rtl"
                        value={form.seoKeywordsUr}
                        onChange={(e) => setForm({ ...form, seoKeywordsUr: e.target.value })}
                        className={inputCls}
                      />
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-[11px] text-[#64748B] block mb-1">Colors (comma separated)</label>
                    <input
                      value={form.colorsText}
                      onChange={(e) => setForm({ ...form, colorsText: e.target.value })}
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-[#64748B] block mb-1">Catalog Search Tags (comma separated)</label>
                    <input
                      value={form.tagsText}
                      onChange={(e) => setForm({ ...form, tagsText: e.target.value })}
                      className={inputCls}
                    />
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
                {previewMarketing && (
                  <div className="p-3 rounded-xl bg-[#FFF7ED] dark:bg-[#1E1B18] border border-[#F06A28]/25">
                    <p className="font-semibold text-[#F06A28] mb-1">
                      {previewLang === 'ur' ? 'سوشل میڈیا مارکیٹنگ کیپشن' : 'Social Media Marketing Caption'}
                    </p>
                    <p className="text-[#475569] dark:text-slate-300 whitespace-pre-line">
                      {previewMarketing}
                    </p>
                  </div>
                )}
                {(form.seoTitleEn || form.seoTitleUr || form.seoDescriptionEn || form.seoDescriptionUr) && (
                  <div className="p-3 rounded-xl bg-[#F8F9FB] dark:bg-[#0D1117] border border-[#E5E7EB] dark:border-white/10 space-y-1">
                    <p className="text-[11px] font-semibold text-[#6366F1]">
                      SEO ({previewLang === 'ur' ? 'اردو' : 'EN'})
                    </p>
                    <p className="font-medium text-[#1E242B] dark:text-white">
                      {previewLang === 'ur' ? form.seoTitleUr || form.nameUr : form.seoTitleEn || form.nameEn}
                    </p>
                    {(previewLang === 'ur' ? form.seoDescriptionUr : form.seoDescriptionEn) && (
                      <p className="text-[11px] text-[#64748B]">
                        {previewLang === 'ur' ? form.seoDescriptionUr : form.seoDescriptionEn}
                      </p>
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

      {/* Bottom Final Admin Approval Bar */}
      <section className={`${panelCls} p-5 flex flex-wrap items-center justify-between gap-4`}>
        <label className="flex items-start sm:items-center gap-2.5 text-xs font-medium text-[#1E242B] dark:text-white cursor-pointer max-w-2xl">
          <input
            type="checkbox"
            checked={adminApproved}
            onChange={(e) => setAdminApproved(e.target.checked)}
            className="w-4 h-4 accent-[#F06A28] mt-0.5 sm:mt-0 shrink-0"
          />
          <span>
            I have reviewed and approved this product information, images, prices and available stock.
          </span>
        </label>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={savingProduct}
            onClick={() => handleSave(false)}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold rounded-lg border border-[#E5E7EB] dark:border-white/15 bg-white dark:bg-[#0D1117] text-[#1E242B] dark:text-white hover:border-[#6366F1] disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <Save className="w-3.5 h-3.5" />
            <span>SAVE AS DRAFT</span>
          </button>

          <button
            type="button"
            disabled={savingProduct || !qualityReport.canPublish || !adminApproved}
            onClick={() => handleSave(true)}
            className="inline-flex items-center gap-1.5 px-5 py-2.5 text-xs font-semibold rounded-lg bg-[#F06A28] hover:bg-[#D9581A] text-white disabled:opacity-45 transition-colors whitespace-nowrap shrink-0"
          >
            {savingProduct ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <CheckCircle2 className="w-3.5 h-3.5" />
            )}
            <span>APPROVE &amp; ADD PRODUCT</span>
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
          categorySlug: form.categorySlug,
          subcategorySlug: form.subcategorySlug,
          productType: form.productType,
          pieceType: form.pieceType,
          season: form.season,
          tags: parsedTags,
          colors: parsedColors,
          variants: parsedVariants,
          retailPrice: Number(form.retailPrice) || 0,
          salePrice: Number(form.salePrice) || 0,
          wholesalePrice: Number(form.wholesalePrice) || undefined,
          resellerPrice: Number(form.resellerPrice) || undefined,
          stockQuantity: Number(form.stockQuantity) || 0,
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
        approved={adminApproved}
        saving={savingProduct}
        onSaveDraft={() => handleSave(false)}
        onPublish={() => handleSave(true)}
      />
    </div>
  );
};
