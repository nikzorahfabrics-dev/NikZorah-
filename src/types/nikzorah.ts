export interface IntegrationFeatureFlags {
  cod: boolean;
  jazzcash: boolean;
  easypaisa: boolean;
  stripe: boolean;
  raast: boolean;
  tcsCourier: boolean;
}

export type Language = 'en' | 'ur';
export type ThemeMode = 'light' | 'dark';

export type AccountType = 'customer' | 'wholesale' | 'reseller' | 'staff' | 'admin';
export type ApprovalStatus = 'approved' | 'pending' | 'rejected';
export type VipTier = 'Standard' | 'Silver' | 'Gold' | 'Platinum' | 'VIP';

export type StaffRoleType =
  | 'super_admin'
  | 'product_manager'
  | 'order_manager'
  | 'inventory_manager'
  | 'customer_support'
  | 'marketing_manager'
  | 'accountant';

export type OrderStatus =
  | 'Pending'
  | 'Confirmed'
  | 'Processing'
  | 'Packed'
  | 'Dispatched'
  | 'Shipped'
  | 'Out for Delivery'
  | 'Delivered'
  | 'Cancelled'
  | 'Returned'
  | 'Refunded';

export type PaymentMethod = 'COD' | 'JazzCash' | 'Easypaisa' | 'BankTransfer' | 'Card' | 'Raast';
export type PaymentStatus = 'Unpaid' | 'PendingVerification' | 'Paid' | 'Failed' | 'Refunded';
export type CategoryFilterProfile = 'fabrics' | 'watches' | 'general';

export interface SavedAddress {
  id: string;
  label: string;
  fullName: string;
  phone: string;
  city: string;
  address: string;
  postalCode?: string;
  isDefault?: boolean;
}

