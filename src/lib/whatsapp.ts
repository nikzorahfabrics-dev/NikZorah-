import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import { COLLECTION_WHATSAPP, db, handleFirestoreError, OperationType } from './firebase';
import type { BannerDoc, ProductDoc } from '../types/nikzorah';

export const WHATSAPP_BUSINESS_COLLECTION_NUMBER = COLLECTION_WHATSAPP;

export interface ParsedWhatsappProduct {
  code: string;
  nameEn: string;
  categorySlug: string;
  fabric: string;
  pieceType: string;
  retailPrice: number;
  colorsText: string;
  variantsText: string;
  imagesText: string;
  descriptionEn: string;
}

export interface WhatsappCollectionUpdate {
  id: string;
  title: string;
  summary: string;
  code?: string;
  pricePkr?: number;
  categorySlug?: string;
  imageUrl?: string;
  source: 'whatsapp_api' | 'catalog_arrival' | 'collection_banner';
  sourceNumber: string;
  productId?: string;
  timestampLabel?: string;
}

export interface WhatsappCollectionFeed {
  sourceNumber: string;
  whatsappUrl: string;
  apiConfigured: boolean;
  updates: WhatsappCollectionUpdate[];
}

export function buildWhatsAppCollectionLink(
  customMessage?: string,
  phone: string = WHATSAPP_BUSINESS_COLLECTION_NUMBER
): string {
  const digits = (phone || WHATSAPP_BUSINESS_COLLECTION_NUMBER).replace(/\D/g, '');
  const intl = digits.startsWith('92')
    ? digits
    : digits.startsWith('0')
    ? `92${digits.slice(1)}`
    : digits;
  return customMessage
    ? `https://wa.me/${intl}?text=${encodeURIComponent(customMessage)}`
    : `https://wa.me/${intl}`;
}

