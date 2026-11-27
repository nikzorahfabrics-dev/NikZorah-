import React, { useMemo, useState } from 'react';
import {
  Plus,
  Trash2,
  Upload,
  Truck,
  Layers,
  Clock,
  Check,
  Banknote,
  CheckCircle2,
  Pin,
  PinOff,
  ArrowUp,
  ArrowDown,
  RotateCcw,
  Wand2,
} from 'lucide-react';
import { AiProductEditorPanel, type AiProductEditUpdates } from '../../components/admin/AiProductEditorPanel';
import {
  collection,
  deleteField,
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import { useApp } from '../../contexts/AppContext';
import {
  db,
  handleFirestoreError,
  OperationType,
  storage,
} from '../../lib/firebase';
import {
  removeCatalogCategory,
  removeInventoryProduct,
  saveCategoryWithSubcategories,
  saveInventoryProduct,
} from '../../lib/firestore';
import {
  DEFAULT_CATEGORIES,
  DEFAULT_COLLECTIONS,
  FUTURE_CATEGORY_TEMPLATES,
} from '../../i18n/translations';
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
  const { showToast, initializeCatalogSchema, publicSettings, isSuperAdmin } = useApp();
  const [editingSlug, setEditingSlug] = useState<string | null>(null);
  const [confirmDeleteSlug, setConfirmDeleteSlug] = useState<string | null>(null);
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
      showToast('Categories & Subcategories initialized in Firestore.', 'success');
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
      showToast(`${tpl.nameEn} added as a disabled draft (hidden from customers until activated).`, 'success');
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
      showToast('Category slug must be at least 2 alphanumeric characters.', 'error');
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
      showToast(`Category "${catForm.nameEn}" & subcategories saved.`, 'success');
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
      showToast(`${cat.nameEn} ${!cat.active ? 'activated on storefront' : 'hidden from storefront'}.`, 'info');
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
      showToast('Enter subcategory slug and English name.', 'error');
      return;
    }
    if (subcategories.some((s) => s.slug === cleanSubSlug)) {
      showToast('Subcategory slug already exists.', 'error');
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
          ? 'Featured Collections reset to default active order.'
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
            Categories &amp; Subcategories
          </h2>
          <p className="text-xs text-[#64748B] dark:text-[#9CA3AF] mt-1">
            Only <strong>active</strong> categories appear on the customer storefront, navigation, and filters. Pin specific categories below to curate the homepage Featured Collections section.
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
            <span>{seeding ? 'Initializing...' : 'Initialize Fabrics & Watches'}</span>
          </button>
        )}
      </div>

      {/* Homepage Featured Collections Pinning & Ordering */}
      <div className={`${cardCls} p-6 space-y-5`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-[#1E242B] dark:text-white flex items-center gap-2">
              <Pin className="w-4 h-4 text-[#F06A28]" />
              <span>Homepage Featured Collections (Pinned Categories)</span>
            </h3>
            <p className="text-xs text-[#64748B] dark:text-[#9CA3AF] mt-1">
              Pin and order the exact product categories highlighted in the Featured Collections section on the homepage.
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
              <span>Reset to Default</span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Pinned Queue */}
          <div className="space-y-2.5">
            <p className="text-xs font-semibold text-[#1E242B] dark:text-white">
              Pinned on Homepage ({pinnedCategoryList.length})
            </p>
            {pinnedCategoryList.length === 0 ? (
              <div className="p-4 rounded-xl bg-[#F8F9FB] dark:bg-[#0D1117] border border-dashed border-[#E5E7EB] dark:border-white/10 text-xs text-[#64748B]">
                No categories pinned. Pin a category from the right column to display Featured Collections on the homepage.
              </div>
            ) : (
              <div className="space-y-2">
                {pinnedCategoryList.map((cat, idx) => (
                  <div
                    key={cat.slug}
                    className="p-3 rounded-xl bg-[#F8F9FB] dark:bg-[#0D1117] border border-[#E5E7EB] dark:border-white/10 flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="font-mono-tabular text-xs font-semibold text-[#64748B] w-6 shrink-0">
                        #{idx + 1}
                      </span>
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-[#1E242B] dark:text-white truncate">
                          {cat.nameEn}
                        </p>
                        <p className="text-[11px] text-[#64748B] truncate">
                          {cat.slug}
                          {!cat.active ? ' · Disabled (activate to show publicly)' : ''}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={savingPins || idx === 0}
                        onClick={() => handleMovePinned(idx, -1)}
                        className="p-1.5 rounded-lg border border-[#E5E7EB] dark:border-white/10 hover:border-[#6366F1] disabled:opacity-35"
                        aria-label={`Move ${cat.nameEn} up`}
                        title="Move up"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={savingPins || idx === pinnedCategoryList.length - 1}
                        onClick={() => handleMovePinned(idx, 1)}
                        className="p-1.5 rounded-lg border border-[#E5E7EB] dark:border-white/10 hover:border-[#6366F1] disabled:opacity-35"
                        aria-label={`Move ${cat.nameEn} down`}
                        title="Move down"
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
                        <span>Unpin</span>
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
              Available Categories to Pin ({unpinnedCategoryList.length})
            </p>
            {unpinnedCategoryList.length === 0 ? (
              <div className="p-4 rounded-xl bg-[#F8F9FB] dark:bg-[#0D1117] border border-dashed border-[#E5E7EB] dark:border-white/10 text-xs text-[#64748B]">
                All configured categories are currently pinned to the homepage.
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
                        {cat.nameEn}
                      </p>
                      <p className="text-[11px] text-[#64748B] truncate">
                        {cat.slug} · {cat.active ? 'Active' : 'Draft / Disabled'}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={savingPins}
                      onClick={() => handleTogglePin(cat)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1E242B] dark:bg-[#6366F1] text-white text-[11px] font-medium hover:opacity-90 disabled:opacity-50 shrink-0"
                    >
                      <Pin className="w-3 h-3" />
                      <span>Pin to Home</span>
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
            {editingSlug ? `Edit Category (${editingSlug})` : 'Create / Configure Category'}
          </h3>
          {editingSlug && (
            <button
              type="button"
              onClick={resetForm}
              className="text-xs font-medium text-[#6366F1] hover:underline"
            >
              Cancel Edit
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
          <input
            required
            disabled={Boolean(editingSlug)}
            value={catForm.slug}
            onChange={(e) => setCatForm({ ...catForm, slug: e.target.value })}
            placeholder="Slug (e.g. fabrics, watches) *"
            className={`${inputCls} font-mono-tabular disabled:opacity-60`}
          />
          <input
            required
            value={catForm.nameEn}
            onChange={(e) => setCatForm({ ...catForm, nameEn: e.target.value })}
            placeholder="Category Name (English) *"
            className={inputCls}
          />
          <input
            value={catForm.nameUr}
            onChange={(e) => setCatForm({ ...catForm, nameUr: e.target.value })}
            placeholder="Category Name (اردو)"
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
            <option value="fabrics">Filter Profile: Fabrics</option>
            <option value="watches">Filter Profile: Watches</option>
            <option value="general">Filter Profile: General</option>
          </select>
          <input
            type="number"
            min={1}
            value={catForm.sortOrder}
            onChange={(e) => setCatForm({ ...catForm, sortOrder: Number(e.target.value) })}
            placeholder="Sort Order"
            className={`${inputCls} font-mono-tabular`}
          />
          <input
            value={catForm.launchAt}
            onChange={(e) => setCatForm({ ...catForm, launchAt: e.target.value })}
            placeholder="Scheduled Launch ISO (optional)"
            className={`${inputCls} font-mono-tabular`}
          />
          <input
            value={catForm.imageUrl}
            onChange={(e) => setCatForm({ ...catForm, imageUrl: e.target.value })}
            placeholder="Card Image URL"
            className={`${inputCls} font-mono-tabular`}
          />
          <input
            value={catForm.bannerUrl}
            onChange={(e) => setCatForm({ ...catForm, bannerUrl: e.target.value })}
            placeholder="Category Banner URL"
            className={`${inputCls} font-mono-tabular`}
          />
          <input
            value={catForm.seoTitle}
            onChange={(e) => setCatForm({ ...catForm, seoTitle: e.target.value })}
            placeholder="SEO Title (optional)"
            className={inputCls}
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <textarea
            rows={2}
            value={catForm.descriptionEn}
            onChange={(e) => setCatForm({ ...catForm, descriptionEn: e.target.value })}
            placeholder="Description (English)"
            className={inputCls}
          />
          <textarea
            rows={2}
            value={catForm.descriptionUr}
            onChange={(e) => setCatForm({ ...catForm, descriptionUr: e.target.value })}
            placeholder="Description (اردو)"
            dir="rtl"
            className={inputCls}
          />
        </div>

        <input
          value={catForm.seoDescription}
          onChange={(e) => setCatForm({ ...catForm, seoDescription: e.target.value })}
          placeholder="SEO Meta Description (optional)"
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
            <span>Active on Public Storefront</span>
          </label>
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={catForm.visibleOnHome}
              onChange={(e) => setCatForm({ ...catForm, visibleOnHome: e.target.checked })}
              className="accent-[#6366F1]"
            />
            <span>Show on Home Page</span>
          </label>
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={catForm.showWhenEmpty}
              onChange={(e) => setCatForm({ ...catForm, showWhenEmpty: e.target.checked })}
              className="accent-[#6366F1]"
            />
            <span>Show Even Before Products Added</span>
          </label>
        </div>

        {/* Subcategories Editor */}
        <div className="p-4 rounded-xl bg-[#F8F9FB] dark:bg-[#0D1117] border border-[#E5E7EB] dark:border-white/10 space-y-3">
          <p className="text-xs font-semibold text-[#1E242B] dark:text-white">
            Subcategories ({subcategories.length})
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
                    title={sub.active ? 'Active — click to disable' : 'Disabled — click to enable'}
                  />
                  <span className="font-medium text-[#1E242B] dark:text-white">{sub.nameEn}</span>
                  <span className="font-mono-tabular text-[#64748B]">({sub.slug})</span>
                  <button
                    type="button"
                    onClick={() => setSubcategories((prev) => prev.filter((_, i) => i !== idx))}
                    className="text-red-500 hover:opacity-80"
                    aria-label={`Remove ${sub.nameEn}`}
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
            <input
              value={newSub.slug}
              onChange={(e) => setNewSub({ ...newSub, slug: e.target.value })}
              placeholder="Subcategory slug"
              className={`${inputCls} font-mono-tabular`}
            />
            <input
              value={newSub.nameEn}
              onChange={(e) => setNewSub({ ...newSub, nameEn: e.target.value })}
              placeholder="Name (English)"
              className={inputCls}
            />
            <input
              value={newSub.nameUr}
              onChange={(e) => setNewSub({ ...newSub, nameUr: e.target.value })}
              placeholder="Name (اردو)"
              dir="rtl"
              className={inputCls}
            />
            <button
              type="button"
              onClick={handleAddSubcategory}
              className="px-3 py-2 rounded-lg bg-[#1E242B] dark:bg-[#6366F1] text-white text-xs font-medium"
            >
              + Add Subcategory
            </button>
          </div>
        </div>

        <button type="submit" className={primaryBtnCls}>
          <Plus className="w-4 h-4" />
          <span>{editingSlug ? 'Update Category' : 'Save Category'}</span>
        </button>
      </form>

      {/* Live Categories Table */}
      <div className={`${cardCls} overflow-x-auto`}>
        <table className="w-full text-xs">
          <thead className="bg-[#F8F9FB] dark:bg-[#0D1117] text-left text-[#64748B] dark:text-[#9CA3AF] border-b border-[#E5E7EB] dark:border-white/10">
            <tr>
              <th className="p-3.5 font-medium">Order</th>
              <th className="p-3.5 font-medium">Category</th>
              <th className="p-3.5 font-medium">Profile</th>
              <th className="p-3.5 font-medium">Subcategories</th>
              <th className="p-3.5 font-medium">Homepage Pin</th>
              <th className="p-3.5 font-medium">Status</th>
              <th className="p-3.5 font-medium">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E5E7EB] dark:divide-white/10">
            {allCategories.map((c) => {
              const pinIndex = pinnedSlugs.indexOf(c.slug);
              const isPinned = pinIndex >= 0;
              return (
                <tr key={c.slug} className="hover:bg-[#F8F9FB]/60 dark:hover:bg-white/[0.02]">
                  <td className="p-3.5 font-mono-tabular">{c.sortOrder}</td>
                  <td className="p-3.5">
                    <p className="font-semibold text-[#1E242B] dark:text-white">{c.nameEn}</p>
                    <p className="font-mono-tabular text-[11px] text-[#64748B]">{c.slug}</p>
                  </td>
                  <td className="p-3.5 capitalize text-[#64748B]">{c.filterProfile || 'general'}</td>
                  <td className="p-3.5 font-mono-tabular">{(c.subcategories || []).length}</td>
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
                      <span>{isPinned ? `Pinned #${pinIndex + 1}` : 'Pin'}</span>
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
                      {c.active ? 'Active' : 'Disabled'}
                    </button>
                  </td>
                  <td className="p-3.5 flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => handleEditCategory(c)}
                      className="text-[#6366F1] font-medium hover:underline"
                    >
                      Edit
                    </button>
                    {confirmDeleteSlug === c.slug ? (
                      <button
                        type="button"
                        onClick={async () => {
                          await removeCatalogCategory(c.id || c.slug);
                          setConfirmDeleteSlug(null);
                          onAudit('DELETE_CATEGORY', `categories/${c.slug}`, `Deleted category ${c.nameEn}`);
                          showToast('Category deleted.', 'info');
                        }}
                        className="text-red-600 font-semibold inline-flex items-center gap-1"
                      >
                        <Check className="w-3.5 h-3.5" /> Confirm
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteSlug(c.slug)}
                        className="text-red-500 hover:text-red-600"
                        aria-label={`Delete ${c.nameEn}`}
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
                  Firestore categories collection is empty (storefront uses default Fabrics &amp; Watches structure). Click &ldquo;Initialize Fabrics &amp; Watches&rdquo; above to manage them here.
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
            Future Category Expansion Templates (Disabled by Default)
          </h3>
          <p className="text-xs text-[#64748B] dark:text-[#9CA3AF] mt-1">
            Prepare future NikZorah departments as hidden drafts. They stay hidden from shoppers until toggled Active.
          </p>
        </div>
        <div className="flex flex-wrap gap-2.5">
          {FUTURE_CATEGORY_TEMPLATES.map((tpl) => {
            const exists = existingSlugs.has(tpl.slug);
            return (
              <button
                key={tpl.slug}
                type="button"
                disabled={exists}
                onClick={() => handleCreateTemplateDraft(tpl)}
                className="px-3.5 py-2 text-xs font-medium rounded-lg border border-[#E5E7EB] dark:border-white/10 hover:border-[#6366F1] text-[#1E242B] dark:text-white disabled:opacity-45"
              >
                {exists ? `${tpl.nameEn} (In Database)` : `+ Prepare ${tpl.nameEn} Draft`}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};

export const AdminProductsTab: React.FC<{
  allProducts: ProductDoc[];
  allCategories?: CategoryDoc[];
  searchQuery?: string;
  onAudit: (action: string, targetPath: string, summary: string) => void;
}> = ({ allProducts, allCategories, searchQuery = '', onAudit }) => {
  const { categories, collections, tierPricing, showToast } = useApp();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [aiEditingProduct, setAiEditingProduct] = useState<ProductDoc | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  const catOptions =
    allCategories && allCategories.length > 0
      ? allCategories
      : categories.length > 0
      ? categories
      : DEFAULT_CATEGORIES;
  const colOptions = collections.length > 0 ? collections : DEFAULT_COLLECTIONS;

  const initialForm = {
    code: '',
    nameEn: '',
    nameUr: '',
    descriptionEn: '',
    descriptionUr: '',
    categorySlug: catOptions[0]?.slug || 'fabrics',
    subcategorySlug: '',
    collectionSlug: colOptions[0]?.slug || '',
    // Fabric specs
    fabric: 'Khaddar',
    pieceType: '3 Piece',
    season: 'All-Season',
    printType: '',
    embroidery: '',
    printDetails: '',
    shirtDetails: '',
    trouserDetails: '',
    dupattaDetails: '',
    length: '',
    components: '3 Piece Unstitched',
    careInstructions: 'Dry clean recommended or gentle hand wash.',
    // Watch specs
    watchBrand: '',
    watchModel: '',
    watchGender: '',
    watchType: '',
    movementType: '',
    displayType: '',
    strapMaterial: '',
    dialColor: '',
    caseMaterial: '',
    waterResistance: '',
    warranty: '',
    // Pure Retail Pricing & Inventory
    retailPrice: 0,
    originalPrice: 0,
    salePrice: 0,
    flashSaleStart: '',
    flashSaleEnd: '',
    costPrice: 0,
    stockQuantity: 10,
    lowStockThreshold: 5,
    isPreOrder: false,
    expectedAvailability: '',
    imagesText: '',
    videoUrl: '',
    view360FramesText: '',
    colorsText: '',
    variantsText: 'Unstitched',
    featured: false,
    isNewArrival: true,
    published: true,
  };

  const [form, setForm] = useState(initialForm);

  const selectedCatObj = catOptions.find((c) => c.slug === form.categorySlug);
  const subOptions = selectedCatObj?.subcategories || [];
  const isWatchCategory =
    form.categorySlug === 'watches' || selectedCatObj?.filterProfile === 'watches';

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return allProducts;
    return allProducts.filter((p) =>
      `${p.code} ${p.nameEn} ${p.categorySlug} ${p.fabric || ''} ${p.watchBrand || ''}`
        .toLowerCase()
        .includes(q)
    );
  }, [allProducts, searchQuery]);

  const uploadFiles = async (files: File[]) => {
    if (files.length === 0) return;
    setUploading(true);
    try {
      const uploadedUrls: string[] = [];
      for (const file of files) {
        const storageRef = ref(storage, `products/${Date.now()}_${file.name}`);
        await uploadBytes(storageRef, file);
        const url = await getDownloadURL(storageRef);
        uploadedUrls.push(url);
      }
      setForm((prev) => ({
        ...prev,
        imagesText: prev.imagesText
          ? `${prev.imagesText}\n${uploadedUrls.join('\n')}`
          : uploadedUrls.join('\n'),
      }));
      showToast(
        `${uploadedUrls.length} product photo${uploadedUrls.length > 1 ? 's' : ''} uploaded to Firebase Storage.`,
        'success'
      );
    } catch {
      showToast('Upload failed. Ensure Firebase Storage is enabled or paste an image URL.', 'error');
    } finally {
      setUploading(false);
    }
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    await uploadFiles(files);
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    const images = form.imagesText
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    const view360Frames = form.view360FramesText
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    const colors = form.colorsText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const variants = form.variantsText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    const payload: Record<string, unknown> = {
      code: form.code.trim(),
      nameEn: form.nameEn.trim(),
      nameUr: form.nameUr.trim(),
      descriptionEn: form.descriptionEn.trim(),
      descriptionUr: form.descriptionUr.trim(),
      categorySlug: form.categorySlug,
      subcategorySlug: form.subcategorySlug.trim(),
      collectionSlug: form.collectionSlug,
      fabric: form.fabric.trim(),
      pieceType: form.pieceType.trim(),
      season: form.season.trim(),
      printType: form.printType.trim(),
      embroidery: form.embroidery.trim(),
      printDetails: form.printDetails.trim(),
      shirtDetails: form.shirtDetails.trim(),
      trouserDetails: form.trouserDetails.trim(),
      dupattaDetails: form.dupattaDetails.trim(),
      length: form.length.trim(),
      components: form.components.trim(),
      careInstructions: form.careInstructions.trim(),
      watchBrand: form.watchBrand.trim(),
      watchModel: form.watchModel.trim(),
      watchGender: form.watchGender.trim(),
      watchType: form.watchType.trim(),
      movementType: form.movementType.trim(),
      displayType: form.displayType.trim(),
      strapMaterial: form.strapMaterial.trim(),
      dialColor: form.dialColor.trim(),
      caseMaterial: form.caseMaterial.trim(),
      waterResistance: form.waterResistance.trim(),
      warranty: form.warranty.trim(),
      retailPrice: Number(form.retailPrice),
      originalPrice: Number(form.originalPrice) || 0,
      salePrice: Number(form.salePrice) || 0,
      flashSaleStart: form.flashSaleStart.trim(),
      flashSaleEnd: form.flashSaleEnd.trim(),
      stockQuantity: Number(form.stockQuantity),
      lowStockThreshold: Number(form.lowStockThreshold) || 5,
      isPreOrder: form.isPreOrder,
      expectedAvailability: form.expectedAvailability.trim(),
      images,
      videoUrl: form.videoUrl.trim(),
      view360Frames,
      colors,
      variants,
      featured: form.featured,
      isNewArrival: form.isNewArrival,
      published: form.published,
      updatedAt: serverTimestamp(),
    };

    try {
      const savedId = await saveInventoryProduct(
        editingId,
        payload,
        Number(form.costPrice) > 0 ? Number(form.costPrice) : undefined
      );
      onAudit(
        editingId ? 'UPDATE_PRODUCT' : 'CREATE_PRODUCT',
        `products/${savedId}`,
        `${editingId ? 'Updated' : 'Created'} product ${form.code}`
      );

      setEditingId(null);
      setForm(initialForm);
      showToast('Product saved to NikZorah catalog.', 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'products');
    }
  };

  const handleEdit = (p: ProductDoc) => {
    const tp = tierPricing[p.id];
    setEditingId(p.id);
    setForm({
      code: p.code,
      nameEn: p.nameEn,
      nameUr: p.nameUr || '',
      descriptionEn: p.descriptionEn || '',
      descriptionUr: p.descriptionUr || '',
      categorySlug: p.categorySlug,
      subcategorySlug: p.subcategorySlug || '',
      collectionSlug: p.collectionSlug || '',
      fabric: p.fabric || '',
      pieceType: p.pieceType || '',
      season: p.season || '',
      printType: p.printType || '',
      embroidery: p.embroidery || '',
      printDetails: p.printDetails || '',
      shirtDetails: p.shirtDetails || '',
      trouserDetails: p.trouserDetails || '',
      dupattaDetails: p.dupattaDetails || '',
      length: p.length || '',
      components: p.components || '',
      careInstructions: p.careInstructions || '',
      watchBrand: p.watchBrand || '',
      watchModel: p.watchModel || '',
      watchGender: p.watchGender || '',
      watchType: p.watchType || '',
      movementType: p.movementType || '',
      displayType: p.displayType || '',
      strapMaterial: p.strapMaterial || '',
      dialColor: p.dialColor || '',
      caseMaterial: p.caseMaterial || '',
      waterResistance: p.waterResistance || '',
      warranty: p.warranty || '',
      retailPrice: p.retailPrice,
      originalPrice: p.originalPrice || 0,
      salePrice: p.salePrice || 0,
      flashSaleStart: p.flashSaleStart || '',
      flashSaleEnd: p.flashSaleEnd || '',
      costPrice: tp?.wholesale?.costPrice || 0,
      stockQuantity: p.stockQuantity,
      lowStockThreshold: p.lowStockThreshold || 5,
      isPreOrder: Boolean(p.isPreOrder),
      expectedAvailability: p.expectedAvailability || '',
      imagesText: (p.images || []).join('\n'),
      videoUrl: p.videoUrl || '',
      view360FramesText: (p.view360Frames || []).join('\n'),
      colorsText: (p.colors || []).join(', '),
      variantsText: (p.variants || []).join(', '),
      featured: Boolean(p.featured),
      isNewArrival: Boolean(p.isNewArrival),
      published: p.published,
    });
  };

  const handleDelete = async (id: string, code: string) => {
    try {
      await removeInventoryProduct(id);
      setConfirmDeleteId(null);
      onAudit('DELETE_PRODUCT', `products/${id}`, `Deleted ${code}`);
      showToast('Product deleted.', 'info');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `products/${id}`);
    }
  };

  return (
    <div className="space-y-6">
      <form onSubmit={handleSaveProduct} className={`${cardCls} p-6 space-y-5`}>
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-lg font-semibold text-[#1E242B] dark:text-white">
              {editingId ? `Edit Product (${form.code})` : 'Add New NikZorah Product'}
            </h2>
            <p className="text-xs text-[#64748B] dark:text-[#9CA3AF]">
              Add fabrics, watches, and active category items manually to the NikZorah storefront.
            </p>
          </div>
          {editingId && (
            <button
              type="button"
              onClick={() => {
                setEditingId(null);
                setForm(initialForm);
              }}
              className="text-xs font-medium text-[#6366F1] hover:underline"
            >
              Cancel Edit
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
          <input
            required
            value={form.code}
            onChange={(e) => setForm({ ...form, code: e.target.value })}
            placeholder="Product Code (e.g. NZ-KH-101) *"
            className={`${inputCls} font-mono-tabular`}
          />
          <input
            required
            value={form.nameEn}
            onChange={(e) => setForm({ ...form, nameEn: e.target.value })}
            placeholder="Product Name (English) *"
            className={inputCls}
          />
          <input
            value={form.nameUr}
            onChange={(e) => setForm({ ...form, nameUr: e.target.value })}
            placeholder="Product Name (اردو)"
            className={inputCls}
            dir="rtl"
          />
          <select
            value={form.categorySlug}
            onChange={(e) => setForm({ ...form, categorySlug: e.target.value, subcategorySlug: '' })}
            className={inputCls}
          >
            {catOptions.map((c) => (
              <option key={c.slug} value={c.slug}>
                {c.nameEn} {!c.active ? '(Draft)' : ''}
              </option>
            ))}
          </select>
          <select
            value={form.subcategorySlug}
            onChange={(e) => setForm({ ...form, subcategorySlug: e.target.value })}
            className={inputCls}
          >
            <option value="">Select Subcategory</option>
            {subOptions.map((s) => (
              <option key={s.slug} value={s.slug}>
                {s.nameEn}
              </option>
            ))}
          </select>
          <select
            value={form.collectionSlug}
            onChange={(e) => setForm({ ...form, collectionSlug: e.target.value })}
            className={inputCls}
          >
            <option value="">No Collection</option>
            {colOptions.map((c) => (
              <option key={c.slug} value={c.slug}>
                {c.nameEn}
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
          <div>
            <label className="text-[11px] font-medium text-[#64748B] block mb-1">
              Retail Price (PKR) *
            </label>
            <input
              type="number"
              required
              min={0}
              value={form.retailPrice}
              onChange={(e) => setForm({ ...form, retailPrice: Number(e.target.value) })}
              className={`${inputCls} w-full font-mono-tabular`}
            />
          </div>
          <div>
            <label className="text-[11px] font-medium text-[#64748B] block mb-1">
              Compare / Original Price
            </label>
            <input
              type="number"
              min={0}
              value={form.originalPrice}
              onChange={(e) => setForm({ ...form, originalPrice: Number(e.target.value) })}
              className={`${inputCls} w-full font-mono-tabular`}
            />
          </div>
          <div>
            <label className="text-[11px] font-medium text-[#64748B] block mb-1">
              Sale Price (0 if none)
            </label>
            <input
              type="number"
              min={0}
              value={form.salePrice}
              onChange={(e) => setForm({ ...form, salePrice: Number(e.target.value) })}
              className={`${inputCls} w-full font-mono-tabular`}
            />
          </div>
          <div>
            <label className="text-[11px] font-medium text-[#64748B] block mb-1">
              Unit Cost Price (P&amp;L)
            </label>
            <input
              type="number"
              min={0}
              value={form.costPrice}
              onChange={(e) => setForm({ ...form, costPrice: Number(e.target.value) })}
              className={`${inputCls} w-full font-mono-tabular`}
            />
          </div>
          <div>
            <label className="text-[11px] font-medium text-[#64748B] block mb-1">
              Stock Quantity *
            </label>
            <input
              type="number"
              min={0}
              required
              value={form.stockQuantity}
              onChange={(e) => setForm({ ...form, stockQuantity: Number(e.target.value) })}
              className={`${inputCls} w-full font-mono-tabular`}
            />
          </div>
          <div>
            <label className="text-[11px] font-medium text-[#64748B] block mb-1">
              Low Stock Threshold
            </label>
            <input
              type="number"
              min={1}
              value={form.lowStockThreshold}
              onChange={(e) => setForm({ ...form, lowStockThreshold: Number(e.target.value) })}
              className={`${inputCls} w-full font-mono-tabular`}
            />
          </div>
          <div>
            <label className="text-[11px] font-medium text-[#64748B] block mb-1">
              Colors (comma separated)
            </label>
            <input
              value={form.colorsText}
              onChange={(e) => setForm({ ...form, colorsText: e.target.value })}
              placeholder="Ivory, Slate Black, Terracotta"
              className={`${inputCls} w-full`}
            />
          </div>
          <div>
            <label className="text-[11px] font-medium text-[#64748B] block mb-1">
              Variants / Sizes (comma separated)
            </label>
            <input
              value={form.variantsText}
              onChange={(e) => setForm({ ...form, variantsText: e.target.value })}
              placeholder={isWatchCategory ? '40mm, 42mm, Gift Box' : 'Unstitched, S, M, L'}
              className={`${inputCls} w-full`}
            />
          </div>
        </div>

        {/* Flash Sale Window */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-xs">
          <div>
            <label className="text-[11px] font-medium text-[#64748B] flex items-center gap-1 mb-1">
              <Clock className="w-3 h-3" /> Flash Sale Start (ISO optional)
            </label>
            <input
              value={form.flashSaleStart}
              onChange={(e) => setForm({ ...form, flashSaleStart: e.target.value })}
              placeholder="2026-11-25T00:00:00Z"
              className={`${inputCls} w-full font-mono-tabular`}
            />
          </div>
          <div>
            <label className="text-[11px] font-medium text-[#64748B] flex items-center gap-1 mb-1">
              <Clock className="w-3 h-3" /> Flash Sale End (ISO optional)
            </label>
            <input
              value={form.flashSaleEnd}
              onChange={(e) => setForm({ ...form, flashSaleEnd: e.target.value })}
              placeholder="2026-12-01T23:59:59Z"
              className={`${inputCls} w-full font-mono-tabular`}
            />
          </div>
        </div>

        {/* Category-Contextual Specifications */}
        {isWatchCategory ? (
          <div className="p-4 rounded-xl bg-[#F8F9FB] dark:bg-[#0D1117] border border-[#E5E7EB] dark:border-white/10 space-y-3">
            <p className="text-xs font-semibold text-[#1E242B] dark:text-white">
              Watch Specifications
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <input value={form.watchBrand} onChange={(e) => setForm({ ...form, watchBrand: e.target.value })} placeholder="Brand (e.g. NikZorah Studio)" className={inputCls} />
              <input value={form.watchModel} onChange={(e) => setForm({ ...form, watchModel: e.target.value })} placeholder="Model Reference" className={inputCls} />
              <select value={form.watchGender} onChange={(e) => setForm({ ...form, watchGender: e.target.value })} className={inputCls}>
                <option value="">Gender</option>
                <option value="Men">Men</option>
                <option value="Women">Women</option>
                <option value="Unisex">Unisex</option>
              </select>
              <input value={form.watchType} onChange={(e) => setForm({ ...form, watchType: e.target.value })} placeholder="Watch Type (Dress / Chronograph / Smartwatch)" className={inputCls} />
              <input value={form.movementType} onChange={(e) => setForm({ ...form, movementType: e.target.value })} placeholder="Movement (Quartz / Automatic / Smart)" className={inputCls} />
              <input value={form.displayType} onChange={(e) => setForm({ ...form, displayType: e.target.value })} placeholder="Display (Analog / Digital / AMOLED)" className={inputCls} />
              <input value={form.strapMaterial} onChange={(e) => setForm({ ...form, strapMaterial: e.target.value })} placeholder="Strap Material (Leather / Stainless Steel)" className={inputCls} />
              <input value={form.dialColor} onChange={(e) => setForm({ ...form, dialColor: e.target.value })} placeholder="Dial Color (Ivory / Charcoal / White)" className={inputCls} />
              <input value={form.caseMaterial} onChange={(e) => setForm({ ...form, caseMaterial: e.target.value })} placeholder="Case Material (316L Steel / Alloy)" className={inputCls} />
              <input value={form.waterResistance} onChange={(e) => setForm({ ...form, waterResistance: e.target.value })} placeholder="Water Resistance (e.g. 5 ATM / IP68)" className={inputCls} />
              <input value={form.warranty} onChange={(e) => setForm({ ...form, warranty: e.target.value })} placeholder="Warranty (e.g. 1 Year Official Warranty)" className={`${inputCls} sm:col-span-2`} />
            </div>
          </div>
        ) : (
          <div className="p-4 rounded-xl bg-[#F8F9FB] dark:bg-[#0D1117] border border-[#E5E7EB] dark:border-white/10 space-y-3">
            <p className="text-xs font-semibold text-[#1E242B] dark:text-white">
              Fabric &amp; Suit Specifications
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <input value={form.fabric} onChange={(e) => setForm({ ...form, fabric: e.target.value })} placeholder="Fabric (Khaddar / Lawn / Velvet)" className={inputCls} />
              <input value={form.pieceType} onChange={(e) => setForm({ ...form, pieceType: e.target.value })} placeholder="Piece Type (2 Piece / 3 Piece / Unstitched)" className={inputCls} />
              <input value={form.season} onChange={(e) => setForm({ ...form, season: e.target.value })} placeholder="Season (Winter / Summer / Festive)" className={inputCls} />
              <input value={form.printType} onChange={(e) => setForm({ ...form, printType: e.target.value })} placeholder="Print / Work Type (Embroidered / Digital)" className={inputCls} />
              <input value={form.embroidery} onChange={(e) => setForm({ ...form, embroidery: e.target.value })} placeholder="Embroidery Details" className={inputCls} />
              <input value={form.components} onChange={(e) => setForm({ ...form, components: e.target.value })} placeholder="Components (3 Piece Unstitched)" className={inputCls} />
              <input value={form.shirtDetails} onChange={(e) => setForm({ ...form, shirtDetails: e.target.value })} placeholder="Shirt Details" className={inputCls} />
              <input value={form.trouserDetails} onChange={(e) => setForm({ ...form, trouserDetails: e.target.value })} placeholder="Trouser Details" className={inputCls} />
              <input value={form.dupattaDetails} onChange={(e) => setForm({ ...form, dupattaDetails: e.target.value })} placeholder="Dupatta / Shawl Details" className={inputCls} />
            </div>
          </div>
        )}

        <div className="space-y-2.5">
          <label className="text-xs font-medium text-[#1E242B] dark:text-white block">
            Bilingual Product Descriptions (EN &amp; اردو)
          </label>
          <textarea
            rows={2}
            value={form.descriptionEn}
            onChange={(e) => setForm({ ...form, descriptionEn: e.target.value })}
            placeholder="English Description"
            className={`${inputCls} w-full`}
          />
          <textarea
            rows={2}
            value={form.descriptionUr}
            onChange={(e) => setForm({ ...form, descriptionUr: e.target.value })}
            placeholder="Urdu Description (اردو تفصیل)"
            dir="rtl"
            className={`${inputCls} w-full`}
          />
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <label className="text-xs font-medium text-[#1E242B] dark:text-white">
              Original NikZorah Product Image URLs (one per line)
            </label>
            <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#E5E7EB] dark:border-white/15 hover:border-[#6366F1] text-[#1E242B] dark:text-white cursor-pointer">
              <Upload className="w-3.5 h-3.5 text-[#6366F1]" />
              <span>{uploading ? 'Uploading...' : 'Upload Photo'}</span>
              <input type="file" accept="image/*" onChange={handleImageUpload} className="hidden" />
            </label>
          </div>
          <textarea
            rows={2}
            value={form.imagesText}
            onChange={(e) => setForm({ ...form, imagesText: e.target.value })}
            placeholder="https://..."
            className={`${inputCls} w-full font-mono-tabular`}
          />
          <textarea
            rows={2}
            value={form.view360FramesText}
            onChange={(e) => setForm({ ...form, view360FramesText: e.target.value })}
            placeholder="Optional 360° image frame URLs (one per line)"
            className={`${inputCls} w-full font-mono-tabular`}
          />
        </div>

        <div className="flex flex-wrap items-center gap-6 text-xs text-[#1E242B] dark:text-[#E2E8F0]">
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={form.published}
              onChange={(e) => setForm({ ...form, published: e.target.checked })}
              className="accent-[#6366F1]"
            />
            <span>Published on Storefront</span>
          </label>
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={form.isNewArrival}
              onChange={(e) => setForm({ ...form, isNewArrival: e.target.checked })}
              className="accent-[#6366F1]"
            />
            <span>Show in New Arrivals</span>
          </label>
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={form.featured}
              onChange={(e) => setForm({ ...form, featured: e.target.checked })}
              className="accent-[#6366F1]"
            />
            <span>Featured Flagship Item</span>
          </label>
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={form.isPreOrder}
              onChange={(e) => setForm({ ...form, isPreOrder: e.target.checked })}
              className="accent-[#6366F1]"
            />
            <span>Pre-Order Item</span>
          </label>
          {form.isPreOrder && (
            <input
              value={form.expectedAvailability}
              onChange={(e) => setForm({ ...form, expectedAvailability: e.target.value })}
              placeholder="Expected Availability Date"
              className={inputCls}
            />
          )}
        </div>

        <button type="submit" className={primaryBtnCls}>
          <Plus className="w-4 h-4" />
          <span>{editingId ? 'Save Product Updates' : 'Create Product'}</span>
        </button>
      </form>

      <div className={`${cardCls} overflow-x-auto`}>
        <table className="w-full text-xs">
          <thead className="bg-[#F8F9FB] dark:bg-[#0D1117] text-left text-[#64748B] dark:text-[#9CA3AF] border-b border-[#E5E7EB] dark:border-white/10">
            <tr>
              <th className="p-3.5 font-medium">Product</th>
              <th className="p-3.5 font-medium">Code</th>
              <th className="p-3.5 font-medium">Category</th>
              <th className="p-3.5 font-medium">Retail Price</th>
              <th className="p-3.5 font-medium">Stock</th>
              <th className="p-3.5 font-medium">Status</th>
              <th className="p-3.5 font-medium">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E5E7EB] dark:divide-white/10">
            {filteredProducts.map((p) => (
              <tr key={p.id} className="hover:bg-[#F8F9FB]/60 dark:hover:bg-white/[0.02]">
                <td className="p-3.5">
                  <div className="flex items-center gap-2.5">
                    {p.images?.[0] ? (
                      <img
                        src={p.images[0]}
                        alt={p.nameEn}
                        className="w-9 h-9 rounded-lg object-cover bg-[#F4F2EE] border border-[#E5E7EB] dark:border-white/10 shrink-0"
                      />
                    ) : (
                      <div className="w-9 h-9 rounded-lg bg-[#F4F2EE] dark:bg-white/5 shrink-0" />
                    )}
                    <span className="font-medium text-[#1E242B] dark:text-white line-clamp-1">
                      {p.nameEn}
                    </span>
                  </div>
                </td>
                <td className="p-3.5 font-mono-tabular text-[#64748B]">{p.code}</td>
                <td className="p-3.5 capitalize text-[#64748B]">{p.categorySlug}</td>
                <td className="p-3.5 font-mono-tabular font-medium text-[#1E242B] dark:text-white">
                  PKR {p.retailPrice.toLocaleString()}
                </td>
                <td className="p-3.5 font-mono-tabular">
                  <span
                    className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${
                      p.stockQuantity <= 0
                        ? 'bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300'
                        : p.stockQuantity <= (p.lowStockThreshold || 5)
                        ? 'bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300'
                        : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                    }`}
                  >
                    {p.stockQuantity}
                  </span>
                </td>
                <td className="p-3.5">
                  <span
                    className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${
                      p.published
                        ? 'bg-[#EEF2FF] text-[#4F46E5] dark:bg-[#6366F1]/20 dark:text-[#A5B4FC]'
                        : 'bg-gray-100 text-gray-600 dark:bg-white/10 dark:text-gray-300'
                    }`}
                  >
                    {p.published ? 'Published' : 'Draft'}
                  </span>
                </td>
                <td className="p-3.5 flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => handleEdit(p)}
                    className="text-[#6366F1] font-medium hover:underline"
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => setAiEditingProduct(p)}
                    className="inline-flex items-center gap-1 text-[#F06A28] font-medium hover:underline"
                    title="Open AI Product Editor"
                  >
                    <Wand2 className="w-3.5 h-3.5" />
                    <span>AI Edit</span>
                  </button>
                  {confirmDeleteId === p.id ? (
                    <button
                      type="button"
                      onClick={() => handleDelete(p.id, p.code)}
                      className="text-red-600 font-semibold inline-flex items-center gap-1"
                    >
                      <Check className="w-3.5 h-3.5" /> Confirm
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(p.id)}
                      className="text-red-500 hover:text-red-600"
                      aria-label={`Delete ${p.code}`}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {filteredProducts.length === 0 && (
              <tr>
                <td colSpan={7} className="p-6 text-center text-[#64748B]">
                  {allProducts.length === 0
                    ? 'No products created yet. Use the form above to add your first NikZorah suit or watch.'
                    : 'No matching products for your search filter.'}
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
              title={`AI Product Editor — ${aiEditingProduct.nameEn} (${aiEditingProduct.code})`}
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
                  'tags',
                ];
                for (const key of cleanKeys) {
                  const val = updates[key];
                  if (val !== null && val !== undefined) {
                    payload[key] = val;
                  }
                }
                if (Object.keys(payload).length === 0) return;
                try {
                  await saveInventoryProduct(aiEditingProduct.id, payload);
                  onAudit(
                    'AI_EDIT_PRODUCT',
                    `products/${aiEditingProduct.id}`,
                    `AI edited ${aiEditingProduct.code}: ${updates.summaryNote || Object.keys(payload).join(', ')}`
                  );
                  showToast(`Saved AI updates to ${aiEditingProduct.code}.`, 'success');
                  setAiEditingProduct(null);
                } catch (err) {
                  handleFirestoreError(err, OperationType.UPDATE, `products/${aiEditingProduct.id}`);
                }
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
};

export const AdminOrdersTab: React.FC<{
  orders: OrderDoc[];
  searchQuery?: string;
  onAudit: (action: string, targetPath: string, summary: string) => void;
}> = ({ orders, searchQuery = '', onAudit }) => {
  const { showToast, publicSettings } = useApp();
  const [trackingInputs, setTrackingInputs] = useState<Record<string, string>>({});
  const [courierInputs, setCourierInputs] = useState<Record<string, string>>({});
  const [shippingInputs, setShippingInputs] = useState<Record<string, string>>({});
  const [paymentRefInputs, setPaymentRefInputs] = useState<Record<string, string>>({});
  const [checkpointNotes, setCheckpointNotes] = useState<Record<string, string>>({});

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
      showToast(`Order ${order.orderNumber} updated.`, 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `orders/${order.id}`);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold text-[#1E242B] dark:text-white">
            Orders, Manual Confirmation &amp; Courier Dispatch ({filteredOrders.length})
          </h2>
          <p className="text-xs text-[#64748B]">
            Confirm Cash on Delivery (COD) orders, verify payment status, and manage courier &amp; shipping charges manually.
          </p>
        </div>
      </div>
      {filteredOrders.length === 0 ? (
        <div className={`${cardCls} p-8 text-xs text-[#64748B]`}>
          {orders.length === 0
            ? 'No customer orders recorded yet.'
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
                    <p className="font-mono-tabular font-semibold text-sm text-[#1E242B] dark:text-white">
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
                      Payment: {o.paymentStatus}
                    </span>
                  </div>
                  <p className="text-xs text-[#64748B] dark:text-[#9CA3AF]">
                    {o.customerName} · {o.phone} · {o.city} · Shipping PKR {(o.deliveryCharges ?? 0).toLocaleString()}
                  </p>
                  {o.paymentReference && (
                    <p className="text-xs font-mono-tabular text-[#64748B]">Payment Ref: {o.paymentReference}</p>
                  )}
                  {o.cancellationRequested && (
                    <p className="text-xs text-red-600 dark:text-red-400 mt-1">
                      Customer requested cancellation: {o.cancellationReason}
                    </p>
                  )}
                  {o.returnRequested && (
                    <p className="text-xs text-amber-600 dark:text-amber-400 mt-1">
                      Customer requested return: {o.returnReason}
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {o.orderStatus === 'Pending' && (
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
                      <span>Confirm COD Order</span>
                    </button>
                  )}
                  {o.paymentStatus !== 'Paid' && o.orderStatus !== 'Cancelled' && (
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
                      <span>Mark Paid</span>
                    </button>
                  )}
                  <span className="font-mono-tabular font-semibold text-sm px-3 py-1 rounded-full bg-[#EEF2FF] text-[#3B5BDB] dark:bg-[#6366F1]/20 dark:text-[#A5B4FC]">
                    PKR {o.total.toLocaleString()}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div>
                  <label className="text-[11px] font-medium text-[#64748B] block mb-1">
                    Order Status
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
                    Payment Status &amp; Reference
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
                      value={currentPayRef}
                      onChange={(e) => setPaymentRefInputs({ ...paymentRefInputs, [o.id]: e.target.value })}
                      placeholder="Receipt / Cash Note"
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
                      Save
                    </button>
                  </div>
                </div>

                <div>
                  <label className="text-[11px] font-medium text-[#64748B] block mb-1">
                    Courier Tracking / Consignment #
                  </label>
                  <div className="flex gap-1.5">
                    <input
                      value={trackingInputs[o.id] ?? o.tcsConsignmentNumber ?? ''}
                      onChange={(e) => setTrackingInputs({ ...trackingInputs, [o.id]: e.target.value })}
                      placeholder="Enter Tracking / CN#"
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
                      <span>Save</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Manual Courier & Shipping Charge Editor */}
              <div className="p-3.5 rounded-xl bg-[#F8F9FB] dark:bg-[#0D1117] border border-[#E5E7EB] dark:border-white/10 grid grid-cols-1 sm:grid-cols-12 gap-3 items-end text-xs">
                <div className="sm:col-span-4">
                  <label className="text-[11px] font-medium text-[#64748B] block mb-1">
                    Manual Courier Service
                  </label>
                  <input
                    list={`courier-presets-${o.id}`}
                    value={currentCourier}
                    onChange={(e) => setCourierInputs({ ...courierInputs, [o.id]: e.target.value })}
                    placeholder="e.g. Standard Delivery, TCS Manual, Leopards"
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
                    Shipping Fee (PKR)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={currentDeliveryStr}
                    onChange={(e) => setShippingInputs({ ...shippingInputs, [o.id]: e.target.value })}
                    className={`${inputCls} w-full font-mono-tabular`}
                  />
                </div>

                <div className="sm:col-span-4">
                  <label className="text-[11px] font-medium text-[#64748B] block mb-1">
                    Dispatch / Tracking Note (optional)
                  </label>
                  <input
                    value={checkpointNotes[o.id] ?? ''}
                    onChange={(e) => setCheckpointNotes({ ...checkpointNotes, [o.id]: e.target.value })}
                    placeholder="e.g. Dispatched via rider / Leopards Lahore"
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
                    Save Courier &amp; Fee
                  </button>
                </div>
              </div>
            </div>
          );
        })
      )}
    </div>
  );
};