export interface UserAccount {
  uid: string;
  displayName: string;
  photoURL?: string;
  accountType: AccountType;
  approvalStatus: ApprovalStatus;
  vipTier: VipTier;
  loyaltyPoints: number;
  referralCode: string;
  referredBy?: string;
  accountStatus?: 'active' | 'deleted';
  deletedBy?: string;
  deletedAt?: unknown;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AccountDeletionRequestDoc {
  id: string;
  userId: string;
  userEmail?: string;
  phone?: string;
  reason: string;
  status: 'pending' | 'approved' | 'rejected' | 'executed';
  historicalOrdersPolicy?: string;
  reviewedByUid?: string;
  reviewedByEmail?: string;
  reviewNote?: string;
  reviewedAt?: unknown;
  executedByUid?: string;
  executedByEmail?: string;
  executedAt?: unknown;
  historicalOrdersRetainedCount?: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SecurityAlertDoc {
  id: string;
  alertType: string;
  severity: 'low' | 'medium' | 'high';
  actorEmail: string;
  actorUid: string;
  summary: string;
  status: 'open' | 'reviewed' | 'dismissed';
  reviewedByEmail?: string;
  resolutionNote?: string;
  reviewedAt?: string;
  createdAtIso: string;
}

export interface UserPrivateProfile {
  userId: string;
  email?: string;
  phone?: string;
  addresses?: SavedAddress[];
  language?: Language;
  theme?: ThemeMode;
  marketingConsent?: boolean;
  notificationsEnabled?: boolean;
  updatedAt?: unknown;
}

export interface StaffRoleDoc {
  uid: string;
  email: string;
  displayName?: string;
  role: StaffRoleType;
  active: boolean;
  updatedAt?: unknown;
}

export interface SubcategoryDef {
  slug: string;
  nameEn: string;
  nameUr?: string;
  active: boolean;
  sortOrder?: number;
}

export interface SubcategoryDoc {
  id: string;
  slug: string;
  categorySlug: string;
  nameEn: string;
  nameUr?: string;
  descriptionEn?: string;
  descriptionUr?: string;
  imageUrl?: string;
  sortOrder: number;
  active: boolean;
  updatedAt?: unknown;
}

export interface CategoryDoc {
  id: string;
  slug: string;
  nameEn: string;
  nameUr?: string;
  descriptionEn?: string;
  descriptionUr?: string;
  imageUrl?: string;
  bannerUrl?: string;
  sortOrder: number;
  active: boolean;
  visibleOnHome?: boolean;
  showWhenEmpty?: boolean;
  launchAt?: string;
  seoTitle?: string;
  seoDescription?: string;
  filterProfile?: CategoryFilterProfile;
  subcategories?: SubcategoryDef[];
}

export interface CollectionDoc {
  id: string;
  slug: string;
  nameEn: string;
  nameUr?: string;
  descriptionEn?: string;
  descriptionUr?: string;
  bannerUrl?: string;
  season?: string;
  active: boolean;
}

export type ProductImageRole =
  | 'Main Product Image'
  | 'Front View'
  | 'Back View'
  | 'Shirt Details'
  | 'Embroidery Close-up'
  | 'Dupatta'
  | 'Trouser'
  | 'Model Wearing'
  | 'Other Images';

export interface OrganizedProductImage {
  url: string;
  thumbUrl?: string;
  role: ProductImageRole;
  caption?: string;
}

export interface AiVisualAnalysisResult {
  clothingType?: string;
  visibleFabricAppearance?: string;
  colors?: string[];
  visibleEmbroidery?: string;
  printedPatterns?: string;
  designStyle?: string;
  neckDesign?: string;
  sleeveDesign?: string;
  dupattaAppearance?: string;
  trouserAppearance?: string;
  presentationStyle?: string;
  conflicts?: string[];
  missingEssentialInfo?: string[];
}

export interface AiGeneratedDescriptions {
  shortEn?: string;
  shortUr?: string;
  fullEn?: string;
  fullUr?: string;
  marketingEn?: string;
  marketingUr?: string;
}

export interface LocalizedTextMap {
  en?: string;
  ur?: string;
}

export interface ProductSeoMeta {
  titleEn?: string;
  titleUr?: string;
  descriptionEn?: string;
  descriptionUr?: string;
  keywordsEn?: string[];
  keywordsUr?: string[];
}

export interface ProductMediaMetadataItem {
  id: string;
  kind: 'image' | 'video';
  originalUrl: string;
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
  role?: ProductImageRole;
  keyframes?: string[];
}

export type AiProductJobStatus =
  | 'Queued'
  | 'Uploading'
  | 'Processing'
  | 'Analyzing'
  | 'Generating'
  | 'Completed'
  | 'Failed'
  | 'Cancelled';

export interface AiProductJobMediaInput {
  id: string;
  kind: 'image' | 'video';
  originalUrl: string;
  thumbUrl?: string;
  hash?: string;
  role?: ProductImageRole;
  sizeBytes?: number;
  keyframes?: string[];
}

export interface AiProductJobDoc {
  id: string;
  jobId: string;
  inputHash: string;
  createdBy: string;
  status: AiProductJobStatus;
  stageIndex: number;
  stageLabel: string;
  supplierDetails?: string;
  mediaItems?: AiProductJobMediaInput[];
  visionResult?: Record<string, unknown>;
  parsedResult?: Record<string, unknown>;
  generatedCopy?: Record<string, unknown>;
  errorMessage?: string;
  cacheHit?: boolean;
  durationMs?: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PerformanceMetricDoc {
  id: string;
  metricType: 'image_upload' | 'video_upload' | 'ai_analysis' | 'ai_job' | 'ai_translation';
  fileType?: string;
  bytesOriginal?: number;
  bytesOptimized?: number;
  durationMs: number;
  cacheHit?: boolean;
  success: boolean;
  errorCode?: string;
  errorMessage?: string;
  actorUid?: string;
  createdAt?: unknown;
}

export type ProductCategoryType = 'fabrics' | 'watches';

export interface ProductDoc {
  id: string;
  code?: string;
  nameEn: string;
  nameUr?: string;
  title?: LocalizedTextMap;
  brand?: string;
  collectionName?: string;
  productType?: string;
  tags?: string[];
  features?: string[];
  shortDescriptionEn?: string;
  shortDescriptionUr?: string;
  short_description?: LocalizedTextMap;
  descriptionEn?: string;
  descriptionUr?: string;
  full_description?: LocalizedTextMap;
  marketingDescriptionEn?: string;
  marketingDescriptionUr?: string;
  marketing_description?: LocalizedTextMap;
  productCategory?: ProductCategoryType;
  categorySlug?: string;
  subcategorySlug?: string;
  collectionSlug?: string;
  // Fabric / Fashion specifications
  fabric?: string;
  shirtFabric?: string;
  dupattaFabric?: string;
  trouserFabric?: string;
  fabricQuality?: string;
  fabricDetails?: string;
  fabricMeasurements?: string;
  pieceType?: string;
  season?: string;
  printType?: string;
  embroidery?: string;
  neckDesign?: string;
  embroideryDetails?: string;
  sleevesDetails?: string;
  frontDesign?: string;
  backDesign?: string;
  dupattaDesign?: string;
  trouserDesign?: string;
  printDetails?: string;
  shirtDetails?: string;
  trouserDetails?: string;
  dupattaDetails?: string;
  length?: string;
  components?: string;
  careInstructions?: string;
  // Watch specifications
  watchBrand?: string;
  watchModel?: string;
  watchGender?: string;
  watchType?: string;
  movementType?: string;
  displayType?: string;
  strapMaterial?: string;
  dialColor?: string;
  caseMaterial?: string;
  waterResistance?: string;
  warranty?: string;
  // Pricing & Inventory
  retailPrice?: number;
  originalPrice?: number;
  salePrice?: number;
  flashSaleStart?: string;
  flashSaleEnd?: string;
  stockQuantity?: number;
  lowStockThreshold?: number;
  isPreOrder?: boolean;
  expectedAvailability?: string;
  images?: string[];
  organizedImages?: OrganizedProductImage[];
  mediaMetadata?: ProductMediaMetadataItem[];
  videoUrl?: string;
  productVideos?: string[];
  view360Frames?: string[];
  colors?: string[];
  variants?: string[];
  originalSupplierDetails?: string;
  aiVisualAnalysis?: AiVisualAnalysisResult;
  aiGeneratedDescriptions?: AiGeneratedDescriptions;
  approvalStatus?: 'draft' | 'approved';
  approvedBy?: string;
  approvedAt?: string;
  createdBy?: string;
  salesCount?: number;
  viewsCount?: number;
  featured?: boolean;
  isNewArrival?: boolean;
  published: boolean;
  seoTitle?: string;
  seoDescription?: string;
  seo?: ProductSeoMeta;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface TierPricingDoc {
  productId: string;
  tier: 'wholesale' | 'reseller';
  price: number;
  suggestedSellingPrice?: number;
  costPrice?: number;
}

export interface CartItem {
  productId: string;
  code?: string;
  nameEn: string;
  nameUr?: string;
  imageUrl?: string;
  variant?: string;
  color?: string;
  quantity: number;
  unitPrice: number;
  pricingTier: 'retail' | 'wholesale' | 'reseller';
}

export interface TrackingEvent {
  status: string;
  location: string;
  note: string;
  timestamp: string;
}

export interface OrderDoc {
  id: string;
  orderNumber: string;
  userId: string;
  orderType: 'retail' | 'wholesale' | 'reseller';
  customerName: string;
  phone: string;
  email?: string;
  city: string;
  address: string;
  postalCode?: string;
  deliveryInstructions?: string;
  courier?: string;
  items: CartItem[];
  totalUnits?: number;
  subtotal: number;
  discount?: number;
  couponCode?: string;
  loyaltyRedeemed?: number;
  deliveryCharges: number;
  advanceDeliveryPayment?: number;
  remainingCodAmount?: number;
  total: number;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  paymentReference?: string;
  bankProofUrl?: string;
  orderStatus: OrderStatus;
  tcsConsignmentNumber?: string;
  trackingHistory?: TrackingEvent[];
  cancellationRequested?: boolean;
  cancellationReason?: string;
  returnRequested?: boolean;
  returnReason?: string;
  resellerReferralCode?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AccountApplicationDoc {
  id: string;
  userId: string;
  applicationType: 'wholesale' | 'reseller';
  fullName: string;
  businessName?: string;
  phone: string;
  email: string;
  city: string;
  address?: string;
  businessType?: string;
  socialInfo?: string;
  notes?: string;
  status: ApprovalStatus;
  reviewNote?: string;
  reviewedBy?: string;
  createdAt?: unknown;
}

export interface ReviewDoc {
  id: string;
  productId: string;
  orderId: string;
  userId: string;
  authorName: string;
  rating: number;
  comment: string;
  photos?: string[];
  approved: boolean;
  reported?: boolean;
  createdAt?: unknown;
}

export interface CouponDoc {
  id: string;
  code: string;
  discountType: 'percentage' | 'fixed';
  value: number;
  minOrderAmount?: number;
  maxUses?: number;
  usedCount?: number;
  active: boolean;
  expiresAt?: string;
}

export interface BackInStockAlertDoc {
  id: string;
  userId: string;
  productId: string;
  email?: string;
  notified: boolean;
  createdAt?: unknown;
}

export interface SupportTicketDoc {
  id: string;
  userId: string;
  customerName?: string;
  subject: string;
  orderNumber?: string;
  priority: 'low' | 'medium' | 'high' | 'urgent';
  status: 'open' | 'in_progress' | 'resolved' | 'closed';
  assignedTo?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface TicketMessageDoc {
  id: string;
  senderId: string;
  senderRole: 'customer' | 'staff' | 'ai';
  text: string;
  attachmentUrl?: string;
  createdAt?: unknown;
}

export interface KnowledgeBaseDoc {
  id: string;
  title: string;
  topic?: string;
  contentEn: string;
  contentUr?: string;
  published: boolean;
}

export interface BannerDoc {
  id: string;
  titleEn: string;
  titleUr?: string;
  subtitleEn?: string;
  subtitleUr?: string;
  imageUrl?: string;
  linkUrl?: string;
  active: boolean;
}

export interface ExpenseDoc {
  id: string;
  category: string;
  description: string;
  amount: number;
  date: string;
  recordedBy: string;
  createdAt?: unknown;
}

export interface PublicSettingsDoc {
  announcementEn: string;
  announcementUr: string;
  heroHeadlineEn: string;
  heroHeadlineUr: string;
  heroDescriptionEn: string;
  heroDescriptionUr: string;
  logoUrl?: string;
  whatsappNumber: string;
  contactEmail: string;
  aboutUsEn: string;
  aboutUsUr: string;
  shippingFeePkr: number;
  freeShippingThresholdPkr: number;
  loyaltyEarnRate: number;
  manualCourierOptions?: string[];
  featureFlags?: IntegrationFeatureFlags;
  pinnedCategorySlugs?: string[];
  featuredCollectionsTitleEn?: string;
  featuredCollectionsTitleUr?: string;
}

export type PolicySlug = 'shipping' | 'terms' | 'return' | 'privacy' | 'cancellation' | 'faq';

export interface PolicyDocumentDoc {
  id?: string;
  policyId: PolicySlug;
  titleEn: string;
  titleUr: string;
  bodyEn: string;
  bodyUr: string;
  updatedBy?: string;
  updatedAt?: unknown;
}

export interface PublicationInfoDoc {
  policyId: 'publication';
  effectiveDate: string;
  lastUpdatedDate: string;
  legalBusinessName: string;
  registeredBusinessAddress: string;
  returnAddress: string;
  applicableLawEn?: string;
  applicableLawUr?: string;
  updatedBy?: string;
  updatedAt?: unknown;
}

export interface ReturnRequestDoc {
  id: string;
  referenceNumber: string;
  orderNumber: string;
  userId: string;
  customerName: string;
  phone: string;
  email?: string;
  issueType: 'damaged' | 'defective' | 'wrong_item';
  complaintDetails: string;
  unusedConfirmed: boolean;
  within24HoursConfirmed?: boolean;
  within48HoursConfirmed?: boolean;
  photoUrls?: string[];
  videoUrls?: string[];
  status: 'submitted' | 'acknowledged' | 'in_review' | 'approved' | 'rejected' | 'refunded';
  adminNote?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ComplaintDoc {
  id: string;
  referenceNumber: string;
  userId: string;
  customerName: string;
  phone: string;
  email?: string;
  orderNumber?: string;
  category: 'delivery' | 'product_quality' | 'wrong_item' | 'refund' | 'privacy' | 'general';
  subject: string;
  details: string;
  status: 'submitted' | 'acknowledged' | 'in_review' | 'resolved';
  acknowledgementNote?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CancellationRequestDoc {
  id: string;
  referenceNumber: string;
  orderNumber: string;
  orderId?: string;
  userId: string;
  customerName: string;
  phone: string;
  reason: string;
  status: 'submitted' | 'verified_cancelled' | 'rejected_dispatched' | 'acknowledged';
  adminNote?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