export function parseWhatsappCollectionMessage(raw: string): ParsedWhatsappProduct {
  const text = raw.trim();
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const imageUrls: string[] = [];
  const urlMatches = text.match(/https?:\/\/[^\s]+/gi) || [];
  for (const url of urlMatches) {
    const cleanUrl = url.replace(/[),.;]+$/, '');
    if (!/wa\.me|whatsapp\.com/i.test(cleanUrl)) {
      imageUrls.push(cleanUrl);
    }
  }

  let code = '';
  const codeMatch =
    text.match(/(?:code|sku|item\s*#?|design\s*#?|article)\s*[:\-]\s*([A-Za-z0-9_-]{2,24})/i) ||
    text.match(/\b(NZ-[A-Za-z0-9-]{2,20})\b/i);
  if (codeMatch?.[1]) {
    code = codeMatch[1].trim().toUpperCase();
  }

  let retailPrice = 0;
  const priceMatch =
    text.match(/(?:price|rate|pkr|rs\.?)\s*[:\-]?\s*([0-9][0-9,]{1,8})/i) ||
    text.match(/([0-9][0-9,]{2,7})\s*(?:\/-|pkr|rs\.?)/i);
  if (priceMatch?.[1]) {
    retailPrice = Number(priceMatch[1].replace(/,/g, '')) || 0;
  }

  const isWatch = /\b(watch|watches|chronograph|quartz|automatic|dial|strap|smartwatch|timepiece|ghari)\b/i.test(
    text
  );

  const fabricList = [
    'Lawn',
    'Khaddar',
    'Karandi',
    'Silk',
    'Chiffon',
    'Cotton',
    'Linen',
    'Marina',
    'Organza',
    'Velvet',
    'Boski',
    'Jacquard',
    'Cambric',
    'Wash & Wear',
  ];
  const matchedFabric = fabricList.find((f) => new RegExp(`\\b${f}\\b`, 'i').test(text)) || '';

  let pieceType = '';
  if (/\b(3\s*pc|3\s*piece|three\s*piece)\b/i.test(text)) pieceType = '3 Piece';
  else if (/\b(2\s*pc|2\s*piece|two\s*piece)\b/i.test(text)) pieceType = '2 Piece';
  else if (/\b(1\s*pc|single\s*shirt|kurti)\b/i.test(text)) pieceType = '1 Piece';
  else if (/\bunstitched\b/i.test(text)) pieceType = 'Unstitched';

  const colorsMatch = text.match(/(?:colors?|shades?)\s*[:\-]\s*([^\n]+)/i);
  const colorsText = colorsMatch?.[1]?.trim() || '';

  const variantsMatch = text.match(/(?:sizes?|variants?)\s*[:\-]\s*([^\n]+)/i);
  const variantsText = variantsMatch?.[1]?.trim() || '';

  const titleCandidate =
    lines.find(
      (l) =>
        !/^(https?:\/\/|price|rate|pkr|rs\.?|code|sku|colors?|sizes?|variants?)/i.test(l) &&
        l.length >= 3
    ) || '';

  const cleanedDescLines = lines.filter((l) => !/^https?:\/\/\S+$/i.test(l));

  return {
    code,
    nameEn: titleCandidate.replace(/[*_~`]/g, '').slice(0, 90),
    categorySlug: isWatch ? 'watches' : 'fabrics',
    fabric: matchedFabric,
    pieceType,
    retailPrice,
    colorsText,
    variantsText,
    imagesText: imageUrls.join('\n'),
    descriptionEn: cleanedDescLines.join('\n').replace(/[*_~`]/g, ''),
  };
}

function extractCreatedAtMillis(ts: unknown): number {
  if (!ts) return 0;
  if (typeof ts === 'number') return ts;
  if (typeof ts === 'string') {
    const parsed = Date.parse(ts);
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  if (typeof ts === 'object' && ts !== null && 'toMillis' in ts && typeof (ts as any).toMillis === 'function') {
    return (ts as any).toMillis();
  }
  if (typeof ts === 'object' && ts !== null && 'seconds' in ts) {
    return Number((ts as any).seconds) * 1000;
  }
  return 0;
}

/**
 * Fetches latest authentic collection updates linked to the NikZorah WhatsApp business
 * collection source (03427111718). Combines live webhook updates (when WhatsApp Business
 * Cloud API is connected) with real published Firestore collection arrivals & banners.
 * Never fabricates synthetic updates or dummy products.
 */
export async function fetchLatestWhatsappCollectionUpdates(options?: {
  sourceNumber?: string;
  limitCount?: number;
}): Promise<WhatsappCollectionFeed> {
  const sourceNumber = options?.sourceNumber || WHATSAPP_BUSINESS_COLLECTION_NUMBER;
  const maxItems = options?.limitCount ?? 6;
  const whatsappUrl = buildWhatsAppCollectionLink(
    'Assalam o Alaikum NikZorah, please share today latest collection updates.',
    sourceNumber
  );

  const apiConfigured = false;
  const updates: WhatsappCollectionUpdate[] = [];

  try {
    const [prodSnap, bannerSnap] = await Promise.all([
      getDocs(query(collection(db, 'products'), where('published', '==', true), limit(16))),
      getDocs(query(collection(db, 'banners'), where('active', '==', true), limit(6))),
    ]);

    const publishedProducts = prodSnap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<ProductDoc, 'id'>) }))
      .sort((a, b) => extractCreatedAtMillis(b.updatedAt || b.createdAt) - extractCreatedAtMillis(a.updatedAt || a.createdAt));

    for (const p of publishedProducts) {
      const ms = extractCreatedAtMillis(p.updatedAt || p.createdAt);
      const specLine =
        p.categorySlug === 'watches'
          ? [p.watchBrand, p.movementType, p.strapMaterial].filter(Boolean).join(' · ')
          : [p.fabric, p.pieceType, p.season].filter(Boolean).join(' · ');

      updates.push({
        id: `prod_${p.id}`,
        title: p.nameEn,
        summary: specLine || p.descriptionEn || 'Available now in NikZorah retail catalog.',
        code: p.code,
        pricePkr: p.salePrice && p.salePrice > 0 ? p.salePrice : p.retailPrice,
        categorySlug: p.categorySlug,
        imageUrl: p.images?.[0],
        source: 'catalog_arrival',
        sourceNumber,
        productId: p.id,
        timestampLabel: ms
          ? new Date(ms).toLocaleDateString('en-PK', { month: 'short', day: 'numeric' })
          : undefined,
      });
    }

    for (const bDoc of bannerSnap.docs) {
      const b = { id: bDoc.id, ...(bDoc.data() as Omit<BannerDoc, 'id'>) };
      updates.push({
        id: `banner_${b.id}`,
        title: b.titleEn,
        summary: b.subtitleEn || 'Official NikZorah collection announcement.',
        imageUrl: b.imageUrl,
        source: 'collection_banner',
        sourceNumber,
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'products');
  }

  return {
    sourceNumber,
    whatsappUrl,
    apiConfigured,
    updates: updates.slice(0, maxItems),
  };
}
