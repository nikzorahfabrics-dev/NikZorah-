import React, { useMemo, useState } from 'react';
import {
  Plus,
  Trash2,
  Truck,
  Layers,
  Check,
  Banknote,
  CheckCircle2,
  Pin,
  PinOff,
  ArrowUp,
  ArrowDown,
  RotateCcw,
  Wand2,
  Sparkles,
  Search,
  Eye,
} from 'lucide-react';
import { AiProductEditorPanel, type AiProductEditUpdates } from '../../components/admin/AiProductEditorPanel';
import { AdminReauthModal } from '../../components/admin/AdminReauthModal';
import { sendAdminAuditEvent } from '../../lib/adminSecurityClient';
import {
  collection,
  deleteField,
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { productMatchesCategory, useApp } from '../../contexts/AppContext';
import {
  auth,
  db,
  formatFirestoreErrorMessage,
  handleFirestoreError,
  OperationType,
} from '../../lib/firebase';
import {
  publishAdminProduct,
  removeCatalogCategory,
  removeInventoryProduct,
  saveCategoryWithSubcategories,
  saveInventoryProduct,
} from '../../lib/firestore';
import { evaluateProductQuality } from '../../components/admin/ProductQualityChecker';
import {
  DEFAULT_CATEGORIES,
  FUTURE_CATEGORY_TEMPLATES,
} from '../../i18n/translations';
import { getLocalizedProductTitle, getProductCardThumbUrl } from '../../lib/i18nHelpers';
import { cleanupOrphanedProductMedia } from '../../services/mediaUploadOptimizer';
import type {
  CategoryDoc,
  CategoryFilterProfile,
  OrderDoc,
  OrderStatus,
  PaymentStatus,
  ProductDoc,
  SubcategoryDef,
} from '../../types/nikzorah';

const inputCls =
  'px-3 py-2 text-xs rounded-lg border border-[#E5E7EB] dark:border-white/10 bg-white dark:bg-[#0D1117] text-[#1E242B] dark:text-white focus:outline-none focus:border-[#6366F1]';
const cardCls =
  'rounded-2xl bg-white dark:bg-[#161B22] border border-[#E5E7EB] dark:border-white/10 shadow-[0_1px_2px_rgba(16,24,40,0.04)]';
const primaryBtnCls =
  'inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-[#6366F1] hover:bg-[#4F46E5] text-white transition-colors disabled:opacity-50';

export const AdminCategoriesTab: React.FC<{
  allCategories: CategoryDoc[];
  onAudit: (action: string, targetPath: string, summary: string) => void;
}> = ({ allCategories, onAudit }) => {
  const { user, showToast, initializeCatalogSchema, publicSettings, isSuperAdmin, language } = useApp();
  const isUr = language === 'ur';
  const [editingSlug, setEditingSlug] = useState<string | null>(null);
  const [confirmDeleteSlug, setConfirmDeleteSlug] = useState<string | null>(null);
  const [pendingDeleteCategory, setPendingDeleteCategory] = useState<CategoryDoc | null>(null);
  const [seeding, setSeeding] = useState(false);
  const [savingPins, setSavingPins] = useState(false);

  const [catForm, setCatForm] = useState({
    slug: '',
    nameEn: '',
    nameUr: '',
    descriptionEn: '',
    descriptionUr: '',
    imageUrl: '',
    bannerUrl: '',
    sortOrder: 1,
    filterProfile: 'general' as CategoryFilterProfile,
    active: false,
    visibleOnHome: false,
    showWhenEmpty: true,
    launchAt: '',
    seoTitle: '',
    seoDescription: '',
  });
  const [subcategories, setSubcategories] = useState<SubcategoryDef[]>([]);
  const [newSub, setNewSub] = useState({ slug: '', nameEn: '', nameUr: '', active: true });

  const resetForm = () => {
    setEditingSlug(null);
    setCatForm({
      slug: '',
      nameEn: '',
      nameUr: '',
      descriptionEn: '',
      descriptionUr: '',
      imageUrl: '',
      bannerUrl: '',
      sortOrder: allCategories.length + 1,
      filterProfile: 'general',
      active: false,
      visibleOnHome: false,
      showWhenEmpty: true,
      launchAt: '',
      seoTitle: '',
      seoDescription: '',
    });
    setSubcategories([]);
  };

  const handleSeedInitialCategories = async () => {
    setSeeding(true);
    try {
      await initializeCatalogSchema(true);
      onAudit('SEED_CATEGORIES', 'categories', 'Initialized categories & subcategories schema in Firestore');
      showToast(isUr ? 'فائر اسٹور میں کیٹیگریز اور ذیلی کیٹیگریز شروع کر دی گئیں۔' : 'Categories & Subcategories initialized in Firestore.', 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'categories');
    } finally {
      setSeeding(false);
    }
  };

  const handleCreateTemplateDraft = async (tpl: Omit<CategoryDoc, 'id'>) => {
    try {
      await setDoc(doc(db, 'categories', tpl.slug), {
        slug: tpl.slug,
        nameEn: tpl.nameEn,
        nameUr: tpl.nameUr || '',
        descriptionEn: tpl.descriptionEn || '',
        descriptionUr: tpl.descriptionUr || '',
        sortOrder: tpl.sortOrder,
        active: false,
        visibleOnHome: false,
        showWhenEmpty: false,
        filterProfile: tpl.filterProfile || 'general',
        subcategories: tpl.subcategories || [],
        updatedAt: serverTimestamp(),
      });
      onAudit('CREATE_CATEGORY_DRAFT', `categories/${tpl.slug}`, `Created disabled draft for ${tpl.nameEn}`);
      showToast(
        isUr
          ? `${tpl.nameUr || tpl.nameEn} بطور غیر فعال ڈرافٹ شامل ہو گئی (فعال ہونے تک صارفین سے پوشیدہ رہے گی)۔`
          : `${tpl.nameEn} added as a disabled draft (hidden from customers until activated).`,
        'success'
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `categories/${tpl.slug}`);
    }
  };

  const handleSaveCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanSlug = (editingSlug || catForm.slug)
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '');

    if (cleanSlug.length < 2) {
      showToast(
        isUr ? 'کیٹیگری سلگ کم از کم 2 حروف یا اعداد پر مشتمل ہونا چاہیے۔' : 'Category slug must be at least 2 alphanumeric characters.',
        'error'
      );
      return;
    }

    try {
      const boundedSubs = subcategories.slice(0, 30);
      await saveCategoryWithSubcategories(cleanSlug, {
        slug: cleanSlug,
        nameEn: catForm.nameEn.trim(),
        nameUr: catForm.nameUr.trim(),
        descriptionEn: catForm.descriptionEn.trim(),
        descriptionUr: catForm.descriptionUr.trim(),
        imageUrl: catForm.imageUrl.trim(),
        bannerUrl: catForm.bannerUrl.trim(),
        sortOrder: Number(catForm.sortOrder) || 1,
        filterProfile: catForm.filterProfile,
        active: catForm.active,
        visibleOnHome: catForm.visibleOnHome,
        showWhenEmpty: catForm.showWhenEmpty,
        launchAt: catForm.launchAt.trim(),
        seoTitle: catForm.seoTitle.trim(),
        seoDescription: catForm.seoDescription.trim(),
        subcategories: boundedSubs,
      });
      onAudit(
        editingSlug ? 'UPDATE_CATEGORY' : 'CREATE_CATEGORY',
        `categories/${cleanSlug}`,
        `Saved category ${catForm.nameEn} (active=${catForm.active})`
      );
      showToast(
        isUr ? `کیٹیگری "${catForm.nameUr || catForm.nameEn}" اور ذیلی کیٹیگریز محفوظ ہو گئیں۔` : `Category "${catForm.nameEn}" & subcategories saved.`,
        'success'
      );
      resetForm();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `categories/${cleanSlug}`);
    }
  };

  const handleEditCategory = (cat: CategoryDoc) => {
    setEditingSlug(cat.slug);
    setCatForm({
      slug: cat.slug,
      nameEn: cat.nameEn,
      nameUr: cat.nameUr || '',
      descriptionEn: cat.descriptionEn || '',
      descriptionUr: cat.descriptionUr || '',
      imageUrl: cat.imageUrl || '',
      bannerUrl: cat.bannerUrl || '',
      sortOrder: cat.sortOrder || 1,
      filterProfile: cat.filterProfile || 'general',
      active: Boolean(cat.active),
      visibleOnHome: cat.visibleOnHome ?? true,
      showWhenEmpty: cat.showWhenEmpty ?? true,
      launchAt: cat.launchAt || '',
      seoTitle: cat.seoTitle || '',
      seoDescription: cat.seoDescription || '',
    });
    setSubcategories(cat.subcategories || []);
  };

  const handleToggleActive = async (cat: CategoryDoc) => {
    try {
      await updateDoc(doc(db, 'categories', cat.id || cat.slug), {
        active: !cat.active,
        visibleOnHome: !cat.active,
        updatedAt: serverTimestamp(),
      });
      onAudit('TOGGLE_CATEGORY', `categories/${cat.slug}`, `${cat.nameEn} -> active=${!cat.active}`);
      showToast(
        isUr
          ? `${cat.nameUr || cat.nameEn} ${!cat.active ? 'اسٹور فرنٹ پر فعال ہو گئی' : 'اسٹور فرنٹ سے پوشیدہ ہو گئی'}۔`
          : `${cat.nameEn} ${!cat.active ? 'activated on storefront' : 'hidden from storefront'}.`,
        'info'
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `categories/${cat.slug}`);
    }
  };

  const handleAddSubcategory = () => {
    const cleanSubSlug = newSub.slug
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '');
    if (!cleanSubSlug || !newSub.nameEn.trim()) {
      showToast(isUr ? 'ذیلی کیٹیگری سلگ اور انگریزی نام درج کریں۔' : 'Enter subcategory slug and English name.', 'error');
      return;
    }
    if (subcategories.some((s) => s.slug === cleanSubSlug)) {
      showToast(isUr ? 'ذیلی کیٹیگری سلگ پہلے سے موجود ہے۔' : 'Subcategory slug already exists.', 'error');
      return;
    }
    setSubcategories((prev) => [
      ...prev,
      {
        slug: cleanSubSlug,
        nameEn: newSub.nameEn.trim(),
        nameUr: newSub.nameUr.trim(),
        active: newSub.active,
        sortOrder: prev.length + 1,
      },
    ]);
    setNewSub({ slug: '', nameEn: '', nameUr: '', active: true });
  };

  const existingSlugs = new Set(allCategories.map((c) => c.slug));
  const categorySource = allCategories.length > 0 ? allCategories : DEFAULT_CATEGORIES;
  const categoryBySlug = new Map(categorySource.map((c) => [c.slug, c]));

  const hasCustomPins = Array.isArray(publicSettings.pinnedCategorySlugs);
  const pinnedSlugs = hasCustomPins
    ? (publicSettings.pinnedCategorySlugs || []).filter((slug) => categoryBySlug.has(slug))
    : categorySource
        .filter((c) => c.active && c.visibleOnHome !== false)
        .map((c) => c.slug);

  const pinnedCategoryList = pinnedSlugs
    .map((slug) => categoryBySlug.get(slug))
    .filter((c): c is CategoryDoc => Boolean(c));
  const unpinnedCategoryList = categorySource.filter((c) => !pinnedSlugs.includes(c.slug));

  const persistPinnedOrder = async (
    nextSlugs: string[],
    opts?: { toggledSlug?: string; nextVisibleOnHome?: boolean; resetToAuto?: boolean }
  ) => {
    setSavingPins(true);
    try {
      if (isSuperAdmin) {
        const cleanSettings = Object.fromEntries(
          Object.entries(publicSettings).filter(([, val]) => val !== undefined)
        );
        await setDoc(
          doc(db, 'appSettings', 'public'),
          {
            ...cleanSettings,
            pinnedCategorySlugs: opts?.resetToAuto ? deleteField() : nextSlugs,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
      }

      if (opts?.toggledSlug && existingSlugs.has(opts.toggledSlug)) {
        await updateDoc(doc(db, 'categories', opts.toggledSlug), {
          visibleOnHome: Boolean(opts.nextVisibleOnHome),
          updatedAt: serverTimestamp(),
        });
      }

      onAudit(
        'UPDATE_FEATURED_COLLECTIONS',
        'appSettings/public',
        opts?.resetToAuto
          ? 'Reset homepage Featured Collections to automatic active categories'
          : `Pinned homepage categories: ${nextSlugs.join(', ') || 'none'}`
      );
      showToast(
        opts?.resetToAuto
          ? isUr
            ? 'فیچرڈ کلیکشنز ڈیفالٹ فعال ترتیب پر ری سیٹ کر دی گئیں۔'
            : 'Featured Collections reset to default active order.'
          : isUr
          ? 'ہوم پیج فیچرڈ کلیکشنز اپ ڈیٹ کر دی گئیں۔'
          : 'Homepage Featured Collections updated.',
        'success'
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'appSettings/public');
    } finally {
      setSavingPins(false);
    }
  };

  const handleTogglePin = async (cat: CategoryDoc) => {
    const currentlyPinned = pinnedSlugs.includes(cat.slug);
    const nextSlugs = currentlyPinned
      ? pinnedSlugs.filter((s) => s !== cat.slug)
      : [...pinnedSlugs, cat.slug];
    await persistPinnedOrder(nextSlugs, {
      toggledSlug: cat.slug,
      nextVisibleOnHome: !currentlyPinned,
    });
  };

  const handleMovePinned = async (index: number, direction: -1 | 1) => {
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= pinnedSlugs.length) return;
    const nextSlugs = [...pinnedSlugs];
    const [moved] = nextSlugs.splice(index, 1);
    nextSlugs.splice(targetIdx, 0, moved);
    await persistPinnedOrder(nextSlugs);
  };

  return (
    <div className="space-y-6">
      <div className={`${cardCls} p-6 flex flex-wrap items-center justify-between gap-4`}>
        <div>
          <h2 className="text-lg font-semibold text-[#1E242B] dark:text-white">
            {isUr ? 'کیٹیگریز اور ذیلی کیٹیگریز' : 'Categories & Subcategories'}
          </h2>
          <p className="text-xs text-[#64748B] dark:text-[#9CA3AF] mt-1">
            {isUr
              ? 'صرف فعال کیٹیگریز اسٹور فرنٹ، نیویگیشن اور فلٹرز میں نظر آتی ہیں۔ ہوم پیج فیچرڈ کلیکشنز ترتیب دینے کے لیے نیچے کیٹیگریز پن کریں۔'
              : 'Only active categories appear on the customer storefront, navigation, and filters. Pin specific categories below to curate the homepage Featured Collections section.'}
          </p>
        </div>
        {(!existingSlugs.has('fabrics') || !existingSlugs.has('watches')) && (
          <button
            type="button"
            disabled={seeding}
            onClick={handleSeedInitialCategories}
            className={primaryBtnCls}
          >
            <Layers className="w-4 h-4" />
            <span>
              {seeding
                ? isUr
                  ? 'شروع ہو رہا ہے...'
                  : 'Initializing...'
                : isUr
                ? 'فیبرکس اور گھڑیاں شروع کریں'
                : 'Initialize Fabrics & Watches'}
            </span>
          </button>
        )}
      </div>

      {/* Homepage Featured Collections Pinning & Ordering */}
      <div className={`${cardCls} p-6 space-y-5`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-[#1E242B] dark:text-white flex items-center gap-2">
              <Pin className="w-4 h-4 text-[#F06A28]" />
              <span>
                {isUr ? 'ہوم پیج فیچرڈ کلیکشنز (پن کی گئی کیٹیگریز)' : 'Homepage Featured Collections (Pinned Categories)'}
              </span>
            </h3>
            <p className="text-xs text-[#64748B] dark:text-[#9CA3AF] mt-1">
              {isUr
                ? 'ہوم پیج پر فیچرڈ کلیکشنز سیکشن میں نظر آنے والی کیٹیگریز کو پن اور ترتیب دیں۔'
                : 'Pin and order the exact product categories highlighted in the Featured Collections section on the homepage.'}
            </p>
          </div>
          {hasCustomPins && (
            <button
              type="button"
              disabled={savingPins}
              onClick={() => persistPinnedOrder([], { resetToAuto: true })}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#E5E7EB] dark:border-white/10 hover:border-[#6366F1] text-[#1E242B] dark:text-white disabled:opacity-50"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>{isUr ? 'ڈیفالٹ پر ری سیٹ' : 'Reset to Default'}</span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Pinned Queue */}
          <div className="space-y-2.5">
            <p className="text-xs font-semibold text-[#1E242B] dark:text-white">
              {isUr ? `ہوم پیج پر پن شدہ (${pinnedCategoryList.length})` : `Pinned on Homepage (${pinnedCategoryList.length})`}
            </p>
            {pinnedCategoryList.length === 0 ? (
              <div className="p-4 rounded-xl bg-[#F8F9FB] dark:bg-[#0D1117] border border-dashed border-[#E5E7EB] dark:border-white/10 text-xs text-[#64748B]">
                {isUr
                  ? 'کوئی کیٹیگری پن نہیں کی گئی۔ ہوم پیج پر فیچرڈ کلیکشنز دکھانے کے لیے دائیں کالم سے کیٹیگری پن کریں۔'
                  : 'No categories pinned. Pin a category from the right column to display Featured Collections on the homepage.'}
              </div>
            ) : (
              <div className="space-y-2">
                {pinnedCategoryList.map((cat, idx) => (
                  <div
                    key={cat.slug}
                    className="p-3 rounded-xl bg-[#F8F9FB] dark:bg-[#0D1117] border border-[#E5E7EB] dark:border-white/10 flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span dir="ltr" className="font-mono-tabular text-xs font-semibold text-[#64748B] w-6 shrink-0">
                        #{idx + 1}
                      </span>
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-[#1E242B] dark:text-white truncate">
                          {isUr && cat.nameUr ? cat.nameUr : cat.nameEn}
                        </p>
                        <p className="text-[11px] text-[#64748B] truncate">
                          <span dir="ltr" className="font-mono-tabular">{cat.slug}</span>
                          {!cat.active
                            ? isUr
                              ? ' · غیر فعال (عوام کے لیے دکھانے کے لیے فعال کریں)'
                              : ' · Disabled (activate to show publicly)'
                            : ''}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={savingPins || idx === 0}
                        onClick={() => handleMovePinned(idx, -1)}
                        className="p-1.5 rounded-lg border border-[#E5E7EB] dark:border-white/10 hover:border-[#6366F1] disabled:opacity-35"
                        aria-label={isUr ? `${cat.nameUr || cat.nameEn} کو اوپر منتقل کریں` : `Move ${cat.nameEn} up`}
                        title={isUr ? 'اوپر منتقل کریں' : 'Move up'}
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={savingPins || idx === pinnedCategoryList.length - 1}
                        onClick={() => handleMovePinned(idx, 1)}
                        className="p-1.5 rounded-lg border border-[#E5E7EB] dark:border-white/10 hover:border-[#6366F1] disabled:opacity-35"
                        aria-label={isUr ? `${cat.nameUr || cat.nameEn} کو نیچے منتقل کریں` : `Move ${cat.nameEn} down`}
                        title={isUr ? 'نیچے منتقل کریں' : 'Move down'}
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={savingPins}
                        onClick={() => handleTogglePin(cat)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-red-200 dark:border-red-900/40 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 text-[11px] font-medium disabled:opacity-50"
                      >
                        <PinOff className="w-3 h-3" />
                        <span>{isUr ? 'ان پن کریں' : 'Unpin'}</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Available to Pin */}
          <div className="space-y-2.5">
            <p className="text-xs font-semibold text-[#1E242B] dark:text-white">
              {isUr ? `پن کرنے کے لیے دستیاب کیٹیگریز (${unpinnedCategoryList.length})` : `Available Categories to Pin (${unpinnedCategoryList.length})`}
            </p>
            {unpinnedCategoryList.length === 0 ? (
              <div className="p-4 rounded-xl bg-[#F8F9FB] dark:bg-[#0D1117] border border-dashed border-[#E5E7EB] dark:border-white/10 text-xs text-[#64748B]">
                {isUr
                  ? 'تمام ترتیب شدہ کیٹیگریز اس وقت ہوم پیج پر پن ہیں۔'
                  : 'All configured categories are currently pinned to the homepage.'}
              </div>
            ) : (
              <div className="space-y-2">
                {unpinnedCategoryList.map((cat) => (
                  <div
                    key={cat.slug}
                    className="p-3 rounded-xl bg-[#F8F9FB] dark:bg-[#0D1117] border border-[#E5E7EB] dark:border-white/10 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-[#1E242B] dark:text-white truncate">
                        {isUr && cat.nameUr ? cat.nameUr : cat.nameEn}
                      </p>
                      <p className="text-[11px] text-[#64748B] truncate">
                        <span dir="ltr" className="font-mono-tabular">{cat.slug}</span> ·{' '}
                        {cat.active ? (isUr ? 'فعال' : 'Active') : isUr ? 'ڈرافٹ / غیر فعال' : 'Draft / Disabled'}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={savingPins}
                      onClick={() => handleTogglePin(cat)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1E242B] dark:bg-[#6366F1] text-white text-[11px] font-medium hover:opacity-90 disabled:opacity-50 shrink-0"
                    >
                      <Pin className="w-3 h-3" />
                      <span>{isUr ? 'ہوم پر پن کریں' : 'Pin to Home'}</span>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Category Create / Edit Form */}
      <form onSubmit={handleSaveCategory} className={`${cardCls} p-6 space-y-5`}>
        <div className="flex items-center justify-between">
          <h3 className="text-base font-semibold text-[#1E242B] dark:text-white">
            {editingSlug
              ? isUr
                ? `کیٹیگری میں ترمیم (${editingSlug})`
                : `Edit Category (${editingSlug})`
              : isUr
              ? 'کیٹیگری بنائیں / ترتیب دیں'
              : 'Create / Configure Category'}
          </h3>
          {editingSlug && (
            <button
              type="button"
              onClick={resetForm}
              className="text-xs font-medium text-[#6366F1] hover:underline"
            >
              {isUr ? 'ترمیم منسوخ کریں' : 'Cancel Edit'}
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
          <input
            required
            dir="ltr"
            disabled={Boolean(editingSlug)}
            value={catForm.slug}
            onChange={(e) => setCatForm({ ...catForm, slug: e.target.value })}
            placeholder={isUr ? 'سلگ (مثلاً fabrics, watches) *' : 'Slug (e.g. fabrics, watches) *'}
            className={`${inputCls} font-mono-tabular disabled:opacity-60`}
          />
          <input
            required
            value={catForm.nameEn}
            onChange={(e) => setCatForm({ ...catForm, nameEn: e.target.value })}
            placeholder={isUr ? 'کیٹیگری کا نام (انگریزی) *' : 'Category Name (English) *'}
            className={inputCls}
          />
          <input
            value={catForm.nameUr}
            onChange={(e) => setCatForm({ ...catForm, nameUr: e.target.value })}
            placeholder={isUr ? 'کیٹیگری کا نام (اردو)' : 'Category Name (اردو)'}
            dir="rtl"
            className={inputCls}
          />
          <select
            value={catForm.filterProfile}
            onChange={(e) =>
              setCatForm({ ...catForm, filterProfile: e.target.value as CategoryFilterProfile })
            }
            className={inputCls}
          >
            <option value="fabrics">{isUr ? 'فلٹر پروفائل: کپڑے' : 'Filter Profile: Fabrics'}</option>
            <option value="watches">{isUr ? 'فلٹر پروفائل: گھڑیاں' : 'Filter Profile: Watches'}</option>
            <option value="general">{isUr ? 'فلٹر پروفائل: عمومی' : 'Filter Profile: General'}</option>
          </select>
          <input
            type="number"
            dir="ltr"
            min={1}
            value={catForm.sortOrder}
            onChange={(e) => setCatForm({ ...catForm, sortOrder: Number(e.target.value) })}
            placeholder={isUr ? 'ترتیب نمبر' : 'Sort Order'}
            className={`${inputCls} font-mono-tabular`}
          />
          <input
            dir="ltr"
            value={catForm.launchAt}
            onChange={(e) => setCatForm({ ...catForm, launchAt: e.target.value })}
            placeholder={isUr ? 'شیڈول لانچ ISO (اختیاری)' : 'Scheduled Launch ISO (optional)'}
            className={`${inputCls} font-mono-tabular`}
          />
          <input
            dir="ltr"
            value={catForm.imageUrl}
            onChange={(e) => setCatForm({ ...catForm, imageUrl: e.target.value })}
            placeholder={isUr ? 'کارڈ تصویر URL' : 'Card Image URL'}
            className={`${inputCls} font-mono-tabular`}
          />
          <input
            dir="ltr"
            value={catForm.bannerUrl}
            onChange={(e) => setCatForm({ ...catForm, bannerUrl: e.target.value })}
            placeholder={isUr ? 'کیٹیگری بینر URL' : 'Category Banner URL'}
            className={`${inputCls} font-mono-tabular`}
          />
          <input
            value={catForm.seoTitle}
            onChange={(e) => setCatForm({ ...catForm, seoTitle: e.target.value })}
            placeholder={isUr ? 'SEO عنوان (اختیاری)' : 'SEO Title (optional)'}
            className={inputCls}
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <textarea
            rows={2}
            value={catForm.descriptionEn}
            onChange={(e) => setCatForm({ ...catForm, descriptionEn: e.target.value })}
            placeholder={isUr ? 'تفصیل (انگریزی)' : 'Description (English)'}
            className={inputCls}
          />
          <textarea
            rows={2}
            value={catForm.descriptionUr}
            onChange={(e) => setCatForm({ ...catForm, descriptionUr: e.target.value })}
            placeholder={isUr ? 'تفصیل (اردو)' : 'Description (اردو)'}
            dir="rtl"
            className={inputCls}
          />
        </div>

        <input
          value={catForm.seoDescription}
          onChange={(e) => setCatForm({ ...catForm, seoDescription: e.target.value })}
          placeholder={isUr ? 'SEO میٹا تفصیل (اختیاری)' : 'SEO Meta Description (optional)'}
          className={`${inputCls} w-full`}
        />

        <div className="flex flex-wrap gap-6 text-xs text-[#1E242B] dark:text-[#E2E8F0]">
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={catForm.active}
              onChange={(e) => setCatForm({ ...catForm, active: e.target.checked })}
              className="accent-[#6366F1]"
            />
            <span>{isUr ? 'عوامی اسٹور فرنٹ پر فعال' : 'Active on Public Storefront'}</span>
          </label>
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={catForm.visibleOnHome}
              onChange={(e) => setCatForm({ ...catForm, visibleOnHome: e.target.checked })}
              className="accent-[#6366F1]"
            />
            <span>{isUr ? 'ہوم پیج پر دکھائیں' : 'Show on Home Page'}</span>
          </label>
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={catForm.showWhenEmpty}
              onChange={(e) => setCatForm({ ...catForm, showWhenEmpty: e.target.checked })}
              className="accent-[#6366F1]"
            />
            <span>{isUr ? 'پروڈکٹس شامل کرنے سے پہلے بھی دکھائیں' : 'Show Even Before Products Added'}</span>
          </label>
        </div>

        {/* Subcategories Editor */}
        <div className="p-4 rounded-xl bg-[#F8F9FB] dark:bg-[#0D1117] border border-[#E5E7EB] dark:border-white/10 space-y-3">
          <p className="text-xs font-semibold text-[#1E242B] dark:text-white">
            {isUr ? `ذیلی کیٹیگریز (${subcategories.length})` : `Subcategories (${subcategories.length})`}
          </p>
          {subcategories.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {subcategories.map((sub, idx) => (
                <div
                  key={sub.slug}
                  className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#161B22] border border-[#E5E7EB] dark:border-white/10 text-[11px]"
                >
                  <button
                    type="button"
                    onClick={() =>
                      setSubcategories((prev) =>
                        prev.map((s, i) => (i === idx ? { ...s, active: !s.active } : s))
                      )
                    }
                    className={`w-2 h-2 rounded-full ${sub.active ? 'bg-emerald-500' : 'bg-gray-400'}`}
                    title={
                      sub.active
                        ? isUr
                          ? 'فعال — غیر فعال کرنے کے لیے کلک کریں'
                          : 'Active — click to disable'
                        : isUr
                        ? 'غیر فعال — فعال کرنے کے لیے کلک کریں'
                        : 'Disabled — click to enable'
                    }
                  />
                  <span className="font-medium text-[#1E242B] dark:text-white">
                    {isUr && sub.nameUr ? sub.nameUr : sub.nameEn}
                  </span>
                  <span dir="ltr" className="font-mono-tabular text-[#64748B]">({sub.slug})</span>
                  <button
                    type="button"
                    onClick={() => setSubcategories((prev) => prev.filter((_, i) => i !== idx))}
                    className="text-red-500 hover:opacity-80"
                    aria-label={isUr ? `${sub.nameUr || sub.nameEn} ہٹائیں` : `Remove ${sub.nameEn}`}
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
            <input
              dir="ltr"
              value={newSub.slug}
              onChange={(e) => setNewSub({ ...newSub, slug: e.target.value })}
              placeholder={isUr ? 'ذیلی کیٹیگری سلگ' : 'Subcategory slug'}
              className={`${inputCls} font-mono-tabular`}
            />
            <input
              value={newSub.nameEn}
              onChange={(e) => setNewSub({ ...newSub, nameEn: e.target.value })}
              placeholder={isUr ? 'نام (انگریزی)' : 'Name (English)'}
              className={inputCls}
            />
            <input
              value={newSub.nameUr}
              onChange={(e) => setNewSub({ ...newSub, nameUr: e.target.value })}
              placeholder={isUr ? 'نام (اردو)' : 'Name (اردو)'}
              dir="rtl"
              className={inputCls}
            />
            <button
              type="button"
              onClick={handleAddSubcategory}
              className="px-3 py-2 rounded-lg bg-[#1E242B] dark:bg-[#6366F1] text-white text-xs font-medium"
            >
              {isUr ? '+ ذیلی کیٹیگری شامل کریں' : '+ Add Subcategory'}
            </button>
          </div>
        </div>

        <button type="submit" className={primaryBtnCls}>
          <Plus className="w-4 h-4" />
          <span>
            {editingSlug
              ? isUr
                ? 'کیٹیگری اپ ڈیٹ کریں'
                : 'Update Category'
              : isUr
              ? 'کیٹیگری محفوظ کریں'
              : 'Save Category'}
          </span>
        </button>
      </form>

      {/* Live Categories Table */}
      <div className={`${cardCls} overflow-x-auto`}>
        <table className="w-full text-xs">
          <thead className="bg-[#F8F9FB] dark:bg-[#0D1117] text-start text-[#64748B] dark:text-[#9CA3AF] border-b border-[#E5E7EB] dark:border-white/10">
            <tr>
              <th className="p-3.5 font-medium">{isUr ? 'ترتیب' : 'Order'}</th>
              <th className="p-3.5 font-medium">{isUr ? 'کیٹیگری' : 'Category'}</th>
              <th className="p-3.5 font-medium">{isUr ? 'پروفائل' : 'Profile'}</th>
              <th className="p-3.5 font-medium">{isUr ? 'ذیلی کیٹیگریز' : 'Subcategories'}</th>
              <th className="p-3.5 font-medium">{isUr ? 'ہوم پیج پن' : 'Homepage Pin'}</th>
              <th className="p-3.5 font-medium">{isUr ? 'اسٹیٹس' : 'Status'}</th>
              <th className="p-3.5 font-medium">{isUr ? 'عمل' : 'Actions'}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E5E7EB] dark:divide-white/10">
            {allCategories.map((c) => {
              const pinIndex = pinnedSlugs.indexOf(c.slug);
              const isPinned = pinIndex >= 0;
              return (
                <tr key={c.slug} className="hover:bg-[#F8F9FB]/60 dark:hover:bg-white/[0.02]">
                  <td dir="ltr" className="p-3.5 font-mono-tabular">{c.sortOrder}</td>
                  <td className="p-3.5">
                    <p className="font-semibold text-[#1E242B] dark:text-white">
                      {isUr && c.nameUr ? c.nameUr : c.nameEn}
                    </p>
                    <p dir="ltr" className="font-mono-tabular text-[11px] text-[#64748B]">{c.slug}</p>
                  </td>
                  <td className="p-3.5 capitalize text-[#64748B]">{c.filterProfile || 'general'}</td>
                  <td dir="ltr" className="p-3.5 font-mono-tabular">{(c.subcategories || []).length}</td>
                  <td className="p-3.5">
                    <button
                      type="button"
                      disabled={savingPins}
                      onClick={() => handleTogglePin(c)}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors disabled:opacity-50 ${
                        isPinned
                          ? 'bg-[#FFF5F0] text-[#D9581A] border-[#F06A28]/30 dark:bg-[#F06A28]/15 dark:text-[#FF9E6D] dark:border-[#F06A28]/30'
                          : 'bg-white text-[#64748B] border-[#E5E7EB] hover:border-[#6366F1] dark:bg-[#0D1117] dark:text-[#9CA3AF] dark:border-white/10'
                      }`}
                    >
                      <Pin className="w-3 h-3" />
                      <span>
                        {isPinned ? (isUr ? `پن #${pinIndex + 1}` : `Pinned #${pinIndex + 1}`) : isUr ? 'پن کریں' : 'Pin'}
                      </span>
                    </button>
                  </td>
                  <td className="p-3.5">
                    <button
                      type="button"
                      onClick={() => handleToggleActive(c)}
                      className={`px-2.5 py-1 rounded-full text-[11px] font-medium ${
                        c.active
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800/40'
                          : 'bg-gray-100 text-gray-600 border border-gray-200 dark:bg-white/10 dark:text-gray-300 dark:border-white/10'
                      }`}
                    >
                      {c.active ? (isUr ? 'فعال' : 'Active') : isUr ? 'غیر فعال' : 'Disabled'}
                    </button>
                  </td>
                  <td className="p-3.5 flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => handleEditCategory(c)}
                      className="text-[#6366F1] font-medium hover:underline"
                    >
                      {isUr ? 'ترمیم' : 'Edit'}
                    </button>
                    {confirmDeleteSlug === c.slug ? (
                      <button
                        type="button"
                        onClick={() => setPendingDeleteCategory(c)}
                        className="text-red-600 font-semibold inline-flex items-center gap-1"
                      >
                        <Check className="w-3.5 h-3.5" /> {isUr ? 'تصدیق' : 'Confirm'}
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteSlug(c.slug)}
                        className="text-red-500 hover:text-red-600"
                        aria-label={isUr ? `${c.nameUr || c.nameEn} حذف کریں` : `Delete ${c.nameEn}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
            {allCategories.length === 0 && (
              <tr>
                <td colSpan={7} className="p-6 text-center text-[#64748B]">
                  {isUr
                    ? 'فائر اسٹور کیٹیگریز کلیکشن خالی ہے (اسٹور فرنٹ ڈیفالٹ فیبرکس اور گھڑیوں کی ساخت استعمال کر رہا ہے)۔ یہاں منظم کرنے کے لیے اوپر "فیبرکس اور گھڑیاں شروع کریں" پر کلک کریں۔'
                    : 'Firestore categories collection is empty (storefront uses default Fabrics & Watches structure). Click “Initialize Fabrics & Watches” above to manage them here.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Future Expansion Templates */}
      <div className={`${cardCls} p-6 space-y-4`}>
        <div>
          <h3 className="text-base font-semibold text-[#1E242B] dark:text-white">
            {isUr ? 'مستقبل کی توسیع کے ٹیمپلیٹس (ابتدائی طور پر غیر فعال)' : 'Future Category Expansion Templates (Disabled by Default)'}
          </h3>
          <p className="text-xs text-[#64748B] dark:text-[#9CA3AF] mt-1">
            {isUr
              ? 'نک زورا کے آئندہ شعبوں کو پوشیدہ ڈرافٹس کے طور پر تیار کریں۔ فعال ہونے تک یہ خریداروں سے پوشیدہ رہیں گے۔'
              : 'Prepare future NikZorah departments as hidden drafts. They stay hidden from shoppers until toggled Active.'}
          </p>
        </div>
        <div className="flex flex-wrap gap-2.5">
          {FUTURE_CATEGORY_TEMPLATES.map((tpl) => {
            const exists = existingSlugs.has(tpl.slug);
            const tplName = isUr && tpl.nameUr ? tpl.nameUr : tpl.nameEn;
            return (
              <button
                key={tpl.slug}
                type="button"
                disabled={exists}
                onClick={() => handleCreateTemplateDraft(tpl)}
                className="px-3.5 py-2 text-xs font-medium rounded-lg border border-[#E5E7EB] dark:border-white/10 hover:border-[#6366F1] text-[#1E242B] dark:text-white disabled:opacity-45"
              >
                {exists
                  ? isUr
                    ? `${tplName} (ڈیٹابیس میں موجود)`
                    : `${tpl.nameEn} (In Database)`
                  : isUr
                  ? `+ ${tplName} ڈرافٹ تیار کریں`
                  : `+ Prepare ${tpl.nameEn} Draft`}
              </button>
            );
          })}
        </div>
      </div>

      <AdminReauthModal
        open={Boolean(pendingDeleteCategory)}
        actionLabel={
          pendingDeleteCategory
            ? isUr
              ? `کیٹیگری "${pendingDeleteCategory.nameUr || pendingDeleteCategory.nameEn}" حذف کریں`
              : `Delete category "${pendingDeleteCategory.nameEn}"`
            : isUr
            ? 'کیٹیگری حذف کریں'
            : 'Delete category'
        }
        onCancel={() => {
          setPendingDeleteCategory(null);
          setConfirmDeleteSlug(null);
        }}
        onVerified={async () => {
          if (!pendingDeleteCategory) return;
          const target = pendingDeleteCategory;
          setPendingDeleteCategory(null);
          await removeCatalogCategory(target.id || target.slug);
          setConfirmDeleteSlug(null);
          onAudit('DELETE_CATEGORY', `categories/${target.slug}`, `Deleted category ${target.nameEn}`);
          void sendAdminAuditEvent(auth.currentUser || user, {
            action: 'category_delete',
            targetPath: `categories/${target.slug}`,
            summary: `Deleted category ${target.nameEn}`,
          });
          showToast(isUr ? 'کیٹیگری حذف کر دی گئی۔' : 'Category deleted.', 'info');
        }}
      />
    </div>
  );
};

export const AdminProductsTab: React.FC<{
  allProducts: ProductDoc[];
  allCategories: CategoryDoc[];
  searchQuery?: string;
  onAddNewProduct?: () => void;
  onEditProduct?: (product: ProductDoc) => void;
  onAudit: (action: string, targetPath: string, summary: string) => void;
}> = ({
  allProducts,
  allCategories,
  searchQuery = '',
  onAddNewProduct,
  onEditProduct,
  onAudit,
}) => {
  const { categories, user, isMainAdmin, hasAdminPermission, showToast, language } = useApp();
  const canAddProduct = isMainAdmin || hasAdminPermission('addProducts');
  const canEditProduct = isMainAdmin || hasAdminPermission('editProducts');
  const canEditStock = isMainAdmin || hasAdminPermission('editPricesAndStock');
  const canDeleteProduct = isMainAdmin;
  const isUr = language === 'ur';
  const [aiEditingProduct, setAiEditingProduct] = useState<ProductDoc | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [pendingDeleteProduct, setPendingDeleteProduct] = useState<{ id: string; code: string } | null>(null);
  const [localSearch, setLocalSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'published' | 'draft' | 'low'>('all');
  const [quickEdits, setQuickEdits] = useState<
    Record<string, { stockQuantity?: string }>
  >({});
  const [savingRowId, setSavingRowId] = useState<string | null>(null);

  const catOptions =
    allCategories && allCategories.length > 0
      ? allCategories
      : categories.length > 0
      ? categories
      : DEFAULT_CATEGORIES;

  const filteredProducts = useMemo(() => {
    const q = (localSearch || searchQuery).trim().toLowerCase();
    return allProducts.filter((p) => {
      if (categoryFilter !== 'all' && !productMatchesCategory(p, categoryFilter)) return false;
      if (statusFilter === 'published' && !p.published) return false;
      if (statusFilter === 'draft' && p.published) return false;
      if (statusFilter === 'low' && (typeof p.stockQuantity !== 'number' || p.stockQuantity > (p.lowStockThreshold || 5))) return false;
      if (!q) return true;
      return `${p.code || ''} ${p.nameEn} ${p.nameUr || ''} ${p.brand || ''} ${p.productCategory || ''} ${p.categorySlug || ''} ${p.fabric || ''}`
        .toLowerCase()
        .includes(q);
    });
  }, [allProducts, localSearch, searchQuery, categoryFilter, statusFilter]);

  const handleTogglePublish = async (p: ProductDoc) => {
    const nextPublished = !p.published;
    if (nextPublished) {
      const check = evaluateProductQuality(
        {
          id: p.id,
          code: p.code || '',
          nameEn: p.nameEn || '',
          brand: p.brand || p.watchBrand,
          productCategory: p.productCategory || '',
          categorySlug: p.categorySlug || '',
          descriptionEn: p.descriptionEn || '',
          shortDescriptionEn: p.shortDescriptionEn || '',
          retailPrice: typeof p.retailPrice === 'number' ? p.retailPrice : undefined,
          stockQuantity: typeof p.stockQuantity === 'number' ? p.stockQuantity : undefined,
          isPreOrder: p.isPreOrder,
          images: p.images || [],
          fabric: p.fabric,
          shirtFabric: p.shirtFabric,
          dupattaFabric: p.dupattaFabric,
          trouserFabric: p.trouserFabric,
          fabricDetails: p.fabricDetails,
        },
        allProducts
      );
      if (!check.canPublish) {
        showToast(
          `Cannot publish "${p.nameEn || p.code || p.id}": ${check.blockers[0]?.message || 'Enter a product title first.'}`,
          'error'
        );
        return;
      }
    }
    try {
      await publishAdminProduct(p.id, nextPublished);
      onAudit(
        nextPublished ? 'PUBLISH_PRODUCT' : 'UNPUBLISH_PRODUCT',
        `products/${p.id}`,
        `${nextPublished ? 'Published' : 'Unpublished'} ${p.nameEn || p.code || p.id}`
      );
      showToast(
        nextPublished ? `"${p.nameEn}" is now live on storefront.` : `"${p.nameEn}" moved to Draft.`,
        'info'
      );
    } catch (err) {
      const msg = formatFirestoreErrorMessage(err);
      console.error('Toggle publish error:', err);
      showToast(`Failed to update publish status: ${msg}`, 'error');
    }
  };

  const handleSaveQuickRow = async (p: ProductDoc) => {
    const draft = quickEdits[p.id];
    if (!draft) return;
    const payload: Record<string, unknown> = {};
    if (draft.stockQuantity !== undefined && draft.stockQuantity.trim() !== '') {
      const parsed = Number(draft.stockQuantity);
      if (Number.isFinite(parsed) && parsed >= 0) {
        payload.stockQuantity = Math.floor(parsed);
      }
    }
    if (Object.keys(payload).length === 0) return;

    setSavingRowId(p.id);
    try {
      await saveInventoryProduct(p.id, payload);
      onAudit(
        'QUICK_UPDATE_PRODUCT',
        `products/${p.id}`,
        `Updated ${p.code || p.nameEn}: ${JSON.stringify(payload)}`
      );
      setQuickEdits((prev) => {
        const copy = { ...prev };
        delete copy[p.id];
        return copy;
      });
      showToast(`Updated ${p.code || p.nameEn}.`, 'success');
    } catch (err) {
      const msg = formatFirestoreErrorMessage(err);
      console.error('Quick row save error:', err);
      showToast(`Failed to save stock: ${msg}`, 'error');
    } finally {
      setSavingRowId(null);
    }
  };

  const handleDelete = async (id: string, code: string) => {
    try {
      const target = allProducts.find((p) => p.id === id);
      const otherUrls = new Set<string>();
      for (const p of allProducts) {
        if (p.id === id) continue;
        (p.images || []).forEach((u) => u && otherUrls.add(u));
        if (p.videoUrl) otherUrls.add(p.videoUrl);
        (p.productVideos || []).forEach((u) => u && otherUrls.add(u));
        (p.mediaMetadata || []).forEach((m) => {
          if (m.originalUrl) otherUrls.add(m.originalUrl);
          if (m.largeUrl) otherUrls.add(m.largeUrl);
          if (m.cardUrl) otherUrls.add(m.cardUrl);
          if (m.thumbUrl) otherUrls.add(m.thumbUrl);
        });
      }
      const orphanUrls: string[] = [];
      if (target) {
        const candidateUrls = [
          ...(target.images || []),
          ...(target.videoUrl ? [target.videoUrl] : []),
          ...(target.productVideos || []),
          ...(target.mediaMetadata || []).flatMap((m) =>
            [m.originalUrl, m.largeUrl, m.cardUrl, m.thumbUrl].filter(
              (u): u is string => Boolean(u)
            )
          ),
        ];
        for (const u of candidateUrls) {
          if (u && !otherUrls.has(u)) orphanUrls.push(u);
        }
      }

      await removeInventoryProduct(id);
      setConfirmDeleteId(null);
      onAudit('DELETE_PRODUCT', `products/${id}`, `Deleted ${code}`);
      showToast('Product deleted from catalog.', 'info');
      if (orphanUrls.length > 0 && user) {
        void cleanupOrphanedProductMedia(user, orphanUrls);
      }
    } catch (err) {
      const msg = formatFirestoreErrorMessage(err);
      console.error('Delete product error:', err);
      showToast(`Failed to delete product: ${msg}`, 'error');
    }
  };

  return (
    <div className="space-y-5">
      {/* Header & CTA to AI Product Manager */}
      <div className={`${cardCls} p-5 flex flex-wrap items-center justify-between gap-4`}>
        <div>
          <h2 className="text-lg font-semibold text-[#1E242B] dark:text-white">
            {isUr ? 'پروڈکٹ کیٹلاگ اور انوینٹری' : 'Product Catalog & Inventory'} (
            <span className="font-mono-tabular">{filteredProducts.length}</span>)
          </h2>
          <p className="text-xs text-[#64748B] dark:text-[#9CA3AF] mt-0.5">
            {isUr
              ? 'اسٹاک فوری اپ ڈیٹ کریں، اسٹیٹس تبدیل کریں، یا قیمت، میڈیا اور تفصیلات میں ترمیم کے لیے AI پروڈکٹ مینیجر کھولیں۔'
              : 'Update stock inline, toggle visibility, or open any product in AI Product Manager to edit price, media, and specs.'}
          </p>
        </div>
        {onAddNewProduct && canAddProduct && (
          <button
            type="button"
            onClick={onAddNewProduct}
            className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-xl bg-[#F06A28] hover:bg-[#D9581A] text-white shadow-sm transition-colors whitespace-nowrap shrink-0"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>{isUr ? 'AI کے ساتھ پروڈکٹ شامل کریں' : 'Add Product with AI'}</span>
          </button>
        )}
      </div>

      {/* Filter & Search Bar */}
      <div className={`${cardCls} p-4 flex flex-wrap items-center gap-3`}>
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-3.5 h-3.5 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={localSearch}
            onChange={(e) => setLocalSearch(e.target.value)}
            placeholder={isUr ? 'نام، SKU، برانڈ یا کپڑے سے تلاش کریں...' : 'Search by title, SKU, brand, fabric...'}
            className={`${inputCls} w-full pl-8`}
          />
        </div>
        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className={inputCls}
        >
          <option value="all">{isUr ? 'تمام کیٹیگریز' : 'All Categories'}</option>
          {catOptions.map((c) => (
            <option key={c.slug} value={c.slug}>
              {isUr && c.nameUr ? c.nameUr : c.nameEn}
            </option>
          ))}
        </select>
        <div className="inline-flex rounded-lg border border-[#E5E7EB] dark:border-white/10 overflow-hidden text-xs">
          {(
            [
              ['all', isUr ? 'تمام' : 'All'],
              ['published', isUr ? 'شائع شدہ' : 'Published'],
              ['draft', isUr ? 'ڈرافٹس' : 'Drafts'],
              ['low', isUr ? 'کم اسٹاک' : 'Low Stock'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setStatusFilter(id)}
              className={`px-3 py-1.5 font-medium whitespace-nowrap ${
                statusFilter === id
                  ? 'bg-[#1E242B] text-white dark:bg-white dark:text-[#0F1419]'
                  : 'text-[#64748B] hover:text-[#1E242B] dark:hover:text-white'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Catalog Table */}
      <div className={`${cardCls} overflow-x-auto`}>
        <table className="w-full text-xs">
          <thead className="bg-[#F8F9FB] dark:bg-[#0D1117] text-start text-[#64748B] dark:text-[#9CA3AF] border-b border-[#E5E7EB] dark:border-white/10">
            <tr>
              <th className="p-3.5 font-medium">{isUr ? 'پروڈکٹ' : 'Product'}</th>
              <th className="p-3.5 font-medium">SKU</th>
              <th className="p-3.5 font-medium">{isUr ? 'کیٹیگری' : 'Category'}</th>
              <th className="p-3.5 font-medium">{isUr ? 'اسٹاک' : 'Stock'}</th>
              <th className="p-3.5 font-medium">{isUr ? 'اسٹیٹس' : 'Status'}</th>
              <th className="p-3.5 font-medium">{isUr ? 'عمل' : 'Actions'}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E5E7EB] dark:divide-white/10">
            {filteredProducts.map((p) => {
              const rowDraft = quickEdits[p.id];
              const initialStockStr = typeof p.stockQuantity === 'number' ? String(p.stockQuantity) : '';
              const stockVal = rowDraft?.stockQuantity ?? initialStockStr;
              const dirty = Boolean(
                rowDraft && stockVal !== initialStockStr
              );
              const displayTitle = getLocalizedProductTitle(p, language);
              const thumbUrl = getProductCardThumbUrl(p);

              return (
                <tr key={p.id} className="hover:bg-[#F8F9FB]/60 dark:hover:bg-white/[0.02]">
                  <td className="p-3.5">
                    <div className="flex items-center gap-2.5">
                      {thumbUrl ? (
                        <img
                          src={thumbUrl}
                          alt={displayTitle}
                          loading="lazy"
                          className="w-10 h-10 rounded-lg object-cover bg-[#F4F2EE] border border-[#E5E7EB] dark:border-white/10 shrink-0"
                        />
                      ) : (
                        <div className="w-10 h-10 rounded-lg bg-[#F4F2EE] dark:bg-white/5 shrink-0" />
                      )}
                      <div className="min-w-0">
                        <p className="font-medium text-[#1E242B] dark:text-white truncate max-w-[220px]">
                          {displayTitle}
                        </p>
                        {p.brand && (
                          <p className="text-[11px] text-[#64748B] truncate">{p.brand}</p>
                        )}
                      </div>
                    </div>
                  </td>
                  <td className="p-3.5 font-mono-tabular text-[#64748B] whitespace-nowrap">
                    {p.code || '—'}
                  </td>
                  <td className="p-3.5 capitalize text-[#64748B] whitespace-nowrap">
                    {p.productCategory || p.categorySlug || '—'}
                  </td>
                  <td className="p-3.5">
                    {canEditStock ? (
                      <input
                        type="number"
                        min={0}
                        placeholder="Optional"
                        value={stockVal}
                        onChange={(e) =>
                          setQuickEdits((prev) => ({
                            ...prev,
                            [p.id]: { ...prev[p.id], stockQuantity: e.target.value },
                          }))
                        }
                        aria-label={`Stock quantity for ${p.nameEn || p.code || p.id}`}
                        className="w-20 px-2 py-1 text-xs font-mono-tabular rounded-md border border-[#E5E7EB] dark:border-white/10 bg-white dark:bg-[#0D1117]"
                      />
                    ) : (
                      <span className="font-mono-tabular text-xs text-[#64748B]">
                        {stockVal || '—'}
                      </span>
                    )}
                  </td>
                  <td className="p-3.5">
                    {canEditProduct ? (
                      <button
                        type="button"
                        onClick={() => handleTogglePublish(p)}
                        className={`px-2.5 py-1 rounded-full text-[11px] font-medium whitespace-nowrap transition-colors ${
                          p.published
                            ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-950/40 dark:text-emerald-300'
                            : 'bg-gray-100 text-gray-600 hover:bg-gray-200 dark:bg-white/10 dark:text-gray-300'
                        }`}
                      >
                        {p.published ? (isUr ? 'شائع شدہ' : 'Published') : isUr ? 'ڈرافٹ' : 'Draft'}
                      </button>
                    ) : (
                      <span
                        className={`px-2.5 py-1 rounded-full text-[11px] font-medium whitespace-nowrap ${
                          p.published
                            ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                            : 'bg-gray-100 text-gray-600 dark:bg-white/10 dark:text-gray-300'
                        }`}
                      >
                        {p.published ? (isUr ? 'شائع شدہ' : 'Published') : isUr ? 'ڈرافٹ' : 'Draft'}
                      </span>
                    )}
                  </td>
                  <td className="p-3.5">
                    <div className="flex items-center gap-3 whitespace-nowrap">
                      {dirty && canEditStock && (
                        <button
                          type="button"
                          disabled={savingRowId === p.id}
                          onClick={() => handleSaveQuickRow(p)}
                          className="px-2.5 py-1 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-[11px]"
                        >
                          {savingRowId === p.id ? (isUr ? 'محفوظ ہو رہا ہے...' : 'Saving...') : isUr ? 'محفوظ' : 'Save'}
                        </button>
                      )}
                      {onEditProduct && canEditProduct && (
                        <button
                          type="button"
                          onClick={() => onEditProduct(p)}
                          className="text-[#6366F1] font-medium hover:underline"
                        >
                          {isUr ? 'ترمیم' : 'Edit'}
                        </button>
                      )}
                      {canEditProduct && (
                        <button
                          type="button"
                          onClick={() => setAiEditingProduct(p)}
                          className="inline-flex items-center gap-1 text-[#F06A28] font-medium hover:underline"
                          title={isUr ? 'AI پروڈکٹ ایڈیٹر کھولیں' : 'Open AI Product Editor'}
                        >
                          <Wand2 className="w-3.5 h-3.5" />
                          <span>{isUr ? 'AI ترمیم' : 'AI Edit'}</span>
                        </button>
                      )}
                      {canDeleteProduct && (
                        confirmDeleteId === p.id ? (
                          <button
                            type="button"
                            onClick={() => setPendingDeleteProduct({ id: p.id, code: p.code || p.nameEn })}
                            className="text-red-600 font-semibold inline-flex items-center gap-1"
                          >
                            <Check className="w-3.5 h-3.5" /> {isUr ? 'تصدیق' : 'Confirm'}
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(p.id)}
                            className="text-red-500 hover:text-red-600"
                            aria-label={`Delete ${p.code || p.nameEn}`}
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
            {filteredProducts.length === 0 && (
              <tr>
                <td colSpan={6} className="p-8 text-center text-[#64748B]">
                  {allProducts.length === 0 ? (
                    <div className="space-y-3">
                      <p>
                        {isUr
                          ? 'ابھی کوئی پروڈکٹ شامل نہیں کی گئی۔ AI پروڈکٹ مینیجر سے پہلی لسٹنگ تیار کریں۔'
                          : 'No products created yet. Let AI Product Manager prepare your first listing.'}
                      </p>
                      {onAddNewProduct && canAddProduct && (
                        <button
                          type="button"
                          onClick={onAddNewProduct}
                          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#F06A28] text-white text-xs font-semibold"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>{isUr ? 'AI پروڈکٹ مینیجر کھولیں' : 'Open AI Product Manager'}</span>
                        </button>
                      )}
                    </div>
                  ) : isUr ? (
                    'فعال فلٹرز کے مطابق کوئی پروڈکٹ نہیں ملی۔'
                  ) : (
                    'No matching products for your active filters.'
                  )}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {aiEditingProduct && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-sm p-4 overflow-y-auto">
          <div className="w-full max-w-3xl my-auto">
            <AiProductEditorPanel
              title={`AI Product Editor — ${aiEditingProduct.nameEn}${aiEditingProduct.code ? ` (${aiEditingProduct.code})` : ''}`}
              applyButtonLabel="Apply & Save to Catalog"
              productDraft={aiEditingProduct as unknown as Record<string, unknown>}
              originalSupplierDetails={aiEditingProduct.originalSupplierDetails || ''}
              onClose={() => setAiEditingProduct(null)}
              onApplyUpdates={async (updates: AiProductEditUpdates) => {
                const payload: Record<string, unknown> = {};
                const cleanKeys: Array<keyof AiProductEditUpdates> = [
                  'nameEn',
                  'nameUr',
                  'shortDescriptionEn',
                  'shortDescriptionUr',
                  'descriptionEn',
                  'descriptionUr',
                  'marketingDescriptionEn',
                  'marketingDescriptionUr',
                  'shirtFabric',
                  'dupattaFabric',
                  'trouserFabric',
                  'fabric',
                  'fabricQuality',
                  'fabricDetails',
                  'fabricMeasurements',
                  'features',
                  'tags',
                ];
                for (const key of cleanKeys) {
                  const val = updates[key];
                  if (val !== null && val !== undefined) {
                    payload[key] = Array.isArray(val) ? val.slice(0, 24) : val;
                  }
                }
                if (Object.keys(payload).length === 0) return;
                try {
                  await saveInventoryProduct(aiEditingProduct.id, payload);
                  onAudit(
                    'AI_EDIT_PRODUCT',
                    `products/${aiEditingProduct.id}`,
                    `AI edited ${aiEditingProduct.code || aiEditingProduct.nameEn}: ${updates.summaryNote || Object.keys(payload).join(', ')}`
                  );
                  showToast(`Saved AI updates to ${aiEditingProduct.code || aiEditingProduct.nameEn}.`, 'success');
                  setAiEditingProduct(null);
                } catch (err) {
                  const msg = formatFirestoreErrorMessage(err);
                  console.error('AI edit save error:', err);
                  showToast(`Failed to save AI updates: ${msg}`, 'error');
                }
              }}
            />
          </div>
        </div>
      )}

      <AdminReauthModal
        open={Boolean(pendingDeleteProduct)}
        actionLabel={
          pendingDeleteProduct
            ? isUr
              ? `پروڈکٹ "${pendingDeleteProduct.code}" حذف کریں`
              : `Delete product "${pendingDeleteProduct.code}"`
            : isUr
            ? 'پروڈکٹ حذف کریں'
            : 'Delete product'
        }
        onCancel={() => {
          setPendingDeleteProduct(null);
          setConfirmDeleteId(null);
        }}
        onVerified={async () => {
          if (!pendingDeleteProduct) return;
          const target = pendingDeleteProduct;
          setPendingDeleteProduct(null);
          await handleDelete(target.id, target.code);
        }}
      />
    </div>
  );
};

export const AdminOrdersTab: React.FC<{
  orders: OrderDoc[];
  searchQuery?: string;
  onAudit: (action: string, targetPath: string, summary: string) => void;
}> = ({ orders, searchQuery = '', onAudit }) => {
  const { user, isMainAdmin, hasAdminPermission, showToast, publicSettings, language } = useApp();
  const canManageOrders = isMainAdmin || hasAdminPermission('manageOrders');
  const isUr = language === 'ur';
  const [trackingInputs, setTrackingInputs] = useState<Record<string, string>>({});
  const [courierInputs, setCourierInputs] = useState<Record<string, string>>({});
  const [shippingInputs, setShippingInputs] = useState<Record<string, string>>({});
  const [paymentRefInputs, setPaymentRefInputs] = useState<Record<string, string>>({});
  const [checkpointNotes, setCheckpointNotes] = useState<Record<string, string>>({});
  const [expandedOrderIds, setExpandedOrderIds] = useState<Record<string, boolean>>({});

  const orderStatuses: OrderStatus[] = [
    'Pending',
    'Confirmed',
    'Processing',
    'Packed',
    'Dispatched',
    'Shipped',
    'Out for Delivery',
    'Delivered',
    'Cancelled',
    'Returned',
    'Refunded',
  ];

  const paymentStatuses: PaymentStatus[] = ['Unpaid', 'PendingVerification', 'Paid', 'Failed', 'Refunded'];

  const presetCouriers = (
    publicSettings.manualCourierOptions && publicSettings.manualCourierOptions.length > 0
      ? publicSettings.manualCourierOptions
      : ['Standard Nationwide Delivery', 'TCS Express (Manual Dispatch)', 'Leopards Courier (Manual Dispatch)', 'Local Rider Dispatch']
  );

  const filteredOrders = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return orders;
    return orders.filter((o) =>
      `${o.orderNumber} ${o.customerName} ${o.phone} ${o.city} ${o.courier || ''} ${o.tcsConsignmentNumber || ''}`
        .toLowerCase()
        .includes(q)
    );
  }, [orders, searchQuery]);

  const handleUpdateOrder = async (order: OrderDoc, updates: Partial<OrderDoc>, auditSummary: string) => {
    try {
      await updateDoc(doc(db, 'orders', order.id), {
        ...updates,
        updatedAt: serverTimestamp(),
      });
      onAudit('UPDATE_ORDER', `orders/${order.id}`, `${order.orderNumber}: ${auditSummary}`);
      void sendAdminAuditEvent(auth.currentUser || user, {
        action: 'order_status_update',
        targetPath: `orders/${order.id}`,
        summary: `${order.orderNumber}: ${auditSummary}`,
      });
      showToast(isUr ? `آرڈر ${order.orderNumber} اپ ڈیٹ ہو گیا۔` : `Order ${order.orderNumber} updated.`, 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `orders/${order.id}`);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold text-[#1E242B] dark:text-white">
            {isUr ? 'آرڈرز، دستی تصدیق اور کوریئر ڈسپیچ' : 'Orders, Manual Confirmation & Courier Dispatch'} (
            <span className="font-mono-tabular">{filteredOrders.length}</span>)
          </h2>
          <p className="text-xs text-[#64748B]">
            {isUr
              ? 'کیش آن ڈیلیوری آرڈرز کی تصدیق کریں، ادائیگی کی جانچ کریں، اور کوریئر و شپنگ چارجز خود منظم کریں۔'
              : 'Confirm Cash on Delivery (COD) orders, verify payment status, and manage courier & shipping charges manually.'}
          </p>
        </div>
      </div>
      {filteredOrders.length === 0 ? (
        <div className={`${cardCls} p-8 text-xs text-[#64748B]`}>
          {orders.length === 0
            ? isUr
              ? 'ابھی تک کوئی کسٹمر آرڈر ریکارڈ نہیں ہوا۔'
              : 'No customer orders recorded yet.'
            : isUr
            ? 'آپ کی تلاش کے مطابق کوئی آرڈر نہیں ملا۔'
            : 'No matching orders for your search filter.'}
        </div>
      ) : (
        filteredOrders.map((o) => {
          const currentCourier = courierInputs[o.id] ?? o.courier ?? 'Standard Nationwide Delivery';
          const currentDeliveryStr = shippingInputs[o.id] ?? String(o.deliveryCharges ?? 0);
          const currentPayRef = paymentRefInputs[o.id] ?? o.paymentReference ?? '';

          return (
            <div key={o.id} className={`${cardCls} p-5 space-y-4`}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p dir="ltr" className="font-mono-tabular font-semibold text-sm text-[#1E242B] dark:text-white">
                      {o.orderNumber}
                    </p>
                    <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-[#F4F2EE] dark:bg-white/10 text-[#1E242B] dark:text-white">
                      {o.paymentMethod}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-md text-[10px] font-semibold ${
                        o.paymentStatus === 'Paid'
                          ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                          : 'bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300'
                      }`}
                    >
                      {isUr ? `ادائیگی: ${o.paymentStatus}` : `Payment: ${o.paymentStatus}`}
                    </span>
                  </div>
                  <p className="text-xs text-[#64748B] dark:text-[#9CA3AF]">
                    {o.customerName} · <span dir="ltr" className="font-mono-tabular">{o.phone}</span> · {o.city} ·{' '}
                    {isUr ? 'شپنگ' : 'Shipping'}{' '}
                    <span dir="ltr" className="font-mono-tabular">PKR {(o.deliveryCharges ?? 0).toLocaleString()}</span>
                  </p>
                  {o.paymentReference && (
                    <p className="text-xs font-mono-tabular text-[#64748B]">
                      {isUr ? 'ادائیگی حوالہ:' : 'Payment Ref:'} <span dir="ltr">{o.paymentReference}</span>
                    </p>
                  )}
                  {o.cancellationRequested && (
                    <p className="text-xs text-red-600 dark:text-red-400 mt-1">
                      {isUr ? 'کسٹمر نے منسوخی کی درخواست کی:' : 'Customer requested cancellation:'} {o.cancellationReason}
                    </p>
                  )}
                  {o.returnRequested && (
                    <p className="text-xs text-amber-600 dark:text-amber-400 mt-1">
                      {isUr ? 'کسٹمر نے واپسی کی درخواست کی:' : 'Customer requested return:'} {o.returnReason}
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {canManageOrders && o.orderStatus === 'Pending' && (
                    <button
                      type="button"
                      onClick={() => {
                        const history = [
                          ...(o.trackingHistory || []),
                          {
                            status: 'Confirmed',
                            location: 'NikZorah Order Desk',
                            note: 'Order manually confirmed for COD fulfillment.',
                            timestamp: new Date().toISOString(),
                          },
                        ];
                        handleUpdateOrder(
                          o,
                          { orderStatus: 'Confirmed', trackingHistory: history },
                          'Manual COD confirmation -> Confirmed'
                        );
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition-colors"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>{isUr ? 'COD آرڈر کنفرم کریں' : 'Confirm COD Order'}</span>
                    </button>
                  )}
                  {canManageOrders && o.paymentStatus !== 'Paid' && o.orderStatus !== 'Cancelled' && (
                    <button
                      type="button"
                      onClick={() =>
                        handleUpdateOrder(
                          o,
                          { paymentStatus: 'Paid' },
                          'Manual payment verification -> Paid'
                        )
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-300 dark:border-emerald-700 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 text-xs font-semibold transition-colors"
                    >
                      <Banknote className="w-3.5 h-3.5" />
                      <span>{isUr ? 'ادا شدہ نشان زد کریں' : 'Mark Paid'}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      const nextExpanded = !expandedOrderIds[o.id];
                      setExpandedOrderIds((prev) => ({ ...prev, [o.id]: nextExpanded }));
                      if (nextExpanded) {
                        void sendAdminAuditEvent(auth.currentUser || user, {
                          action: 'order_view',
                          targetPath: `orders/${o.id}`,
                          summary: `Viewed details for order ${o.orderNumber}`,
                        });
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E5E7EB] dark:border-white/15 text-xs font-medium text-[#1E242B] dark:text-white hover:border-[#6366F1]"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>{expandedOrderIds[o.id] ? (isUr ? 'تفصیلات چھپائیں' : 'Hide Details') : (isUr ? 'تفصیلات دیکھیں' : 'View Details')}</span>
                  </button>
                  <span dir="ltr" className="font-mono-tabular font-semibold text-sm px-3 py-1 rounded-full bg-[#EEF2FF] text-[#3B5BDB] dark:bg-[#6366F1]/20 dark:text-[#A5B4FC]">
                    PKR {o.total.toLocaleString()}
                  </span>
                </div>
              </div>

              {expandedOrderIds[o.id] && (
                <div className="p-3.5 rounded-xl bg-[#F8F9FB] dark:bg-[#0D1117] border border-[#E5E7EB] dark:border-white/10 text-xs space-y-2.5">
                  <div className="flex flex-wrap justify-between gap-2 text-[#475569] dark:text-[#9CA3AF]">
                    <span>
                      <strong>{isUr ? 'پتہ:' : 'Address:'}</strong> {o.address}, {o.city}
                    </span>
                    <span dir="ltr" className="font-mono-tabular">
                      <strong>{isUr ? 'سب ٹوٹل:' : 'Subtotal:'}</strong> PKR {(o.subtotal || 0).toLocaleString()}
                      {o.discount ? ` · Discount -PKR ${o.discount.toLocaleString()}` : ''}
                    </span>
                  </div>
                  <div className="space-y-1">
                    <p className="font-semibold text-[#1E242B] dark:text-white">
                      {isUr ? 'آرڈر آئٹمز' : 'Order Items'} ({(o.items || []).length})
                    </p>
                    <div className="divide-y divide-[#E5E7EB] dark:divide-white/10">
                      {(o.items || []).map((item, idx) => (
                        <div key={`${item.productId}-${idx}`} className="py-1.5 flex items-center justify-between gap-2">
                          <span className="text-[#1E242B] dark:text-white">
                            {item.nameEn} {item.code ? `(${item.code})` : ''} × {item.quantity}
                            {item.color ? ` · ${item.color}` : ''}
                            {item.variant ? ` · ${item.variant}` : ''}
                          </span>
                          <span dir="ltr" className="font-mono-tabular text-[#64748B]">
                            PKR {((item.unitPrice || 0) * (item.quantity || 1)).toLocaleString()}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {canManageOrders && (
              <>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div>
                  <label className="text-[11px] font-medium text-[#64748B] block mb-1">
                    {isUr ? 'آرڈر اسٹیٹس' : 'Order Status'}
                  </label>
                  <select
                    value={o.orderStatus}
                    onChange={(e) => {
                      const nextStatus = e.target.value as OrderStatus;
                      const history = [
                        ...(o.trackingHistory || []),
                        {
                          status: nextStatus,
                          location: currentCourier || 'NikZorah Dispatch',
                          note: checkpointNotes[o.id]?.trim() || `Status updated to ${nextStatus}`,
                          timestamp: new Date().toISOString(),
                        },
                      ].slice(-30);
                      handleUpdateOrder(
                        o,
                        { orderStatus: nextStatus, trackingHistory: history },
                        `status -> ${nextStatus}`
                      );
                    }}
                    className={`${inputCls} w-full`}
                  >
                    {orderStatuses.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="text-[11px] font-medium text-[#64748B] block mb-1">
                    {isUr ? 'ادائیگی اسٹیٹس اور حوالہ' : 'Payment Status & Reference'}
                  </label>
                  <div className="flex gap-1.5">
                    <select
                      value={o.paymentStatus}
                      onChange={(e) =>
                        handleUpdateOrder(
                          o,
                          {
                            paymentStatus: e.target.value as PaymentStatus,
                            paymentReference: currentPayRef.trim().slice(0, 120),
                          },
                          `payment -> ${e.target.value}`
                        )
                      }
                      className={`${inputCls} w-36`}
                    >
                      {paymentStatuses.map((p) => (
                        <option key={p} value={p}>
                          {p}
                        </option>
                      ))}
                    </select>
                    <input
                      dir="ltr"
                      value={currentPayRef}
                      onChange={(e) => setPaymentRefInputs({ ...paymentRefInputs, [o.id]: e.target.value })}
                      placeholder={isUr ? 'رسید / کیش نوٹ' : 'Receipt / Cash Note'}
                      className={`${inputCls} flex-1 font-mono-tabular`}
                    />
                    <button
                      type="button"
                      onClick={() =>
                        handleUpdateOrder(
                          o,
                          { paymentReference: currentPayRef.trim().slice(0, 120) },
                          `payment ref updated`
                        )
                      }
                      className="px-2.5 py-1.5 rounded-lg border border-[#E5E7EB] dark:border-white/15 font-semibold hover:border-[#6366F1]"
                    >
                      {isUr ? 'محفوظ' : 'Save'}
                    </button>
                  </div>
                </div>

                <div>
                  <label className="text-[11px] font-medium text-[#64748B] block mb-1">
                    {isUr ? 'کوریئر ٹریکنگ / کنسائنمنٹ نمبر' : 'Courier Tracking / Consignment #'}
                  </label>
                  <div className="flex gap-1.5">
                    <input
                      dir="ltr"
                      value={trackingInputs[o.id] ?? o.tcsConsignmentNumber ?? ''}
                      onChange={(e) => setTrackingInputs({ ...trackingInputs, [o.id]: e.target.value })}
                      placeholder={isUr ? 'ٹریکنگ / CN# درج کریں' : 'Enter Tracking / CN#'}
                      className={`${inputCls} flex-1 font-mono-tabular`}
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const cn = (trackingInputs[o.id] ?? o.tcsConsignmentNumber ?? '').trim().slice(0, 80);
                        handleUpdateOrder(
                          o,
                          { tcsConsignmentNumber: cn },
                          `tracking # -> ${cn || 'cleared'}`
                        );
                      }}
                      className={primaryBtnCls}
                    >
                      <Truck className="w-3.5 h-3.5" />
                      <span>{isUr ? 'محفوظ' : 'Save'}</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Manual Courier & Shipping Charge Editor */}
              <div className="p-3.5 rounded-xl bg-[#F8F9FB] dark:bg-[#0D1117] border border-[#E5E7EB] dark:border-white/10 grid grid-cols-1 sm:grid-cols-12 gap-3 items-end text-xs">
                <div className="sm:col-span-4">
                  <label className="text-[11px] font-medium text-[#64748B] block mb-1">
                    {isUr ? 'دستی کوریئر سروس' : 'Manual Courier Service'}
                  </label>
                  <input
                    list={`courier-presets-${o.id}`}
                    value={currentCourier}
                    onChange={(e) => setCourierInputs({ ...courierInputs, [o.id]: e.target.value })}
                    placeholder={isUr ? 'مثلاً معیاری ڈیلیوری، TCS دستی، لیپرڈز' : 'e.g. Standard Delivery, TCS Manual, Leopards'}
                    maxLength={60}
                    className={`${inputCls} w-full`}
                  />
                  <datalist id={`courier-presets-${o.id}`}>
                    {presetCouriers.map((cName) => (
                      <option key={cName} value={cName} />
                    ))}
                  </datalist>
                </div>

                <div className="sm:col-span-2">
                  <label className="text-[11px] font-medium text-[#64748B] block mb-1">
                    {isUr ? 'شپنگ فیس (PKR)' : 'Shipping Fee (PKR)'}
                  </label>
                  <input
                    type="number"
                    dir="ltr"
                    min={0}
                    value={currentDeliveryStr}
                    onChange={(e) => setShippingInputs({ ...shippingInputs, [o.id]: e.target.value })}
                    className={`${inputCls} w-full font-mono-tabular`}
                  />
                </div>

                <div className="sm:col-span-4">
                  <label className="text-[11px] font-medium text-[#64748B] block mb-1">
                    {isUr ? 'ڈسپیچ / ٹریکنگ نوٹ (اختیاری)' : 'Dispatch / Tracking Note (optional)'}
                  </label>
                  <input
                    value={checkpointNotes[o.id] ?? ''}
                    onChange={(e) => setCheckpointNotes({ ...checkpointNotes, [o.id]: e.target.value })}
                    placeholder={isUr ? 'مثلاً رائیڈر / لیپرڈز لاہور کے ذریعے روانہ' : 'e.g. Dispatched via rider / Leopards Lahore'}
                    className={`${inputCls} w-full`}
                  />
                </div>

                <div className="sm:col-span-2 flex justify-end">
                  <button
                    type="button"
                    onClick={() => {
                      const nextCourier = currentCourier.trim().slice(0, 60) || 'Standard Nationwide Delivery';
                      const parsedFee = Math.max(0, Math.round(Number(currentDeliveryStr) || 0));
                      const nextTotal = Math.max(
                        0,
                        (o.subtotal || 0) - (o.discount || 0) - (o.loyaltyRedeemed || 0) + parsedFee
                      );
                      const note = checkpointNotes[o.id]?.trim();
                      const updates: Partial<OrderDoc> = {
                        courier: nextCourier,
                        deliveryCharges: parsedFee,
                        total: nextTotal,
                      };
                      if (note) {
                        updates.trackingHistory = [
                          ...(o.trackingHistory || []),
                          {
                            status: o.orderStatus,
                            location: nextCourier,
                            note,
                            timestamp: new Date().toISOString(),
                          },
                        ].slice(-30);
                        setCheckpointNotes((prev) => ({ ...prev, [o.id]: '' }));
                      }
                      handleUpdateOrder(
                        o,
                        updates,
                        `courier -> ${nextCourier}, shipping -> PKR ${parsedFee}, total -> PKR ${nextTotal}`
                      );
                    }}
                    className="w-full px-3 py-2 rounded-lg bg-[#1E242B] dark:bg-white text-white dark:text-[#1E242B] font-semibold hover:bg-[#F06A28] dark:hover:bg-[#F06A28] dark:hover:text-white transition-colors"
                  >
                    {isUr ? 'کوریئر اور فیس محفوظ کریں' : 'Save Courier & Fee'}
                  </button>
                </div>
              </div>
              </>
              )}
              {!canManageOrders && (
                <p className="text-[11px] text-[#64748B]">
                  {isUr
                    ? `آرڈر اسٹیٹس: ${o.orderStatus} · کوریئر: ${o.courier || 'Standard'} (صرف دیکھنے کی اجازت)`
                    : `Order Status: ${o.orderStatus} · Courier: ${o.courier || 'Standard'} (Read-only permission)`}
                </p>
              )}
            </div>
          );
        })
      )}
    </div>
  );
};
