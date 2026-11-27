import React, { useMemo, useRef, useState } from 'react';
import {
  Sparkles,
  Upload,
  FileText,
  Film,
  Eye,
  Save,
  Globe,
  RefreshCw,
  AlertTriangle,
  CheckCircle2,
  Trash2,
  Image as ImageIcon,
  Layers,
  ShieldCheck,
  Edit3,
  Loader2,
  Info,
} from 'lucide-react';
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import { useApp } from '../../contexts/AppContext';
import { storage } from '../../lib/firebase';
import { saveInventoryProduct } from '../../lib/firestore';
import { DEFAULT_CATEGORIES } from '../../i18n/translations';
import { SafeImage } from '../SafeImage';
import { evaluateProductQuality } from './ProductQualityChecker';
import { ProductPreviewModal } from './ProductPreviewModal';
import { AiProductEditorPanel, type AiProductEditUpdates } from './AiProductEditorPanel';
import {
  analyzeFullProductListing,
  analyzeUploadedProductImages,
  prepareImageForVision,
  regenerateProductCopyWithAi,
} from '../../services/aiProductVisionService';
import type {
  AiGeneratedDescriptions,
  AiVisualAnalysisResult,
  CategoryDoc,
  OrganizedProductImage,
  ProductDoc,
  ProductImageRole,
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

const FABRIC_SMART_TAGS = [
  '2 Piece',
  '3 Piece',
  'Unstitched Suits',
  'Khaddar',
  'Lawn',
  'Velvet',
  'Cotton',
  'Linen',
  'Chiffon',
  'Embroidered',
  'Digital Printed',
  'Winter Collection',
  'Summer Collection',
  'Luxury Collection',
];

interface WorkingMediaItem extends OrganizedProductImage {
  aiDataUrl?: string;
}

const cardCls =
  'rounded-2xl bg-white dark:bg-[#161B22] border border-[#E5E7EB] dark:border-white/10 shadow-[0_1px_2px_rgba(16,24,40,0.04)]';
const inputCls =
  'px-3 py-2 text-xs rounded-lg border border-[#E5E7EB] dark:border-white/10 bg-white dark:bg-[#0D1117] text-[#1E242B] dark:text-white focus:outline-none focus:border-[#6366F1]';

export const AiProductAssistantTab: React.FC<{
  allProducts: ProductDoc[];
  allCategories: CategoryDoc[];
  geminiConfigured: boolean;
  onAudit: (action: string, targetPath: string, summary: string) => void;
}> = ({ allProducts, allCategories, geminiConfigured, onAudit }) => {
  const { user, categories, tierPricing, showToast } = useApp();

  const catOptions = useMemo(() => {
    if (allCategories.length > 0) return allCategories;
    if (categories.length > 0) return categories;
    return DEFAULT_CATEGORIES;
  }, [allCategories, categories]);

  const [activeInputTab, setActiveInputTab] = useState<'images' | 'supplier'>('images');
  const [editingProductId, setEditingProductId] = useState<string | null>(null);
  const [supplierDetails, setSupplierDetails] = useState('');
  const [mediaItems, setMediaItems] = useState<WorkingMediaItem[]>([]);
  const [imageUrlInput, setImageUrlInput] = useState('');
  const [productVideos, setProductVideos] = useState<string[]>([]);
  const [videoUrlInput, setVideoUrlInput] = useState('');

  const [uploadingMedia, setUploadingMedia] = useState(false);
  const [uploadingVideo, setUploadingVideo] = useState(false);
  const [analyzingVisionOnly, setAnalyzingVisionOnly] = useState(false);
  const [analyzingAi, setAnalyzingAi] = useState(false);
  const [regeneratingDesc, setRegeneratingDesc] = useState(false);
  const [savingProduct, setSavingProduct] = useState(false);
  const [isDraggingImages, setIsDraggingImages] = useState(false);

  const [previewOpen, setPreviewOpen] = useState(false);
  const [showAiEditor, setShowAiEditor] = useState(false);
  const [adminApproved, setAdminApproved] = useState(false);

  const [visualAnalysis, setVisualAnalysis] = useState<AiVisualAnalysisResult | null>(null);
  const [suggestedSubcategories, setSuggestedSubcategories] = useState<string[]>([]);
  const [aiDescriptionsSnapshot, setAiDescriptionsSnapshot] = useState<AiGeneratedDescriptions | null>(null);

  const supplierFileInputRef = useRef<HTMLInputElement | null>(null);

  const [form, setForm] = useState({
    code: '',
    nameEn: '',
    nameUr: '',
    brand: '',
    collectionName: '',
    season: '',
    categorySlug: catOptions[0]?.slug || 'fabrics',
    subcategorySlug: '',
    productType: '',
    pieceType: '',
    tagsText: '',
    colorsText: '',
    variantsText: '',
    // Fabric specs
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
    // Commercial (left blank unless explicitly supplied)
    wholesalePrice: '',
    retailPrice: '',
    resellerPrice: '',
    salePrice: '',
    stockQuantity: '',
    lowStockThreshold: '5',
    isPreOrder: false,
    featured: false,
    isNewArrival: true,
    // Bilingual 3-tier descriptions
    shortDescriptionEn: '',
    shortDescriptionUr: '',
    descriptionEn: '',
    descriptionUr: '',
    marketingDescriptionEn: '',
    marketingDescriptionUr: '',
  });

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

  const draftsAndAiProducts = useMemo(
    () =>
      allProducts
        .filter((p) => !p.published || p.approvalStatus === 'draft' || Boolean(p.originalSupplierDetails))
        .slice(0, 12),
    [allProducts]
  );

  const resetWorkspace = () => {
    setEditingProductId(null);
    setSupplierDetails('');
    setMediaItems([]);
    setProductVideos([]);
    setVisualAnalysis(null);
    setSuggestedSubcategories([]);
    setAiDescriptionsSnapshot(null);
    setAdminApproved(false);
    setForm({
      code: '',
      nameEn: '',
      nameUr: '',
      brand: '',
      collectionName: '',
      season: '',
      categorySlug: catOptions[0]?.slug || 'fabrics',
      subcategorySlug: '',
      productType: '',
      pieceType: '',
      tagsText: '',
      colorsText: '',
      variantsText: '',
      fabric: '',
      shirtFabric: '',
      dupattaFabric: '',
      trouserFabric: '',
      fabricQuality: '',
      fabricDetails: '',
      fabricMeasurements: '',
      components: '',
      careInstructions: '',
      neckDesign: '',
      embroideryDetails: '',
      sleevesDetails: '',
      frontDesign: '',
      backDesign: '',
      dupattaDesign: '',
      trouserDesign: '',
      wholesalePrice: '',
      retailPrice: '',
      resellerPrice: '',
      salePrice: '',
      stockQuantity: '',
      lowStockThreshold: '5',
      isPreOrder: false,
      featured: false,
      isNewArrival: true,
      shortDescriptionEn: '',
      shortDescriptionUr: '',
      descriptionEn: '',
      descriptionUr: '',
      marketingDescriptionEn: '',
      marketingDescriptionUr: '',
    });
  };

  const handleImageFiles = async (files: File[]) => {
    const validFiles = files.filter((f) => f.type.startsWith('image/')).slice(0, 8);
    if (validFiles.length === 0) return;
    setUploadingMedia(true);
    try {
      const added: WorkingMediaItem[] = [];
      for (let i = 0; i < validFiles.length; i++) {
        const file = validFiles[i];
        const aiDataUrl = await prepareImageForVision(file).catch(() => undefined);
        let downloadUrl = '';
        try {
          const safeName = file.name.replace(/[^a-zA-Z0-9._-]+/g, '_');
          const storageRef = ref(storage, `products/media/${Date.now()}_${i}_${safeName}`);
          await uploadBytes(storageRef, file);
          downloadUrl = await getDownloadURL(storageRef);
        } catch {
          if (aiDataUrl) {
            downloadUrl = aiDataUrl;
          }
        }
        if (downloadUrl) {
          added.push({
            url: downloadUrl,
            role: mediaItems.length === 0 && i === 0 ? 'Main Product Image' : 'Other Images',
            caption: '',
            aiDataUrl,
          });
        }
      }
      setMediaItems((prev) => [...prev, ...added].slice(0, 12));
      showToast(`${added.length} product image${added.length > 1 ? 's' : ''} ready.`, 'success');
    } finally {
      setUploadingMedia(false);
    }
  };

  const handleVideoFiles = async (files: File[]) => {
    const validFiles = files.filter((f) => f.type.startsWith('video/')).slice(0, 3);
    if (validFiles.length === 0) return;
    setUploadingVideo(true);
    try {
      const addedUrls: string[] = [];
      for (let i = 0; i < validFiles.length; i++) {
        const file = validFiles[i];
        const safeName = file.name.replace(/[^a-zA-Z0-9._-]+/g, '_');
        const storageRef = ref(storage, `products/videos/${Date.now()}_${i}_${safeName}`);
        await uploadBytes(storageRef, file);
        const url = await getDownloadURL(storageRef);
        addedUrls.push(url);
      }
      setProductVideos((prev) => [...prev, ...addedUrls].slice(0, 4));
      showToast(`${addedUrls.length} product video uploaded to Firebase Storage.`, 'success');
    } catch {
      showToast('Video upload failed. Ensure Firebase Storage is active or paste a hosted video URL.', 'error');
    } finally {
      setUploadingVideo(false);
    }
  };

  const handleSupplierFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      setSupplierDetails((prev) =>
        prev.trim() ? `${prev.trim()}\n\n${text.slice(0, 4500)}` : text.slice(0, 5000)
      );
      showToast(`Loaded supplier details from ${file.name}.`, 'success');
    } catch {
      showToast('Could not read supplier file.', 'error');
    }
  };

  const handleAnalyzeImagesVisionOnly = async () => {
    if (!user) {
      showToast('Sign in as NikZorah admin to run Vision AI analysis.', 'error');
      return;
    }
    const imagePayload = mediaItems
      .map((item, idx) => (item.aiDataUrl ? { index: idx, dataUrl: item.aiDataUrl } : null))
      .filter((x): x is { index: number; dataUrl: string } => Boolean(x))
      .slice(0, 8);

    if (imagePayload.length === 0) {
      showToast(
        'Upload at least one image file from your device for Vision AI analysis.',
        'error'
      );
      return;
    }

    setAnalyzingVisionOnly(true);
    try {
      const data = await analyzeUploadedProductImages({
        user,
        images: imagePayload,
        availableCategories: catOptions,
      });

      if (data.visualObservations) {
        setVisualAnalysis(data.visualObservations);
      }
      if (Array.isArray(data.suggestedSubcategories)) {
        setSuggestedSubcategories(data.suggestedSubcategories.map(String));
      }

      const detectedCategorySlug = catOptions.some((c) => c.slug === data.suggestedCategorySlug)
        ? String(data.suggestedCategorySlug)
        : form.categorySlug;

      setForm((prev) => ({
        ...prev,
        nameEn: prev.nameEn || data.suggestedTitleEn || '',
        categorySlug: detectedCategorySlug,
        subcategorySlug: prev.subcategorySlug || data.suggestedSubcategorySlug || '',
        colorsText:
          prev.colorsText ||
          (Array.isArray(data.visualObservations?.colors)
            ? data.visualObservations.colors.join(', ')
            : ''),
        tagsText:
          prev.tagsText ||
          (Array.isArray(data.suggestedTags) ? data.suggestedTags.join(', ') : ''),
        neckDesign:
          prev.neckDesign ||
          (data.visualObservations?.neckDesign &&
          data.visualObservations.neckDesign !== 'Unknown'
            ? data.visualObservations.neckDesign
            : ''),
        embroideryDetails:
          prev.embroideryDetails ||
          (data.visualObservations?.visibleEmbroidery &&
          data.visualObservations.visibleEmbroidery !== 'Unknown'
            ? data.visualObservations.visibleEmbroidery
            : ''),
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

      showToast(
        'Vision analysis complete! Visual traits organized without making unconfirmed material claims.',
        'success'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Vision analysis failed.';
      showToast(msg, 'error');
    } finally {
      setAnalyzingVisionOnly(false);
    }
  };

  const handleGenerateWithAi = async () => {
    if (!user) {
      showToast('Sign in as NikZorah admin to run AI analysis.', 'error');
      return;
    }
    if (!supplierDetails.trim() && mediaItems.length === 0) {
      showToast('Upload at least one image or paste supplier details first.', 'error');
      return;
    }
    setAnalyzingAi(true);
    try {
      const imagePayload = mediaItems
        .map((item, idx) => (item.aiDataUrl ? { index: idx, dataUrl: item.aiDataUrl } : null))
        .filter((x): x is { index: number; dataUrl: string } => Boolean(x))
        .slice(0, 8);

      const data = await analyzeFullProductListing({
        user,
        supplierDetails: supplierDetails.trim(),
        images: imagePayload,
        availableCategories: catOptions,
        existingSkus: allProducts.map((p) => p.code),
      });

      if (data.visualObservations) {
        setVisualAnalysis(data.visualObservations);
      }

      const ext = (data.extractedFields || {}) as Record<string, any>;
      const desc = (data.descriptions || {}) as AiGeneratedDescriptions;
      setAiDescriptionsSnapshot(desc);

      if (Array.isArray(ext.subcategorySuggestions)) {
        setSuggestedSubcategories(ext.subcategorySuggestions.map(String));
      }

      const detectedCategorySlug = catOptions.some((c) => c.slug === ext.categorySlug)
        ? String(ext.categorySlug)
        : form.categorySlug;

      setForm((prev) => ({
        ...prev,
        nameEn: ext.titleEn || prev.nameEn,
        nameUr: ext.titleUr || prev.nameUr,
        brand: ext.brand || prev.brand,
        collectionName: ext.collectionName || prev.collectionName,
        season: ext.season || prev.season,
        categorySlug: detectedCategorySlug,
        subcategorySlug: ext.subcategorySlug || prev.subcategorySlug,
        productType: ext.productType || prev.productType,
        pieceType: ext.pieceType || prev.pieceType,
        code: ext.sku || prev.code,
        tagsText: Array.isArray(ext.tags) && ext.tags.length > 0 ? ext.tags.join(', ') : prev.tagsText,
        colorsText:
          Array.isArray(ext.colors) && ext.colors.length > 0
            ? ext.colors.join(', ')
            : Array.isArray(data.visualObservations?.colors) && data.visualObservations.colors.length > 0
            ? data.visualObservations.colors.join(', ')
            : prev.colorsText,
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
      }));

      // Apply AI Smart Image Organizer assignments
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
      showToast('AI analysis complete! Review all fields & visual observations before approval.', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Network error during AI product analysis.';
      showToast(msg, 'error');
    } finally {
      setAnalyzingAi(false);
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
      showToast('Bilingual descriptions regenerated.', 'success');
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
    showToast('AI edits applied to product form.', 'success');
  };

  const handleSave = async (publishNow: boolean) => {
    if (!user) return;
    if (publishNow && (!qualityReport.canPublish || !adminApproved)) {
      showToast('Complete all mandatory fields and check Admin Approval before publishing.', 'error');
      return;
    }

    const fallbackCode = form.code.trim() || `NZ-${Date.now().toString().slice(-6)}`;
    const fallbackTitle = form.nameEn.trim() || 'Untitled Draft Product';
    const retailNum = Math.max(0, Number(form.retailPrice) || 0);
    const stockNum = Math.max(0, Number(form.stockQuantity) || 0);

    setSavingProduct(true);
    try {
      const organizedClean: OrganizedProductImage[] = orderedMediaItems.map((m) => ({
        url: m.url,
        role: m.role,
        ...(m.caption ? { caption: m.caption.slice(0, 140) } : {}),
      }));

      const payload: Record<string, unknown> = {
        code: fallbackCode.slice(0, 40),
        nameEn: fallbackTitle.slice(0, 160),
        nameUr: form.nameUr.trim().slice(0, 160),
        brand: form.brand.trim().slice(0, 100),
        collectionName: form.collectionName.trim().slice(0, 120),
        productType: form.productType.trim().slice(0, 80),
        tags: parsedTags,
        shortDescriptionEn: form.shortDescriptionEn.trim().slice(0, 600),
        shortDescriptionUr: form.shortDescriptionUr.trim().slice(0, 600),
        descriptionEn: form.descriptionEn.trim().slice(0, 3500),
        descriptionUr: form.descriptionUr.trim().slice(0, 3500),
        marketingDescriptionEn: form.marketingDescriptionEn.trim().slice(0, 2500),
        marketingDescriptionUr: form.marketingDescriptionUr.trim().slice(0, 2500),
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
        videoUrl: productVideos[0] || '',
        productVideos: productVideos.slice(0, 4),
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
      };

      const savedId = await saveInventoryProduct(editingProductId, payload, undefined, {
        wholesalePrice: Number(form.wholesalePrice) || undefined,
        resellerPrice: Number(form.resellerPrice) || undefined,
      });

      onAudit(
        publishNow ? 'AI_PUBLISH_PRODUCT' : 'AI_SAVE_DRAFT',
        `products/${savedId}`,
        `${publishNow ? 'Published' : 'Saved draft'} ${fallbackCode} (${fallbackTitle}) via AI Product Assistant`
      );
      showToast(
        publishNow
          ? `Product "${fallbackTitle}" approved & published to NikZorah storefront!`
          : `Product "${fallbackTitle}" saved as Draft in Firestore.`,
        'success'
      );
      setPreviewOpen(false);
      resetWorkspace();
    } catch {
      showToast('Failed to save product. Check required fields or Firestore permissions.', 'error');
    } finally {
      setSavingProduct(false);
    }
  };

  const loadProductIntoAssistant = (p: ProductDoc) => {
    const tp = tierPricing[p.id];
    setEditingProductId(p.id);
    setSupplierDetails(p.originalSupplierDetails || '');
    setVisualAnalysis(p.aiVisualAnalysis || null);
    setAiDescriptionsSnapshot(p.aiGeneratedDescriptions || null);
    setAdminApproved(p.approvalStatus === 'approved' && p.published);

    const existingOrganized: WorkingMediaItem[] =
      p.organizedImages && p.organizedImages.length > 0
        ? p.organizedImages.map((img) => ({ ...img }))
        : (p.images || []).map((url, idx) => ({
            url,
            role: idx === 0 ? 'Main Product Image' : 'Other Images',
          }));
    setMediaItems(existingOrganized);
    setProductVideos(
      p.productVideos && p.productVideos.length > 0
        ? p.productVideos
        : p.videoUrl
        ? [p.videoUrl]
        : []
    );

    setForm({
      code: p.code,
      nameEn: p.nameEn,
      nameUr: p.nameUr || '',
      brand: p.brand || p.watchBrand || '',
      collectionName: p.collectionName || '',
      season: p.season || '',
      categorySlug: p.categorySlug || 'fabrics',
      subcategorySlug: p.subcategorySlug || '',
      productType: p.productType || '',
      pieceType: p.pieceType || '',
      tagsText: (p.tags || []).join(', '),
      colorsText: (p.colors || []).join(', '),
      variantsText: (p.variants || []).join(', '),
      fabric: p.fabric || '',
      shirtFabric: p.shirtFabric || '',
      dupattaFabric: p.dupattaFabric || '',
      trouserFabric: p.trouserFabric || '',
      fabricQuality: p.fabricQuality || '',
      fabricDetails: p.fabricDetails || '',
      fabricMeasurements: p.fabricMeasurements || '',
      components: p.components || '',
      careInstructions: p.careInstructions || '',
      neckDesign: p.neckDesign || '',
      embroideryDetails: p.embroideryDetails || p.embroidery || '',
      sleevesDetails: p.sleevesDetails || '',
      frontDesign: p.frontDesign || '',
      backDesign: p.backDesign || '',
      dupattaDesign: p.dupattaDesign || '',
      trouserDesign: p.trouserDesign || '',
      wholesalePrice: tp?.wholesale?.price ? String(tp.wholesale.price) : '',
      retailPrice: p.retailPrice ? String(p.retailPrice) : '',
      resellerPrice: tp?.reseller?.price ? String(tp.reseller.price) : '',
      salePrice: p.salePrice ? String(p.salePrice) : '',
      stockQuantity: String(p.stockQuantity ?? ''),
      lowStockThreshold: String(p.lowStockThreshold ?? 5),
      isPreOrder: Boolean(p.isPreOrder),
      featured: Boolean(p.featured),
      isNewArrival: Boolean(p.isNewArrival),
      shortDescriptionEn: p.shortDescriptionEn || '',
      shortDescriptionUr: p.shortDescriptionUr || '',
      descriptionEn: p.descriptionEn || '',
      descriptionUr: p.descriptionUr || '',
      marketingDescriptionEn: p.marketingDescriptionEn || '',
      marketingDescriptionUr: p.marketingDescriptionUr || '',
    });
    showToast(`Loaded "${p.nameEn}" into AI Product Assistant.`, 'info');
  };

  const addSmartTagOrSubcategory = (label: string) => {
    const slugMatch = activeSubOptions.find(
      (s) =>
        s.nameEn.toLowerCase() === label.toLowerCase() ||
        s.slug.toLowerCase() === label.toLowerCase().replace(/\s+/g, '-')
    );
    if (slugMatch) {
      setForm((prev) => ({ ...prev, subcategorySlug: slugMatch.slug }));
    }
    const currentTags = parsedTags;
    if (!currentTags.some((t) => t.toLowerCase() === label.toLowerCase())) {
      setForm((prev) => ({
        ...prev,
        tagsText: [...currentTags, label].join(', '),
      }));
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className={`${cardCls} p-6 flex flex-wrap items-center justify-between gap-4`}>
        <div>
          <div className="flex items-center gap-2">
            <Sparkles className="w-5 h-5 text-[#F06A28]" />
            <h2 className="text-lg font-semibold text-[#1E242B] dark:text-white">
              AI Product Assistant
            </h2>
          </div>
          <p className="text-xs text-[#64748B] dark:text-[#9CA3AF] mt-1">
            Upload product photos &amp; videos, paste or import supplier notes, let AI organize attributes &amp; bilingual copy, then preview and approve before publishing.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {editingProductId && (
            <button
              type="button"
              onClick={resetWorkspace}
              className="px-3 py-2 text-xs font-medium rounded-lg border border-[#E5E7EB] dark:border-white/10 hover:border-[#6366F1]"
            >
              Start New Listing
            </button>
          )}
          <button
            type="button"
            onClick={() => setPreviewOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border border-[#E5E7EB] dark:border-white/15 hover:border-[#F06A28] text-[#1E242B] dark:text-white"
          >
            <Eye className="w-3.5 h-3.5 text-[#F06A28]" />
            <span>Preview Product</span>
          </button>
        </div>
      </div>

      {!geminiConfigured && (
        <div className="p-4 rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-700/50 flex items-start gap-3 text-xs text-amber-900 dark:text-amber-200">
          <Info className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
          <div>
            <p className="font-semibold">Gemini AI Service Not Configured</p>
            <p className="mt-0.5 leading-relaxed">
              Add <span className="font-mono-tabular font-semibold">GEMINI_API_KEY</span> under{' '}
              <strong>Settings &gt; Secrets</strong> to activate multimodal image vision, supplier parsing, and AI editing. Manual product creation, media uploads, preview, drafts, and publishing continue to work normally.
            </p>
          </div>
        </div>
      )}

      {/* Tabbed Intake Card: Image Upload & Vision vs Supplier Product Details */}
      <div className={`${cardCls} overflow-hidden`}>
        {/* Clean Modern Segmented Tab Bar */}
        <div className="px-5 pt-4 pb-3 border-b border-[#E5E7EB] dark:border-white/10 flex flex-wrap items-center justify-between gap-3 bg-[#F8F9FB]/60 dark:bg-[#0D1117]/60">
          <div
            role="tablist"
            aria-label="AI Product Assistant Input Tabs"
            className="inline-flex items-center gap-1 p-1 rounded-xl bg-white dark:bg-[#161B22] border border-[#E5E7EB] dark:border-white/10"
          >
            <button
              id="tab-image-upload"
              type="button"
              role="tab"
              aria-selected={activeInputTab === 'images'}
              aria-controls="panel-image-upload"
              onClick={() => setActiveInputTab('images')}
              className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                activeInputTab === 'images'
                  ? 'bg-[#6366F1] text-white shadow-sm'
                  : 'text-[#64748B] dark:text-[#9CA3AF] hover:text-[#1E242B] dark:hover:text-white'
              }`}
            >
              <ImageIcon className="w-3.5 h-3.5" />
              <span>Image Upload</span>
              <span className="font-mono-tabular opacity-85">({mediaItems.length})</span>
            </button>
            <button
              id="tab-supplier-details"
              type="button"
              role="tab"
              aria-selected={activeInputTab === 'supplier'}
              aria-controls="panel-supplier-details"
              onClick={() => setActiveInputTab('supplier')}
              className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                activeInputTab === 'supplier'
                  ? 'bg-[#6366F1] text-white shadow-sm'
                  : 'text-[#64748B] dark:text-[#9CA3AF] hover:text-[#1E242B] dark:hover:text-white'
              }`}
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Supplier Details</span>
              <span className="font-mono-tabular opacity-85">
                ({supplierDetails.trim() ? 'Ready' : 'Empty'})
              </span>
            </button>
          </div>

          <div className="flex items-center gap-3 text-[11px] text-[#64748B] font-mono-tabular">
            <span>{mediaItems.length} Images</span>
            <span aria-hidden="true">·</span>
            <span>{productVideos.length} Videos</span>
            <span aria-hidden="true">·</span>
            <span>{supplierDetails.trim().length} Chars</span>
          </div>
        </div>

        {/* Tab 1: Image Upload Panel */}
        {activeInputTab === 'images' && (
          <div
            id="panel-image-upload"
            role="tabpanel"
            aria-labelledby="tab-image-upload"
            className="p-5 sm:p-6 space-y-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-[#1E242B] dark:text-white">
                  Upload Product Images &amp; Videos
                </h3>
                <p className="text-[11px] text-[#64748B] mt-0.5">
                  Drag &amp; drop product photos or upload multiple files. Vision AI identifies embroidery, printed patterns, style, and appearance without claiming unconfirmed fabric quality.
                </p>
              </div>
              <button
                type="button"
                disabled={analyzingVisionOnly || mediaItems.length === 0}
                onClick={handleAnalyzeImagesVisionOnly}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg border border-[#6366F1]/40 bg-[#EEF2FF] text-[#4F46E5] dark:bg-[#6366F1]/15 dark:text-[#A5B4FC] hover:bg-[#E0E7FF] disabled:opacity-45 whitespace-nowrap shrink-0 transition-colors"
              >
                {analyzingVisionOnly ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5" />
                )}
                <span>
                  {analyzingVisionOnly ? 'Inspecting Images...' : 'Analyze Images (Vision AI)'}
                </span>
              </button>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              {/* Photo Dropzone & URL */}
              <div className="lg:col-span-7 space-y-3.5">
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDraggingImages(true);
                  }}
                  onDragLeave={() => setIsDraggingImages(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setIsDraggingImages(false);
                    const dropped = Array.from(e.dataTransfer.files || []);
                    handleImageFiles(dropped);
                  }}
                  className={`p-6 rounded-xl border-2 border-dashed text-center transition-colors ${
                    isDraggingImages
                      ? 'border-[#6366F1] bg-[#EEF2FF]/60 dark:bg-[#6366F1]/10'
                      : 'border-[#E5E7EB] dark:border-white/15 bg-[#F8F9FB] dark:bg-[#0D1117]'
                  }`}
                >
                  <ImageIcon className="w-6 h-6 mx-auto text-[#6366F1] mb-2" />
                  <p className="text-xs font-medium text-[#1E242B] dark:text-white">
                    {uploadingMedia ? 'Uploading product images...' : 'Drop product photos here'}
                  </p>
                  <p className="text-[11px] text-[#64748B] mt-0.5">
                    Supports JPEG, PNG, and WebP up to 8 images per AI batch
                  </p>
                  <div className="flex flex-wrap justify-center gap-2 mt-3.5">
                    <label className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[#1E242B] dark:bg-white text-white dark:text-[#0F1419] cursor-pointer hover:opacity-90">
                      <Upload className="w-3.5 h-3.5" />
                      <span>Upload Single / Multiple Images</span>
                      <input
                        type="file"
                        accept="image/*"
                        multiple
                        onChange={(e) => {
                          const files = Array.from(e.target.files || []);
                          e.target.value = '';
                          handleImageFiles(files);
                        }}
                        className="hidden"
                      />
                    </label>
                  </div>
                </div>

                <div className="flex gap-2">
                  <input
                    type="url"
                    value={imageUrlInput}
                    onChange={(e) => setImageUrlInput(e.target.value)}
                    placeholder="Or paste hosted image URL (https://...)"
                    className={`${inputCls} flex-1 font-mono-tabular`}
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const url = imageUrlInput.trim();
                      if (!url) return;
                      setMediaItems((prev) => [
                        ...prev,
                        {
                          url,
                          role: prev.length === 0 ? 'Main Product Image' : 'Other Images',
                          caption: '',
                        },
                      ]);
                      setImageUrlInput('');
                    }}
                    className="px-3.5 py-2 text-xs font-semibold rounded-lg border border-[#E5E7EB] dark:border-white/15 hover:border-[#6366F1] whitespace-nowrap shrink-0"
                  >
                    Add URL
                  </button>
                </div>

                {mediaItems.length > 0 && (
                  <div className="flex flex-wrap gap-2.5 pt-1">
                    {mediaItems.map((m, idx) => (
                      <div
                        key={`thumb-${m.url}-${idx}`}
                        className="relative w-16 h-20 rounded-lg overflow-hidden border border-[#E5E7EB] dark:border-white/15 bg-white dark:bg-[#161B22] group"
                      >
                        <SafeImage
                          src={m.url}
                          alt={m.role}
                          className="w-full h-full object-cover"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setMediaItems((prev) => prev.filter((_, i) => i !== idx))
                          }
                          aria-label="Remove uploaded image"
                          className="absolute top-1 end-1 p-1 rounded bg-black/70 text-white opacity-90 hover:bg-red-600 transition-colors"
                        >
                          <Trash2 className="w-2.5 h-2.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Video Upload Column */}
              <div className="lg:col-span-5 p-4 rounded-xl bg-[#F8F9FB] dark:bg-[#0D1117] border border-[#E5E7EB] dark:border-white/10 space-y-3 flex flex-col justify-between">
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#1E242B] dark:text-white flex items-center gap-1.5">
                      <Film className="w-3.5 h-3.5 text-[#6366F1]" />
                      <span>Product Videos ({productVideos.length})</span>
                    </span>
                    <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#E5E7EB] dark:border-white/15 bg-white dark:bg-[#161B22] hover:border-[#6366F1] cursor-pointer whitespace-nowrap shrink-0">
                      <Upload className="w-3.5 h-3.5 text-[#6366F1]" />
                      <span>{uploadingVideo ? 'Uploading...' : 'Upload Video'}</span>
                      <input
                        type="file"
                        accept="video/*"
                        onChange={(e) => {
                          const files = Array.from(e.target.files || []);
                          e.target.value = '';
                          handleVideoFiles(files);
                        }}
                        className="hidden"
                      />
                    </label>
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="url"
                      value={videoUrlInput}
                      onChange={(e) => setVideoUrlInput(e.target.value)}
                      placeholder="Paste video URL (mp4/webm)"
                      className={`${inputCls} flex-1 font-mono-tabular`}
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const v = videoUrlInput.trim();
                        if (!v) return;
                        setProductVideos((prev) => [...prev, v].slice(0, 4));
                        setVideoUrlInput('');
                      }}
                      className="px-3 py-2 text-xs font-semibold rounded-lg border border-[#E5E7EB] dark:border-white/15 bg-white dark:bg-[#161B22]"
                    >
                      Add
                    </button>
                  </div>
                  {productVideos.length > 0 ? (
                    <div className="space-y-2">
                      {productVideos.map((v, idx) => (
                        <div
                          key={idx}
                          className="p-2 rounded-lg bg-white dark:bg-[#161B22] border border-[#E5E7EB] dark:border-white/10 flex items-center justify-between gap-2 text-[11px]"
                        >
                          <span className="truncate font-mono-tabular text-[#64748B]">{v}</span>
                          <button
                            type="button"
                            onClick={() => setProductVideos((prev) => prev.filter((_, i) => i !== idx))}
                            className="text-red-500 hover:text-red-600 shrink-0"
                          >
                            Remove
                          </button>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-[11px] text-[#64748B] leading-relaxed">
                      Optional garment showcase clips render directly inside the customer Product Details gallery.
                    </p>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => setActiveInputTab('supplier')}
                  className="w-full py-2 text-xs font-medium rounded-lg border border-[#E5E7EB] dark:border-white/15 bg-white dark:bg-[#161B22] hover:border-[#6366F1] text-[#1E242B] dark:text-white transition-colors"
                >
                  Next: Paste Supplier Product Details →
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Tab 2: Supplier Details Text Area & File Import */}
        {activeInputTab === 'supplier' && (
          <div
            id="panel-supplier-details"
            role="tabpanel"
            aria-labelledby="tab-supplier-details"
            className="p-5 sm:p-6 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-[#1E242B] dark:text-white">
                  Supplier Details Analyzer
                </h3>
                <p className="text-[11px] text-[#64748B] mt-0.5">
                  Paste raw supplier notes or import a text/CSV/JSON spec sheet. Confirmed supplier facts are stored with the product for review.
                </p>
              </div>
              <div>
                <input
                  ref={supplierFileInputRef}
                  type="file"
                  accept=".txt,.csv,.json,.md"
                  onChange={handleSupplierFileUpload}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => supplierFileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-[#E5E7EB] dark:border-white/15 hover:border-[#6366F1] whitespace-nowrap shrink-0"
                >
                  <FileText className="w-3.5 h-3.5 text-[#6366F1]" />
                  <span>Upload Supplier Info File</span>
                </button>
              </div>
            </div>

            <textarea
              rows={9}
              value={supplierDetails}
              onChange={(e) => setSupplierDetails(e.target.value)}
              placeholder={`Paste supplier product details here, for example:\nHussain Rehar Velvet Collection 2026\n03PCS UNSTITCHED\nShirt: Velvet\nDupatta: Velvet Shawl\nTrouser: Velvet\nFabric: Velvet Micro 9000\nNeck Sequence Embroidered`}
              className={`${inputCls} w-full leading-relaxed`}
            />
          </div>
        )}

        {/* Shared Action Bar Across Both Tabs */}
        <div className="px-5 sm:px-6 py-3.5 border-t border-[#E5E7EB] dark:border-white/10 bg-[#F8F9FB] dark:bg-[#0D1117] flex flex-wrap items-center justify-between gap-3">
          <p className="text-[11px] text-[#64748B]">
            AI separates visual observations from supplier-confirmed fabrics and never invents prices or stock.
          </p>
          <div className="flex flex-wrap items-center gap-2.5">
            {mediaItems.length > 0 && activeInputTab === 'supplier' && (
              <button
                type="button"
                disabled={analyzingVisionOnly}
                onClick={handleAnalyzeImagesVisionOnly}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border border-[#E5E7EB] dark:border-white/15 bg-white dark:bg-[#161B22] hover:border-[#6366F1] whitespace-nowrap shrink-0"
              >
                {analyzingVisionOnly ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#6366F1]" />
                ) : (
                  <ImageIcon className="w-3.5 h-3.5 text-[#6366F1]" />
                )}
                <span>Vision Inspect Only</span>
              </button>
            )}
            <button
              type="button"
              disabled={analyzingAi || (!supplierDetails.trim() && mediaItems.length === 0)}
              onClick={handleGenerateWithAi}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold rounded-xl bg-gradient-to-r from-[#F06A28] to-[#D9581A] text-white shadow-sm hover:opacity-95 disabled:opacity-45 transition-opacity whitespace-nowrap shrink-0"
            >
              {analyzingAi ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Sparkles className="w-4 h-4" />
              )}
              <span>
                {analyzingAi ? 'Analyzing Images & Details...' : 'Generate Product Information with AI'}
              </span>
            </button>
          </div>
        </div>
      </div>

      {/* Visual Analysis Results (Strictly Separated from Confirmed Specs) */}
      {visualAnalysis && (
        <div className={`${cardCls} p-5 space-y-4`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-[#1E242B] dark:text-white">
                AI Visual Image Analysis (Observed From Photos Only)
              </h3>
              <p className="text-[11px] text-[#64748B]">
                Visual impressions are separated from supplier-confirmed fabrics. Verify unknowns before publishing.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            {[
              ['Clothing Type', visualAnalysis.clothingType],
              ['Visible Fabric Appearance', visualAnalysis.visibleFabricAppearance],
              ['Observed Colors', (visualAnalysis.colors || []).join(', ')],
              ['Visible Embroidery', visualAnalysis.visibleEmbroidery],
              ['Printed Patterns', visualAnalysis.printedPatterns],
              ['Design Style', visualAnalysis.designStyle],
              ['Neck Design', visualAnalysis.neckDesign],
              ['Sleeve Design', visualAnalysis.sleeveDesign],
              ['Dupatta Appearance', visualAnalysis.dupattaAppearance],
              ['Trouser Appearance', visualAnalysis.trouserAppearance],
              ['Presentation Style', visualAnalysis.presentationStyle],
            ].map(([label, val]) => (
              <div
                key={String(label)}
                className="p-3 rounded-xl bg-[#F8F9FB] dark:bg-[#0D1117] border border-[#E5E7EB] dark:border-white/10"
              >
                <p className="text-[10px] font-semibold uppercase tracking-wider text-[#64748B]">
                  {label}
                </p>
                <p className="mt-1 text-xs font-medium text-[#1E242B] dark:text-white">
                  {val && String(val).trim() ? String(val) : 'Unknown'}
                </p>
              </div>
            ))}
          </div>

          {visualAnalysis.unconfirmedQuestions && visualAnalysis.unconfirmedQuestions.length > 0 && (
            <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800/50 text-xs space-y-1">
              <p className="font-semibold text-amber-800 dark:text-amber-300">
                Needs Administrator Confirmation:
              </p>
              {visualAnalysis.unconfirmedQuestions.map((q, i) => (
                <p key={i} className="text-amber-700 dark:text-amber-200">
                  • {q}
                </p>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Smart Product Image Organizer */}
      {mediaItems.length > 0 && (
        <div className={`${cardCls} p-5 space-y-4`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-[#1E242B] dark:text-white">
                3. Smart Product Image Organizer ({mediaItems.length})
              </h3>
              <p className="text-[11px] text-[#64748B]">
                Review AI-assigned roles or manually recategorize each angle. Images remain unaltered.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {mediaItems.map((item, idx) => (
              <div
                key={`${item.url}-${idx}`}
                className={`p-3 rounded-xl border space-y-2.5 ${
                  item.role === 'Main Product Image'
                    ? 'border-[#F06A28] bg-[#FFF7ED]/50 dark:bg-[#F06A28]/5'
                    : 'border-[#E5E7EB] dark:border-white/10 bg-[#F8F9FB] dark:bg-[#0D1117]'
                }`}
              >
                <div className="aspect-[4/5] rounded-lg overflow-hidden bg-white dark:bg-[#161B22] relative">
                  <SafeImage src={item.url} alt={item.role} className="w-full h-full object-cover" />
                  <button
                    type="button"
                    onClick={() => setMediaItems((prev) => prev.filter((_, i) => i !== idx))}
                    aria-label="Remove image"
                    className="absolute top-2 end-2 p-1.5 rounded-lg bg-black/70 text-white hover:bg-red-600 transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>

                <select
                  value={item.role}
                  onChange={(e) => {
                    const nextRole = e.target.value as ProductImageRole;
                    setMediaItems((prev) =>
                      prev.map((m, i) => (i === idx ? { ...m, role: nextRole } : m))
                    );
                  }}
                  className={`${inputCls} w-full`}
                >
                  {IMAGE_ROLES.map((role) => (
                    <option key={role} value={role}>
                      {role}
                    </option>
                  ))}
                </select>

                <input
                  type="text"
                  value={item.caption || ''}
                  onChange={(e) =>
                    setMediaItems((prev) =>
                      prev.map((m, i) => (i === idx ? { ...m, caption: e.target.value } : m))
                    )
                  }
                  placeholder="Optional image caption"
                  className={`${inputCls} w-full`}
                />

                {item.role !== 'Main Product Image' && (
                  <button
                    type="button"
                    onClick={() =>
                      setMediaItems((prev) =>
                        prev.map((m, i) =>
                          i === idx
                            ? { ...m, role: 'Main Product Image' }
                            : m.role === 'Main Product Image'
                            ? { ...m, role: 'Front View' }
                            : m
                        )
                      )
                    }
                    className="w-full py-1.5 text-[11px] font-medium rounded-lg border border-[#E5E7EB] dark:border-white/15 hover:border-[#F06A28]"
                  >
                    Set as Main Product Image
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Step 4: Structured Product Information Form */}
      <div className={`${cardCls} p-6 space-y-6`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-[#1E242B] dark:text-white">
              4. Structured Product Listing &amp; Smart Category Detection
            </h3>
            <p className="text-xs text-[#64748B]">
              Edit every AI-generated field, confirm fabric specifications, and set commercial pricing &amp; stock.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowAiEditor((prev) => !prev)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-[#EEF2FF] text-[#4F46E5] dark:bg-[#6366F1]/20 dark:text-[#A5B4FC]"
          >
            <Edit3 className="w-3.5 h-3.5" />
            <span>{showAiEditor ? 'Hide AI Product Editor' : 'Open AI Product Editor'}</span>
          </button>
        </div>

        {showAiEditor && (
          <AiProductEditorPanel
            productDraft={form}
            originalSupplierDetails={supplierDetails}
            onApplyUpdates={handleApplyAiEdit}
            onClose={() => setShowAiEditor(false)}
          />
        )}

        {/* Smart Category Detection */}
        <div className="p-4 rounded-xl bg-[#F8F9FB] dark:bg-[#0D1117] border border-[#E5E7EB] dark:border-white/10 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-semibold text-[#1E242B] dark:text-white flex items-center gap-1.5">
              <Layers className="w-3.5 h-3.5 text-[#F06A28]" />
              <span>Smart Category &amp; Collection Tagging</span>
            </p>
            {suggestedSubcategories.length > 0 && (
              <span className="text-[11px] text-[#6366F1] font-medium">
                AI Suggested: {suggestedSubcategories.join(' · ')}
              </span>
            )}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {FABRIC_SMART_TAGS.map((label) => {
              const selected = parsedTags.some((t) => t.toLowerCase() === label.toLowerCase());
              return (
                <button
                  key={label}
                  type="button"
                  onClick={() => addSmartTagOrSubcategory(label)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors ${
                    selected
                      ? 'border-[#F06A28] bg-[#FFF7ED] text-[#F06A28] dark:bg-[#F06A28]/20'
                      : 'border-[#E5E7EB] dark:border-white/10 text-[#475569] dark:text-[#9CA3AF] hover:border-[#F06A28]'
                  }`}
                >
                  {selected ? `✓ ${label}` : `+ ${label}`}
                </button>
              );
            })}
          </div>
        </div>

        {/* Basic Information */}
        <div className="space-y-3">
          <h4 className="text-xs font-semibold uppercase tracking-wider text-[#64748B]">
            Basic Information
          </h4>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            <div>
              <label className="text-[11px] text-[#64748B] block mb-1">Product Title (English) *</label>
              <input
                value={form.nameEn}
                onChange={(e) => setForm({ ...form, nameEn: e.target.value })}
                placeholder="e.g. Hussain Rehar Embroidered Velvet 3Pc"
                className={`${inputCls} w-full`}
              />
            </div>
            <div>
              <label className="text-[11px] text-[#64748B] block mb-1">Product Title (اردو)</label>
              <input
                dir="rtl"
                value={form.nameUr}
                onChange={(e) => setForm({ ...form, nameUr: e.target.value })}
                placeholder="اردو عنوان"
                className={`${inputCls} w-full`}
              />
            </div>
            <div>
              <label className="text-[11px] text-[#64748B] block mb-1">SKU / Product Code *</label>
              <input
                value={form.code}
                onChange={(e) => setForm({ ...form, code: e.target.value })}
                placeholder="e.g. NZ-VL-2026-01"
                className={`${inputCls} w-full font-mono-tabular`}
              />
            </div>
            <div>
              <label className="text-[11px] text-[#64748B] block mb-1">Brand</label>
              <input
                value={form.brand}
                onChange={(e) => setForm({ ...form, brand: e.target.value })}
                placeholder="e.g. Hussain Rehar / NikZorah"
                className={`${inputCls} w-full`}
              />
            </div>
            <div>
              <label className="text-[11px] text-[#64748B] block mb-1">Collection</label>
              <input
                value={form.collectionName}
                onChange={(e) => setForm({ ...form, collectionName: e.target.value })}
                placeholder="e.g. Velvet Collection 2026"
                className={`${inputCls} w-full`}
              />
            </div>
            <div>
              <label className="text-[11px] text-[#64748B] block mb-1">Season</label>
              <input
                value={form.season}
                onChange={(e) => setForm({ ...form, season: e.target.value })}
                placeholder="Winter / Summer / Festive / All-Season"
                className={`${inputCls} w-full`}
              />
            </div>
            <div>
              <label className="text-[11px] text-[#64748B] block mb-1">Category *</label>
              <select
                value={form.categorySlug}
                onChange={(e) =>
                  setForm({ ...form, categorySlug: e.target.value, subcategorySlug: '' })
                }
                className={`${inputCls} w-full`}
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
                className={`${inputCls} w-full`}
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
              <label className="text-[11px] text-[#64748B] block mb-1">Product Type / Pieces</label>
              <input
                value={form.pieceType || form.productType}
                onChange={(e) =>
                  setForm({ ...form, pieceType: e.target.value, productType: e.target.value })
                }
                placeholder="e.g. 03PCS Unstitched"
                className={`${inputCls} w-full`}
              />
            </div>
            <div>
              <label className="text-[11px] text-[#64748B] block mb-1">Product Tags (comma-separated)</label>
              <input
                value={form.tagsText}
                onChange={(e) => setForm({ ...form, tagsText: e.target.value })}
                placeholder="Velvet, Unstitched Suits, Winter Collection"
                className={`${inputCls} w-full`}
              />
            </div>
            <div>
              <label className="text-[11px] text-[#64748B] block mb-1">Colors (comma-separated)</label>
              <input
                value={form.colorsText}
                onChange={(e) => setForm({ ...form, colorsText: e.target.value })}
                placeholder="Emerald Green, Gold"
                className={`${inputCls} w-full`}
              />
            </div>
            <div>
              <label className="text-[11px] text-[#64748B] block mb-1">Variants / Sizes</label>
              <input
                value={form.variantsText}
                onChange={(e) => setForm({ ...form, variantsText: e.target.value })}
                placeholder="Unstitched, S, M, L"
                className={`${inputCls} w-full`}
              />
            </div>
          </div>
        </div>

        {/* Fabric Specifications */}
        <div className="space-y-3 pt-4 border-t border-[#E5E7EB] dark:border-white/10">
          <h4 className="text-xs font-semibold uppercase tracking-wider text-[#64748B]">
            Fabric Specifications (Supplier-Confirmed)
          </h4>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            <input
              value={form.fabric}
              onChange={(e) => setForm({ ...form, fabric: e.target.value })}
              placeholder="Primary Fabric (leave blank if unconfirmed)"
              className={inputCls}
            />
            <input
              value={form.shirtFabric}
              onChange={(e) => setForm({ ...form, shirtFabric: e.target.value })}
              placeholder="Shirt Fabric (e.g. Velvet Micro 9000)"
              className={inputCls}
            />
            <input
              value={form.dupattaFabric}
              onChange={(e) => setForm({ ...form, dupattaFabric: e.target.value })}
              placeholder="Dupatta Fabric (e.g. Velvet Shawl)"
              className={inputCls}
            />
            <input
              value={form.trouserFabric}
              onChange={(e) => setForm({ ...form, trouserFabric: e.target.value })}
              placeholder="Trouser Fabric (e.g. Velvet / Cambric)"
              className={inputCls}
            />
            <input
              value={form.fabricQuality}
              onChange={(e) => setForm({ ...form, fabricQuality: e.target.value })}
              placeholder="Fabric Quality (e.g. Micro 9000 / 80-80 Lawn)"
              className={inputCls}
            />
            <input
              value={form.fabricMeasurements}
              onChange={(e) => setForm({ ...form, fabricMeasurements: e.target.value })}
              placeholder="Fabric Measurements (only if supplied)"
              className={inputCls}
            />
            <textarea
              rows={2}
              value={form.fabricDetails}
              onChange={(e) => setForm({ ...form, fabricDetails: e.target.value })}
              placeholder="Additional Fabric Details"
              className={`${inputCls} sm:col-span-3`}
            />
          </div>
        </div>

        {/* Design Specifications */}
        <div className="space-y-3 pt-4 border-t border-[#E5E7EB] dark:border-white/10">
          <h4 className="text-xs font-semibold uppercase tracking-wider text-[#64748B]">
            Design Specifications
          </h4>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            <input
              value={form.neckDesign}
              onChange={(e) => setForm({ ...form, neckDesign: e.target.value })}
              placeholder="Neck Design (e.g. Sequence Embroidered)"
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
              placeholder="Sleeves Details"
              className={inputCls}
            />
            <input
              value={form.frontDesign}
              onChange={(e) => setForm({ ...form, frontDesign: e.target.value })}
              placeholder="Front Design"
              className={inputCls}
            />
            <input
              value={form.backDesign}
              onChange={(e) => setForm({ ...form, backDesign: e.target.value })}
              placeholder="Back Design"
              className={inputCls}
            />
            <input
              value={form.dupattaDesign}
              onChange={(e) => setForm({ ...form, dupattaDesign: e.target.value })}
              placeholder="Dupatta Design"
              className={inputCls}
            />
            <input
              value={form.trouserDesign}
              onChange={(e) => setForm({ ...form, trouserDesign: e.target.value })}
              placeholder="Trouser Design"
              className={inputCls}
            />
            <input
              value={form.components}
              onChange={(e) => setForm({ ...form, components: e.target.value })}
              placeholder="Suit Components (e.g. Shirt, Dupatta, Trouser)"
              className={inputCls}
            />
            <input
              value={form.careInstructions}
              onChange={(e) => setForm({ ...form, careInstructions: e.target.value })}
              placeholder="Care Instructions"
              className={inputCls}
            />
          </div>
        </div>

        {/* Commercial Information */}
        <div className="space-y-3 pt-4 border-t border-[#E5E7EB] dark:border-white/10">
          <h4 className="text-xs font-semibold uppercase tracking-wider text-[#64748B]">
            Commercial Information (Enter Real Prices &amp; Stock)
          </h4>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3.5">
            <div>
              <label className="text-[11px] text-[#64748B] block mb-1">Wholesale Price (PKR)</label>
              <input
                type="number"
                min={0}
                value={form.wholesalePrice}
                onChange={(e) => setForm({ ...form, wholesalePrice: e.target.value })}
                placeholder="Optional"
                className={`${inputCls} w-full font-mono-tabular`}
              />
            </div>
            <div>
              <label className="text-[11px] text-[#64748B] block mb-1">Retail Price (PKR) *</label>
              <input
                type="number"
                min={0}
                value={form.retailPrice}
                onChange={(e) => setForm({ ...form, retailPrice: e.target.value })}
                placeholder="Required"
                className={`${inputCls} w-full font-mono-tabular`}
              />
            </div>
            <div>
              <label className="text-[11px] text-[#64748B] block mb-1">Reseller Price (PKR)</label>
              <input
                type="number"
                min={0}
                value={form.resellerPrice}
                onChange={(e) => setForm({ ...form, resellerPrice: e.target.value })}
                placeholder="Optional"
                className={`${inputCls} w-full font-mono-tabular`}
              />
            </div>
            <div>
              <label className="text-[11px] text-[#64748B] block mb-1">Discount / Sale Price</label>
              <input
                type="number"
                min={0}
                value={form.salePrice}
                onChange={(e) => setForm({ ...form, salePrice: e.target.value })}
                placeholder="Optional"
                className={`${inputCls} w-full font-mono-tabular`}
              />
            </div>
            <div>
              <label className="text-[11px] text-[#64748B] block mb-1">Stock Quantity</label>
              <input
                type="number"
                min={0}
                value={form.stockQuantity}
                onChange={(e) => setForm({ ...form, stockQuantity: e.target.value })}
                placeholder="e.g. 15"
                className={`${inputCls} w-full font-mono-tabular`}
              />
            </div>
          </div>
          <div className="flex flex-wrap gap-5 text-xs pt-1">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={form.isNewArrival}
                onChange={(e) => setForm({ ...form, isNewArrival: e.target.checked })}
                className="accent-[#F06A28]"
              />
              <span>Show in New Arrivals</span>
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={form.featured}
                onChange={(e) => setForm({ ...form, featured: e.target.checked })}
                className="accent-[#F06A28]"
              />
              <span>Featured Collection Item</span>
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={form.isPreOrder}
                onChange={(e) => setForm({ ...form, isPreOrder: e.target.checked })}
                className="accent-[#F06A28]"
              />
              <span>Pre-Order Listing</span>
            </label>
          </div>
        </div>

        {/* Bilingual Descriptions (Short, Full, Marketing in EN + UR) */}
        <div className="space-y-4 pt-4 border-t border-[#E5E7EB] dark:border-white/10">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-[#64748B]">
              Bilingual Descriptions (English &amp; اردو)
            </h4>
            <button
              type="button"
              disabled={regeneratingDesc}
              onClick={handleRegenerateDescriptions}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#E5E7EB] dark:border-white/15 hover:border-[#6366F1] disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-[#6366F1] ${regeneratingDesc ? 'animate-spin' : ''}`} />
              <span>{regeneratingDesc ? 'Regenerating...' : 'Regenerate Description'}</span>
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
            <div>
              <label className="text-[11px] font-medium text-[#64748B] block mb-1">
                A. Short Description (English)
              </label>
              <textarea
                rows={2}
                value={form.shortDescriptionEn}
                onChange={(e) => setForm({ ...form, shortDescriptionEn: e.target.value })}
                placeholder="Attractive concise intro..."
                className={`${inputCls} w-full`}
              />
            </div>
            <div>
              <label className="text-[11px] font-medium text-[#64748B] block mb-1">
                A. Short Description (اردو)
              </label>
              <textarea
                rows={2}
                dir="rtl"
                value={form.shortDescriptionUr}
                onChange={(e) => setForm({ ...form, shortDescriptionUr: e.target.value })}
                placeholder="مختصر تعارف..."
                className={`${inputCls} w-full`}
              />
            </div>

            <div>
              <label className="text-[11px] font-medium text-[#64748B] block mb-1">
                B. Full Product Description (English) *
              </label>
              <textarea
                rows={4}
                value={form.descriptionEn}
                onChange={(e) => setForm({ ...form, descriptionEn: e.target.value })}
                placeholder="Complete confirmed product specification overview..."
                className={`${inputCls} w-full`}
              />
            </div>
            <div>
              <label className="text-[11px] font-medium text-[#64748B] block mb-1">
                B. Full Product Description (اردو)
              </label>
              <textarea
                rows={4}
                dir="rtl"
                value={form.descriptionUr}
                onChange={(e) => setForm({ ...form, descriptionUr: e.target.value })}
                placeholder="مکمل تفصیل..."
                className={`${inputCls} w-full`}
              />
            </div>

            <div>
              <label className="text-[11px] font-medium text-[#64748B] block mb-1">
                C. Marketing &amp; Social Description (English)
              </label>
              <textarea
                rows={3}
                value={form.marketingDescriptionEn}
                onChange={(e) => setForm({ ...form, marketingDescriptionEn: e.target.value })}
                placeholder="Promotional copy for social media & campaigns..."
                className={`${inputCls} w-full`}
              />
            </div>
            <div>
              <label className="text-[11px] font-medium text-[#64748B] block mb-1">
                C. Marketing &amp; Social Description (اردو)
              </label>
              <textarea
                rows={3}
                dir="rtl"
                value={form.marketingDescriptionUr}
                onChange={(e) => setForm({ ...form, marketingDescriptionUr: e.target.value })}
                placeholder="تشہیری تحریر..."
                className={`${inputCls} w-full`}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Step 5: Quality Checker, Approval & Final Actions */}
      <div className={`${cardCls} p-6 space-y-5`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base font-semibold text-[#1E242B] dark:text-white flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#6366F1]" />
            <span>5. AI Quality Checker &amp; Admin Approval Gate</span>
          </h3>
          <span
            className={`text-xs font-semibold font-mono-tabular ${
              qualityReport.canPublish ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'
            }`}
          >
            {qualityReport.blockers.length} Blockers · {qualityReport.warnings.length} Warnings
          </span>
        </div>

        {(qualityReport.blockers.length > 0 || qualityReport.warnings.length > 0) ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
            {qualityReport.blockers.length > 0 && (
              <div className="p-4 rounded-xl bg-red-50/70 dark:bg-red-950/20 border border-red-200 dark:border-red-800/50 space-y-1.5">
                <p className="font-semibold text-red-700 dark:text-red-300 flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4" />
                  <span>Required Before Publishing</span>
                </p>
                {qualityReport.blockers.map((b) => (
                  <p key={b.id} className="text-red-700 dark:text-red-300">
                    • <strong>{b.field}:</strong> {b.message}
                  </p>
                ))}
              </div>
            )}
            {qualityReport.warnings.length > 0 && (
              <div className="p-4 rounded-xl bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800/50 space-y-1.5">
                <p className="font-semibold text-amber-800 dark:text-amber-300 flex items-center gap-1.5">
                  <Info className="w-4 h-4" />
                  <span>Recommended Review Warnings</span>
                </p>
                {qualityReport.warnings.map((w) => (
                  <p key={w.id} className="text-amber-800 dark:text-amber-200">
                    • <strong>{w.field}:</strong> {w.message}
                  </p>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-800/50 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4" />
            <span>All mandatory listing checks passed cleanly.</span>
          </div>
        )}

        <label className="p-4 rounded-xl bg-[#F8F9FB] dark:bg-[#0D1117] border border-[#E5E7EB] dark:border-white/10 flex items-start gap-3 cursor-pointer text-xs">
          <input
            type="checkbox"
            checked={adminApproved}
            onChange={(e) => setAdminApproved(e.target.checked)}
            className="mt-0.5 w-4 h-4 accent-[#F06A28]"
          />
          <div>
            <p className="font-semibold text-[#1E242B] dark:text-white">
              Approve Product for NikZorah Storefront
            </p>
            <p className="text-[#64748B] mt-0.5">
              I have reviewed the images, confirmed fabric materials, verified retail/trade pricing &amp; stock, and explicitly approve this listing.
            </p>
          </div>
        </label>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
          <button
            type="button"
            onClick={() => setPreviewOpen(true)}
            className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-xl border border-[#E5E7EB] dark:border-white/15 hover:border-[#F06A28]"
          >
            <Eye className="w-4 h-4 text-[#F06A28]" />
            <span>Preview Complete Listing</span>
          </button>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={savingProduct}
              onClick={() => handleSave(false)}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold rounded-xl border border-[#E5E7EB] dark:border-white/15 bg-white dark:bg-[#0D1117] hover:border-[#6366F1] disabled:opacity-50"
            >
              <Save className="w-4 h-4" />
              <span>{savingProduct ? 'Saving...' : 'SAVE AS DRAFT'}</span>
            </button>
            <button
              type="button"
              disabled={savingProduct || !qualityReport.canPublish || !adminApproved}
              onClick={() => handleSave(true)}
              className="inline-flex items-center gap-2 px-6 py-2.5 text-xs font-semibold rounded-xl bg-[#F06A28] hover:bg-[#D9581A] text-white disabled:opacity-45 transition-colors"
            >
              <Globe className="w-4 h-4" />
              <span>{savingProduct ? 'Publishing...' : 'PUBLISH PRODUCT'}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Drafts & AI-Assisted Listings Queue */}
      {draftsAndAiProducts.length > 0 && (
        <div className={`${cardCls} p-6 space-y-4`}>
          <div>
            <h3 className="text-base font-semibold text-[#1E242B] dark:text-white">
              Saved Drafts &amp; AI-Assisted Listings ({draftsAndAiProducts.length})
            </h3>
            <p className="text-xs text-[#64748B]">
              Resume any saved draft or previously generated listing to review, edit with AI, or publish.
            </p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {draftsAndAiProducts.map((item) => (
              <div
                key={item.id}
                className="p-3.5 rounded-xl bg-[#F8F9FB] dark:bg-[#0D1117] border border-[#E5E7EB] dark:border-white/10 flex items-center justify-between gap-3 text-xs"
              >
                <div className="flex items-center gap-3 min-w-0">
                  {item.images?.[0] ? (
                    <SafeImage
                      src={item.images[0]}
                      alt={item.nameEn}
                      className="w-11 h-12 rounded-lg object-cover shrink-0"
                    />
                  ) : (
                    <div className="w-11 h-12 rounded-lg bg-[#E5E7EB] dark:bg-white/10 shrink-0" />
                  )}
                  <div className="min-w-0">
                    <p className="font-semibold text-[#1E242B] dark:text-white truncate">
                      {item.nameEn}
                    </p>
                    <p className="text-[11px] font-mono-tabular text-[#64748B] truncate">
                      {item.code} · {item.published ? 'Published' : 'Draft'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => loadProductIntoAssistant(item)}
                  className="px-3 py-1.5 rounded-lg bg-[#1E242B] dark:bg-[#6366F1] text-white text-[11px] font-medium shrink-0 hover:opacity-90"
                >
                  Load
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      <ProductPreviewModal
        open={previewOpen}
        onClose={() => setPreviewOpen(false)}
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
          wholesalePrice: Number(form.wholesalePrice) || 0,
          resellerPrice: Number(form.resellerPrice) || 0,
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
          productVideos,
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
