import type { ProductDoc, ReviewDoc } from '../src/types/nikzorah.js';
import {
  FREE_DELIVERY_MIN_TOTAL_UNITS,
  RETURN_COMPLAINT_DEADLINE_HOURS,
  STANDARD_DELIVERY_CHARGE_PKR,
} from './businessPolicy.js';

export const CANONICAL_SITE_ORIGIN = 'https://nikzorahe-commerce.vercel.app';

export interface FabricCollectionMeta {
  slug: string;
  nameEn: string;
  nameUr: string;
  kind: 'material' | 'piece' | 'style' | 'season';
  targetKeyword: string;
  h1En: string;
  h1Ur: string;
  seoTitleEn: string;
  seoTitleUr: string;
  seoDescriptionEn: string;
  seoDescriptionUr: string;
  introEn: string;
  introUr: string;
  aliases: readonly string[];
}

export const FABRIC_CATEGORY_SEO = {
  slug: 'fabrics',
  canonicalPath: '/fabrics',
  h1En: 'Unstitched Fabric Online in Pakistan',
  h1Ur: 'پاکستان میں ان سٹچڈ فیبرکس آن لائن خریدیں',
  seoTitleEn: 'Unstitched Fabric Online in Pakistan | NikZorah',
  seoTitleUr: 'پاکستان میں ان سٹچڈ فیبرکس آن لائن خریدیں | نک زورا',
  seoDescriptionEn:
    'Shop quality unstitched fabrics online in Pakistan at NikZorah. Explore available fabric collections, discover your preferred styles and order online.',
  seoDescriptionUr:
    'نک زورا پر پاکستان بھر کے لیے معیاری ان سٹچڈ فیبرکس، ٹو پیس اور تھری پیس سوٹس آن لائن خریدیں۔ دستیاب کلیکشنز دیکھیں اور کیش آن ڈلیوری پر آرڈر کریں۔',
  introEn:
    'Buy unstitched fabric online in Pakistan at NikZorah. Browse available 2-piece and 3-piece unstitched suits, seasonal shawls, and embroidered outfits with transparent PKR pricing and nationwide TCS Cash on Delivery.',
  introUr:
    'نک زورا پر پاکستان بھر کے لیے خالص اور معیاری ان سٹچڈ فیبرکس آن لائن خریدیں۔ ٹو پیس اور تھری پیس سوٹس، کڑھائی والے ڈیزائن اور شال کلیکشن واضح قیمتوں اور ملک بھر میں کیش آن ڈلیوری کے ساتھ دستیاب ہیں۔',
} as const;

export const FABRIC_COLLECTION_DEFS: readonly FabricCollectionMeta[] = [
  // Requested primary material collections
  {
    slug: 'linen',
    nameEn: 'Linen',
    nameUr: 'لینن',
    kind: 'material',
    targetKeyword: 'linen fabric Pakistan',
    h1En: 'Linen Fabric in Pakistan',
    h1Ur: 'پاکستان میں لینن فیبرک کلیکشن',
    seoTitleEn: 'Linen Fabric Pakistan | NikZorah',
    seoTitleUr: 'پاکستان میں لینن فیبرک | نک زورا',
    seoDescriptionEn:
      'Shop linen fabric in Pakistan at NikZorah. Explore available unstitched linen suits, embroidered shirts, and seasonal designs with PKR pricing and COD.',
    seoDescriptionUr:
      'نک زورا پر پاکستان میں لینن فیبرک کے ان سٹچڈ سوٹس دریافت کریں اور ملک بھر میں کیش آن ڈلیوری کے ساتھ آن لائن آرڈر کریں۔',
    introEn:
      'Explore available linen fabric Pakistan designs at NikZorah, featuring comfortable unstitched weaves selected for seasonal wear and everyday tailoring.',
    introUr:
      'نک زورا پر دستیاب لینن فیبرک کے ان سٹچڈ سوٹس دیکھیں جو موسمی آرام اور روزمرہ سلائی کے لیے موزوں ہیں۔',
    aliases: ['linen', 'karandi linen', 'linen fabric'],
  },
  {
    slug: 'cotton',
    nameEn: 'Cotton',
    nameUr: 'کاٹن',
    kind: 'material',
    targetKeyword: 'cotton fabric Pakistan',
    h1En: 'Cotton Fabric in Pakistan',
    h1Ur: 'پاکستان میں کاٹن فیبرک کلیکشن',
    seoTitleEn: 'Cotton Fabric Pakistan | NikZorah',
    seoTitleUr: 'پاکستان میں کاٹن فیبرک | نک زورا',
    seoDescriptionEn:
      'Shop cotton fabric in Pakistan at NikZorah. Browse available unstitched cotton suits in breathable textures with transparent PKR pricing and COD.',
    seoDescriptionUr:
      'نک زورا پر پاکستان میں معیاری کاٹن فیبرک اور ان سٹچڈ سوٹس آن لائن خریدیں۔',
    introEn:
      'Discover available cotton fabric Pakistan collections at NikZorah, offering breathable unstitched suits suited for comfortable everyday wear.',
    introUr:
      'نک زورا پر دستیاب کاٹن فیبرک کلیکشن دریافت کریں جو روزمرہ آرام دہ لباس کے لیے تیار کی گئی ہے۔',
    aliases: ['cotton', 'swiss cotton', 'cotton fabric'],
  },
  {
    slug: 'chiffon',
    nameEn: 'Chiffon',
    nameUr: 'شفون',
    kind: 'material',
    targetKeyword: 'chiffon fabric Pakistan',
    h1En: 'Chiffon Fabric in Pakistan',
    h1Ur: 'پاکستان میں شفون فیبرک کلیکشن',
    seoTitleEn: 'Chiffon Fabric Pakistan | NikZorah',
    seoTitleUr: 'پاکستان میں شفون فیبرک | نک زورا',
    seoDescriptionEn:
      'Explore chiffon fabric in Pakistan at NikZorah. Shop available unstitched chiffon suits and dupattas with embroidery details and delivery across Pakistan.',
    seoDescriptionUr:
      'نک زورا پر پاکستان میں کڑھائی والے شفون فیبرک اور دوپٹہ سوٹس آن لائن دریافت کریں۔',
    introEn:
      'Browse available chiffon fabric Pakistan options at NikZorah, highlighting graceful drape and embroidered unstitched festive designs.',
    introUr:
      'نک زورا پر دستیاب شفون فیبرک کے ان سٹچڈ اور کڑھائی والے سوٹس دریافت کریں۔',
    aliases: ['chiffon', 'bamber chiffon', 'crinkle chiffon', 'chiffon fabric'],
  },
  {
    slug: 'raw-silk',
    nameEn: 'Raw Silk',
    nameUr: 'را سلک',
    kind: 'material',
    targetKeyword: 'raw silk fabric Pakistan',
    h1En: 'Raw Silk Fabric in Pakistan',
    h1Ur: 'پاکستان میں را سلک فیبرک کلیکشن',
    seoTitleEn: 'Raw Silk Fabric Pakistan | NikZorah',
    seoTitleUr: 'پاکستان میں را سلک فیبرک | نک زورا',
    seoDescriptionEn:
      'Shop raw silk fabric in Pakistan at NikZorah. Explore available unstitched raw silk outfits with refined texture, PKR pricing, and nationwide COD.',
    seoDescriptionUr:
      'نک زورا پر پاکستان میں را سلک فیبرک کے ان سٹچڈ سوٹس اور فینسی ڈیزائن آن لائن دیکھیں۔',
    introEn:
      'Explore available raw silk fabric Pakistan listings at NikZorah, selected for structured formal tailoring and festive occasions.',
    introUr:
      'نک زورا پر دستیاب را سلک فیبرک کے ملبوسات دیکھیں جو تقریبات اور فارمل لباس کے لیے موزوں ہیں۔',
    aliases: ['raw silk', 'raw-silk', 'rawsilk'],
  },
  {
    slug: 'jacquard',
    nameEn: 'Jacquard',
    nameUr: 'جیکوارڈ',
    kind: 'material',
    targetKeyword: 'jacquard fabric Pakistan',
    h1En: 'Jacquard Fabric in Pakistan',
    h1Ur: 'پاکستان میں جیکوارڈ فیبرک کلیکشن',
    seoTitleEn: 'Jacquard Fabric Pakistan | NikZorah',
    seoTitleUr: 'پاکستان میں جیکوارڈ فیبرک | نک زورا',
    seoDescriptionEn:
      'Shop jacquard fabric in Pakistan at NikZorah. Discover available woven jacquard unstitched suits with classic motifs and nationwide Cash on Delivery.',
    seoDescriptionUr:
      'نک زورا پر پاکستان میں جیکوارڈ فیبرک کے بنے ہوئے ان سٹچڈ سوٹس آن لائن خریدیں۔',
    introEn:
      'Discover available jacquard fabric Pakistan suits at NikZorah featuring woven patterns crafted for festive and seasonal wardrobes.',
    introUr:
      'نک زورا پر دستیاب جیکوارڈ فیبرک کے ان سٹچڈ سوٹس دریافت کریں۔',
    aliases: ['jacquard', 'banarsi jacquard', 'cotton jacquard', 'lawn jacquard'],
  },
  {
    slug: 'lawn',
    nameEn: 'Lawn',
    nameUr: 'لان',
    kind: 'material',
    targetKeyword: 'lawn fabric online Pakistan',
    h1En: 'Lawn Fabric Online in Pakistan',
    h1Ur: 'پاکستان میں لان فیبرک آن لائن',
    seoTitleEn: 'Lawn Fabric Online in Pakistan | NikZorah',
    seoTitleUr: 'پاکستان میں لان فیبرک آن لائن | نک زورا',
    seoDescriptionEn:
      'Buy lawn fabric online in Pakistan at NikZorah. Explore available printed and embroidered unstitched lawn suits with PKR pricing and TCS delivery.',
    seoDescriptionUr:
      'نک زورا پر پاکستان میں لان فیبرک کے پرنٹڈ اور کڑھائی والے ان سٹچڈ سوٹس آن لائن خریدیں۔',
    introEn:
      'Shop available lawn fabric online in Pakistan at NikZorah for lightweight unstitched printed and embroidered outfits tailored to warm weather.',
    introUr:
      'نک زورا پر گرمیوں کے لیے موزوں لان فیبرک کے پرنٹڈ اور کڑھائی والے ان سٹچڈ سوٹس آن لائن دیکھیں۔',
    aliases: ['lawn', 'swiss lawn', 'lawn fabric'],
  },
  {
    slug: 'khaddar',
    nameEn: 'Khaddar',
    nameUr: 'کھدر',
    kind: 'material',
    targetKeyword: 'khaddar fabric online Pakistan',
    h1En: 'Khaddar Fabric Online in Pakistan',
    h1Ur: 'پاکستان میں کھدر فیبرک آن لائن',
    seoTitleEn: 'Khaddar Fabric Online in Pakistan | NikZorah',
    seoTitleUr: 'پاکستان میں کھدر فیبرک آن لائن | نک زورا',
    seoDescriptionEn:
      'Shop khaddar fabric online in Pakistan at NikZorah. Browse available 3-piece unstitched khaddar suits with printed shawls and nationwide COD in PKR.',
    seoDescriptionUr:
      'نک زورا پر پاکستان میں کھدر فیبرک کے تھری پیس ان سٹچڈ سوٹس اور پرنٹڈ شال کلیکشن آن لائن آرڈر کریں۔',
    introEn:
      'Explore khaddar fabric online in Pakistan at NikZorah. Our available unstitched khaddar suits feature matching shirts, trousers, and digital printed khaddar shawls priced clearly in PKR.',
    introUr:
      'نک زورا پر پاکستان میں کھدر فیبرک کے معیاری ان سٹچڈ تھری پیس سوٹس دیکھیں جن میں قمیض، ٹراؤزر اور پرنٹڈ کھدر شال شامل ہیں۔',
    aliases: ['khaddar', 'khaddar fabric', 'printed khaddar'],
  },
  {
    slug: 'boski',
    nameEn: 'Boski',
    nameUr: 'بوسکی',
    kind: 'material',
    targetKeyword: 'boski fabric Pakistan',
    h1En: 'Boski Fabric in Pakistan',
    h1Ur: 'پاکستان میں بوسکی فیبرک کلیکشن',
    seoTitleEn: 'Boski Fabric Pakistan | NikZorah',
    seoTitleUr: 'پاکستان میں بوسکی فیبرک | نک زورا',
    seoDescriptionEn:
      'Discover boski fabric in Pakistan at NikZorah. Explore available unstitched boski fabrics with transparent PKR pricing and nationwide Cash on Delivery.',
    seoDescriptionUr:
      'نک زورا پر پاکستان میں بوسکی فیبرک کی دستیاب کلیکشن آن لائن دریافت کریں۔',
    introEn:
      'Browse available boski fabric Pakistan selections at NikZorah, known for smooth drape and classic unstitched styling.',
    introUr:
      'نک زورا پر دستیاب بوسکی فیبرک کے کلاسک ان سٹچڈ ملبوسات دیکھیں۔',
    aliases: ['boski', 'boski fabric', 'karandi boski'],
  },

  // Additional real materials present in the live NikZorah Fabrics catalog
  {
    slug: 'dhank',
    nameEn: 'Dhank',
    nameUr: 'دھنک',
    kind: 'material',
    targetKeyword: 'unstitched fabric online Pakistan',
    h1En: 'Dhank Unstitched Suits in Pakistan',
    h1Ur: 'پاکستان میں دھنک ان سٹچڈ سوٹس',
    seoTitleEn: 'Dhank Unstitched Suits Pakistan | NikZorah',
    seoTitleUr: 'پاکستان میں دھنک ان سٹچڈ سوٹس | نک زورا',
    seoDescriptionEn:
      'Shop Dhank unstitched 2-piece and 3-piece winter suits in Pakistan at NikZorah. Featuring embroidered shirts, trousers, and printed or embroidered shawls.',
    seoDescriptionUr:
      'نک زورا پر پاکستان میں دھنک فیبرک کے کڑھائی والے اور پرنٹڈ شال ٹو پیس و تھری پیس سوٹس آن لائن خریدیں۔',
    introEn:
      'Browse NikZorah’s available Dhank unstitched fabric collection in Pakistan, featuring embroidered fronts, sleeves, neckline patches, and matching printed or embroidered shawls.',
    introUr:
      'نک زورا پر دھنک فیبرک کے دستیاب ان سٹچڈ سوٹس دیکھیں جن میں کڑھائی والی قمیض، ٹراؤزر اور پرنٹڈ یا کڑھائی والی شال شامل ہیں۔',
    aliases: ['dhank', 'dhanak'],
  },
  {
    slug: 'velvet',
    nameEn: 'Velvet',
    nameUr: 'ویلوٹ',
    kind: 'material',
    targetKeyword: 'buy unstitched fabric online Pakistan',
    h1En: 'Velvet Unstitched Suits & Shawls',
    h1Ur: 'ویلوٹ ان سٹچڈ سوٹس اور شالز',
    seoTitleEn: 'Velvet Unstitched Suits & Shawls | NikZorah',
    seoTitleUr: 'ویلوٹ ان سٹچڈ سوٹس اور شالز | نک زورا',
    seoDescriptionEn:
      'Shop Velvet Micro 9000 unstitched suits and embroidered velvet shawls online in Pakistan at NikZorah. Available in PKR with nationwide Cash on Delivery.',
    seoDescriptionUr:
      'نک زورا پر ویلوٹ مائیکرو 9000 ان سٹچڈ سوٹس اور کڑھائی والی ویلوٹ شالز آن لائن خریدیں۔',
    introEn:
      'Explore Velvet Micro 9000 unstitched 3-piece suits and embroidered velvet shawl collections available at NikZorah for festive and winter wear across Pakistan.',
    introUr:
      'نک زورا پر ویلوٹ مائیکرو 9000 کے تھری پیس ان سٹچڈ سوٹس اور کڑھائی والی ویلوٹ شال کلیکشن دریافت کریں۔',
    aliases: ['velvet', 'velvet micro 9000', 'micro velvet'],
  },
  {
    slug: 'silk',
    nameEn: 'Silk',
    nameUr: 'سلک',
    kind: 'material',
    targetKeyword: 'unstitched fabric online Pakistan',
    h1En: 'Silk Unstitched Suits & Dupattas',
    h1Ur: 'سلک ان سٹچڈ سوٹس اور دوپٹہ کلیکشن',
    seoTitleEn: 'Silk Unstitched Suits Pakistan | NikZorah',
    seoTitleUr: 'پاکستان میں سلک ان سٹچڈ سوٹس | نک زورا',
    seoDescriptionEn:
      'Shop silk unstitched 3-piece suits and outfits with digital printed silk dupattas online in Pakistan at NikZorah. Transparent PKR pricing and COD.',
    seoDescriptionUr:
      'نک زورا پر پاکستان میں سلک ان سٹچڈ تھری پیس سوٹس اور ڈیجیٹل پرنٹڈ سلک دوپٹہ ملبوسات آن لائن خریدیں۔',
    introEn:
      'Discover unstitched silk suits and outfits paired with digital printed silk dupattas available at NikZorah in Pakistan.',
    introUr:
      'نک زورا پر سلک کے ان سٹچڈ سوٹس اور ڈیجیٹل پرنٹڈ سلک دوپٹہ کلیکشن دریافت کریں۔',
    aliases: ['silk', 'silk duppta', 'silk dupatta'],
  },
  {
    slug: 'viscose',
    nameEn: 'Viscose',
    nameUr: 'وسکوز',
    kind: 'material',
    targetKeyword: 'unstitched fabric online Pakistan',
    h1En: 'Viscose Unstitched Suits in Pakistan',
    h1Ur: 'پاکستان میں وسکوز ان سٹچڈ سوٹس',
    seoTitleEn: 'Viscose Unstitched Suits Pakistan | NikZorah',
    seoTitleUr: 'پاکستان میں وسکوز ان سٹچڈ سوٹس | نک زورا',
    seoDescriptionEn:
      'Shop embroidered viscose 3-piece unstitched suits with digital printed silk dupattas online in Pakistan at NikZorah. Order in PKR with nationwide COD.',
    seoDescriptionUr:
      'نک زورا پر پاکستان میں وسکوز فیبرک کے کڑھائی والے تھری پیس ان سٹچڈ سوٹس آن لائن خریدیں۔',
    introEn:
      'Explore available viscose 3-piece unstitched suits featuring sequin embroidery, applique trouser details, and printed silk dupattas.',
    introUr:
      'نک زورا پر سیکوئنس کڑھائی اور پرنٹڈ سلک دوپٹے کے ساتھ دستیاب وسکوز تھری پیس ان سٹچڈ سوٹس دیکھیں۔',
    aliases: ['viscose'],
  },

  // Piece / style / season fabric collections
  {
    slug: '3-piece-suits',
    nameEn: '3-Piece Unstitched Suits',
    nameUr: 'تھری پیس ان سٹچڈ سوٹس',
    kind: 'piece',
    targetKeyword: 'buy unstitched fabric online Pakistan',
    h1En: '3-Piece Unstitched Suits in Pakistan',
    h1Ur: 'پاکستان میں تھری پیس ان سٹچڈ سوٹس',
    seoTitleEn: '3-Piece Unstitched Suits Pakistan | NikZorah',
    seoTitleUr: 'تھری پیس ان سٹچڈ سوٹس پاکستان | نک زورا',
    seoDescriptionEn:
      'Buy 3-piece unstitched fabric suits online in Pakistan at NikZorah. Includes shirt, trouser, and matching dupatta or shawl with nationwide Cash on Delivery.',
    seoDescriptionUr:
      'نک زورا پر قمیض، ٹراؤزر اور دوپٹہ یا شال پر مشتمل تھری پیس ان سٹچڈ سوٹس آن لائن خریدیں۔',
    introEn:
      'Shop complete 3-piece unstitched suits at NikZorah featuring coordinated shirts, trousers, and shawls or dupattas in seasonal fabrics across Pakistan.',
    introUr:
      'نک زورا پر قمیض، شلوار اور دوپٹہ یا شال کے مکمل تھری پیس ان سٹچڈ سوٹس کی کلیکشن دیکھیں۔',
    aliases: ['3-piece', '3 piece', '03pcs', '3pc'],
  },
  {
    slug: '2-piece-suits',
    nameEn: '2-Piece Unstitched Suits',
    nameUr: 'ٹو پیس ان سٹچڈ سوٹس',
    kind: 'piece',
    targetKeyword: 'buy unstitched fabric online Pakistan',
    h1En: '2-Piece Unstitched Suits in Pakistan',
    h1Ur: 'پاکستان میں ٹو پیس ان سٹچڈ سوٹس',
    seoTitleEn: '2-Piece Unstitched Suits Pakistan | NikZorah',
    seoTitleUr: 'ٹو پیس ان سٹچڈ سوٹس پاکستان | نک زورا',
    seoDescriptionEn:
      'Shop 2-piece unstitched fabric suits online in Pakistan at NikZorah. Coordinated embroidered shirts and trousers available in PKR with nationwide COD.',
    seoDescriptionUr:
      'نک زورا پر کڑھائی والی قمیض اور ٹراؤزر پر مشتمل ٹو پیس ان سٹچڈ سوٹس آن لائن خریدیں۔',
    introEn:
      'Browse available 2-piece unstitched suits pairing embroidered shirts and matching trousers for effortless custom tailoring.',
    introUr:
      'نک زورا پر قمیض اور ٹراؤزر پر مشتمل ٹو پیس ان سٹچڈ سوٹس دریافت کریں۔',
    aliases: ['2-piece', '2 piece', '02pcs', '2pc'],
  },
  {
    slug: 'unstitched-suits',
    nameEn: 'Unstitched Suits',
    nameUr: 'ان سٹچڈ سوٹس',
    kind: 'piece',
    targetKeyword: 'unstitched fabric online Pakistan',
    h1En: 'Unstitched Suits Online in Pakistan',
    h1Ur: 'پاکستان میں ان سٹچڈ سوٹس آن لائن',
    seoTitleEn: 'Unstitched Suits Online Pakistan | NikZorah',
    seoTitleUr: 'ان سٹچڈ سوٹس آن لائن پاکستان | نک زورا',
    seoDescriptionEn:
      'Buy unstitched suits online in Pakistan at NikZorah. Explore 2-piece and 3-piece embroidered and printed fabric suits in PKR with TCS delivery.',
    seoDescriptionUr:
      'نک زورا پر ٹو پیس اور تھری پیس ان سٹچڈ سوٹس ملک بھر میں ٹی سی ایس ڈلیوری کے ساتھ آن لائن خریدیں۔',
    introEn:
      'Explore all available unstitched suits at NikZorah designed for custom tailoring across Pakistan.',
    introUr:
      'نک زورا پر دستیاب تمام ان سٹچڈ سوٹس دیکھیں جو آپ کی پسند کے مطابق سلائی کے لیے بہترین ہیں۔',
    aliases: ['unstitched'],
  },
  {
    slug: 'embroidered-suits',
    nameEn: 'Embroidered Suits',
    nameUr: 'کڑھائی والے سوٹس',
    kind: 'style',
    targetKeyword: 'buy unstitched fabric online Pakistan',
    h1En: 'Embroidered Unstitched Suits in Pakistan',
    h1Ur: 'کڑھائی والے ان سٹچڈ سوٹس',
    seoTitleEn: 'Embroidered Unstitched Suits | NikZorah',
    seoTitleUr: 'کڑھائی والے ان سٹچڈ سوٹس | نک زورا',
    seoDescriptionEn:
      'Shop embroidered unstitched fabric suits online in Pakistan at NikZorah. Featuring neck, front, sleeve, border, and shawl embroidery in PKR.',
    seoDescriptionUr:
      'نک زورا پر گلے، فرنٹ، آستین، بارڈر اور شال کی کڑھائی والے ان سٹچڈ سوٹس آن لائن خریدیں۔',
    introEn:
      'Discover embroidered unstitched fabric suits featuring neckline work, heavy front embroidery, sleeve patches, and embroidered shawls.',
    introUr:
      'نک زورا پر نفیس کڑھائی والے ان سٹچڈ سوٹس دریافت کریں۔',
    aliases: ['embroidered', 'embroided', 'embroidery', 'sequin', 'sequance'],
  },
  {
    slug: 'digital-printed-suits',
    nameEn: 'Digital Printed Suits',
    nameUr: 'ڈیجیٹل پرنٹڈ سوٹس',
    kind: 'style',
    targetKeyword: 'unstitched fabric online Pakistan',
    h1En: 'Digital Printed Unstitched Suits',
    h1Ur: 'ڈیجیٹل پرنٹڈ ان سٹچڈ سوٹس',
    seoTitleEn: 'Digital Printed Unstitched Suits | NikZorah',
    seoTitleUr: 'ڈیجیٹل پرنٹڈ ان سٹچڈ سوٹس | نک زورا',
    seoDescriptionEn:
      'Shop digital printed unstitched shirts, trousers, and shawls online in Pakistan at NikZorah. Clear PKR pricing and nationwide Cash on Delivery.',
    seoDescriptionUr:
      'نک زورا پر ڈیجیٹل پرنٹڈ قمیض، ٹراؤزر اور شال والے ان سٹچڈ سوٹس آن لائن خریدیں۔',
    introEn:
      'Browse unstitched suits with digital printed shirts, trousers, shawls, and silk dupattas at NikZorah.',
    introUr:
      'نک زورا پر ڈیجیٹل پرنٹڈ قمیض، شال اور دوپٹہ کلیکشن دیکھیں۔',
    aliases: ['digital printed', 'digtal printed', 'printed shawl', 'printed trouser'],
  },
  {
    slug: 'winter-collection',
    nameEn: 'Winter Fabrics Collection',
    nameUr: 'ونٹر فیبرکس کلیکشن',
    kind: 'season',
    targetKeyword: 'buy unstitched fabric online Pakistan',
    h1En: 'Winter Unstitched Fabrics in Pakistan',
    h1Ur: 'پاکستان میں ونٹر ان سٹچڈ فیبرکس',
    seoTitleEn: 'Winter Unstitched Fabrics Pakistan | NikZorah',
    seoTitleUr: 'ونٹر ان سٹچڈ فیبرکس پاکستان | نک زورا',
    seoDescriptionEn:
      'Explore winter unstitched fabric suits in Pakistan at NikZorah. Shop available Dhank, Khaddar, Velvet, Silk, and Viscose suits with shawls in PKR.',
    seoDescriptionUr:
      'نک زورا پر دھنک، کھدر، ویلوٹ، سلک اور وسکوز کے ونٹر ان سٹچڈ سوٹس اور شالز آن لائن خریدیں۔',
    introEn:
      'Shop NikZorah’s winter unstitched fabric collection featuring warm Dhank, Khaddar, and Velvet Micro 9000 suits paired with printed and embroidered shawls.',
    introUr:
      'نک زورا کی ونٹر ان سٹچڈ کلیکشن میں دھنک، کھدر اور ویلوٹ کے گرم سوٹس اور شالز دریافت کریں۔',
    aliases: ['winter'],
  },
];

export const FABRIC_COLLECTION_BY_SLUG = new Map<string, FabricCollectionMeta>(
  FABRIC_COLLECTION_DEFS.map((item) => [item.slug, item])
);

export const PRIMARY_MATERIAL_SLUGS = new Set([
  'linen',
  'cotton',
  'chiffon',
  'raw-silk',
  'jacquard',
  'lawn',
  'khaddar',
  'boski',
  'dhank',
  'velvet',
  'silk',
  'viscose',
]);

const NON_FABRIC_SLUGS = new Set(['watches', 'mens-watches', 'womens-watches', 'smartwatches', 'luxury-watches', 'casual-watches', 'digital-watches', 'analog-watches', 'leather-strap-watches', 'metal-strap-watches', 'watch-gift-sets']);

const FABRIC_CATEGORY_ALIAS_SLUGS = new Set([
  'fabrics',
  ...FABRIC_COLLECTION_DEFS.map((c) => c.slug),
  'summer-collection',
  'festive-collection',
  'luxury-collection',
]);

export type FabricProductLike = Pick<
  ProductDoc,
  | 'id'
  | 'code'
  | 'nameEn'
  | 'nameUr'
  | 'title'
  | 'brand'
  | 'collectionName'
  | 'productCategory'
  | 'categorySlug'
  | 'subcategorySlug'
  | 'collectionSlug'
  | 'fabric'
  | 'shirtFabric'
  | 'dupattaFabric'
  | 'trouserFabric'
  | 'fabricQuality'
  | 'fabricDetails'
  | 'pieceType'
  | 'season'
  | 'printType'
  | 'embroidery'
  | 'neckDesign'
  | 'embroideryDetails'
  | 'sleevesDetails'
  | 'frontDesign'
  | 'backDesign'
  | 'dupattaDesign'
  | 'trouserDesign'
  | 'printDetails'
  | 'shirtDetails'
  | 'trouserDetails'
  | 'dupattaDetails'
  | 'components'
  | 'shortDescriptionEn'
  | 'descriptionEn'
  | 'originalSupplierDetails'
  | 'colors'
  | 'variants'
  | 'images'
  | 'organizedImages'
  | 'retailPrice'
  | 'salePrice'
  | 'originalPrice'
  | 'stockQuantity'
  | 'isPreOrder'
  | 'seoTitle'
  | 'seoDescription'
  | 'seo'
  | 'tags'
>;

export interface ExtractedFabricFacts {
  isFabric: boolean;
  cleanTitleEn: string;
  brand: string;
  collectionTitle: string;
  primaryFabric: string;
  shirtFabric: string;
  dupattaFabric: string;
  trouserFabric: string;
  pieceType: string;
  season: string;
  craftDetails: string[];
  materialSlugs: string[];
  collectionSlugs: string[];
  cleanShortDescriptionEn: string;
  cleanFullDescriptionEn: string;
  isRawSupplierFormatted: boolean;
}

export function isFabricProduct(product: Pick<FabricProductLike, 'productCategory' | 'categorySlug'>): boolean {
  if (product.productCategory === 'watches' || product.categorySlug === 'watches') {
    return false;
  }
  if (product.productCategory === 'fabrics' || product.categorySlug === 'fabrics') {
    return true;
  }
  if (product.categorySlug && NON_FABRIC_SLUGS.has(product.categorySlug.toLowerCase())) {
    return false;
  }
  if (product.categorySlug && FABRIC_CATEGORY_ALIAS_SLUGS.has(product.categorySlug.toLowerCase())) {
    return true;
  }
  return false;
}

function normalizeWhitespaceAndTypos(raw: string, preserveNewlines = false): string {
  const normalized = raw
    .replace(/\u200c|\u200b/g, '')
    .replace(/Sứit/gi, 'Suit')
    .replace(/\bDigtal\b/gi, 'Digital')
    .replace(/\bDuppta\b/gi, 'Dupatta')
    .replace(/\bEmbroided\b/gi, 'Embroidered')
    .replace(/\bEmb\b/gi, 'Embroidered')
    .replace(/\bBoder\b/gi, 'Border')
    .replace(/\bsequance\b/gi, 'Sequin')
    .replace(/\bAplic\b/gi, 'Applique')
    .replace(/\bOrignal\b/gi, 'Original');
  if (preserveNewlines) {
    return normalized
      .replace(/[ \t\f\v]+/g, ' ')
      .replace(/ *\r?\n */g, '\n')
      .trim();
  }
  return normalized.replace(/\s+/g, ' ').trim();
}

function stripSupplierNoiseLine(line: string): string {
  return line
    .replace(/[*_`]/g, '')
    .replace(/[👇✔️✅💯✨🌸🔥⭐️]+/g, ' ')
    .replace(/•+/g, ' ')
    .replace(/[\u{1D400}-\u{1D7FF}]/gu, (ch) => {
      // Normalize mathematical bold italic ASCII characters like 𝘽𝙧𝙖𝙣𝙙 / 𝙎𝙩𝙪𝙛𝙛
      const cp = ch.codePointAt(0) || 0;
      if (cp >= 0x1d63c && cp <= 0x1d655) return String.fromCharCode(65 + (cp - 0x1d63c));
      if (cp >= 0x1d656 && cp <= 0x1d66f) return String.fromCharCode(97 + (cp - 0x1d656));
      if (cp >= 0x1d400 && cp <= 0x1d419) return String.fromCharCode(65 + (cp - 0x1d400));
      if (cp >= 0x1d41a && cp <= 0x1d433) return String.fromCharCode(97 + (cp - 0x1d41a));
      return ch;
    })
    .replace(/^(?:alhamdulilla(?:h)?)\b[:\s-]*/i, '')
    .replace(/\b(?:sam|same)\s+like\s+(?:100%\s+)?original\b/gi, '')
    .replace(/\bwhole\s*sale\s*rate\s*[:\-]?\s*\d[\d,/.-]*/gi, '')
    .replace(/-?\s*price\s*[:\-]?\s*\d[\d,/.-]*/gi, '')
    .replace(/^[-:.\s]+|[-:.\s]+$/g, '')
    .trim();
}

function toTitleCase(input: string): string {
  const minor = new Set(['by', 'and', 'with', 'of', 'in', 'for', 'to']);
  return input
    .split(/\s+/)
    .filter(Boolean)
    .map((word, index) => {
      if (/^\d/.test(word) || word.toUpperCase() === word && word.length <= 4 && /^[A-Z0-9]+$/.test(word)) {
        return word;
      }
      const lower = word.toLowerCase();
      if (index > 0 && minor.has(lower)) return lower;
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join(' ');
}

function containsRawWhatsappNoise(text?: string): boolean {
  if (!text) return false;
  return /[*👇✔️💯]|alhamdulilla|whole\s*sale\s*rate|••••|price\s*:\s*\.{2,}/i.test(text);
}

function detectKnownMaterial(text: string): string {
  const lower = text.toLowerCase();
  if (/\bvelvet\s+micro\s+9000\b/.test(lower)) return 'Velvet Micro 9000';
  if (/\braw\s*silk\b/.test(lower)) return 'Raw Silk';
  if (/\bkhaddar\b/.test(lower)) return 'Khaddar';
  if (/\bdhank\b|\bdhanak\b/.test(lower)) return 'Dhank';
  if (/\bvelvet\b/.test(lower)) return 'Velvet';
  if (/\bviscose\b/.test(lower)) return 'Viscose';
  if (/\bsilk\b/.test(lower)) return 'Silk';
  if (/\blawn\b/.test(lower)) return 'Lawn';
  if (/\blinen\b/.test(lower)) return 'Linen';
  if (/\bcotton\b/.test(lower)) return 'Cotton';
  if (/\bchiffon\b/.test(lower)) return 'Chiffon';
  if (/\bjacquard\b/.test(lower)) return 'Jacquard';
  if (/\bboski\b/.test(lower)) return 'Boski';
  return '';
}

function parsePieceLine(rawText: string, part: 'SHIRT' | 'DUPATTA' | 'TROUSER'): string {
  const aliases = part === 'DUPATTA' ? '(?:DUPATTA|DUPPTA)' : part;
  const regex = new RegExp(`\\(${aliases}\\)\\s*\\.{2,}\\s*([^\\n\\r*✔️👇]+)`, 'i');
  const match = rawText.match(regex);
  if (!match) return '';
  return normalizeWhitespaceAndTypos(stripSupplierNoiseLine(match[1]));
}

export function extractFabricProductFacts(product: FabricProductLike): ExtractedFabricFacts {
  const isFabric = isFabricProduct(product);
  const rawName = product.nameEn || product.title?.en || '';
  const rawDesc = product.descriptionEn || product.shortDescriptionEn || product.originalSupplierDetails || '';
  const combinedRaw = [rawName, rawDesc, product.fabric, product.shirtFabric, product.dupattaFabric, product.trouserFabric]
    .filter(Boolean)
    .join('\n');
  const normalizedCombined = normalizeWhitespaceAndTypos(
    combinedRaw
      .split(/\r?\n/)
      .map(stripSupplierNoiseLine)
      .filter(Boolean)
      .join('\n'),
    true
  );

  const isRawSupplierFormatted = containsRawWhatsappNoise(rawName) || containsRawWhatsappNoise(rawDesc);

  let brand = (product.brand || '').trim();
  if (!brand) {
    const brandMatch = normalizedCombined.match(/\bbrand\s*:\s*([A-Za-z0-9 &'-]{2,40})/i);
    if (brandMatch) {
      brand = normalizeWhitespaceAndTypos(brandMatch[1]).replace(/\s+stuff\b.*$/i, '').trim();
    }
  }

  let primaryFabric = (product.fabric || '').trim();
  if (!primaryFabric) {
    const fabricFieldMatch = normalizedCombined.match(/\b(?:fabric|stuff)\s*:\s*([A-Za-z0-9 .-]{2,40})/i)
      || normalizedCombined.match(/\b(?:fabric|stuff)\s+([A-Za-z0-9 .-]{2,30})/i);
    if (fabricFieldMatch) {
      const candidate = normalizeWhitespaceAndTypos(fabricFieldMatch[1])
        .replace(/\b(?:shirt|dupatta|trouser|3pc|2pc|details)\b.*$/i, '')
        .trim();
      primaryFabric = detectKnownMaterial(candidate) || toTitleCase(candidate);
    } else {
      primaryFabric = detectKnownMaterial(normalizedCombined);
    }
  }

  const shirtFabric = (product.shirtFabric || '').trim() || parsePieceLine(normalizedCombined, 'SHIRT');
  const dupattaFabric = (product.dupattaFabric || '').trim() || parsePieceLine(normalizedCombined, 'DUPATTA');
  const trouserFabric = (product.trouserFabric || '').trim() || parsePieceLine(normalizedCombined, 'TROUSER');

  let pieceType = (product.pieceType || '').trim();
  if (!pieceType) {
    if (/\b(?:0?3\s*pcs?|3\s*piece|3pc)\b/i.test(normalizedCombined)) {
      pieceType = '3-Piece Unstitched';
    } else if (/\b(?:0?2\s*pcs?|2\s*piece|2pc)\b/i.test(normalizedCombined)) {
      pieceType = '2-Piece Unstitched';
    } else if (/\bunstitched\b/i.test(normalizedCombined)) {
      pieceType = 'Unstitched';
    }
  }

  let season = (product.season || '').trim();
  if (!season) {
    if (/\bwinter\b/i.test(normalizedCombined) || product.collectionSlug === 'winter-collection') {
      season = 'Winter';
    } else if (/\bsummer\b/i.test(normalizedCombined) || product.collectionSlug === 'summer-collection') {
      season = 'Summer';
    }
  }

  // Extract craft/embroidery/print bullet details cleanly
  const craftSet = new Set<string>();
  const rawCraftSources = [
    product.embroidery,
    product.embroideryDetails,
    product.neckDesign,
    product.sleevesDetails,
    product.frontDesign,
    product.backDesign,
    product.dupattaDesign,
    product.trouserDesign,
    product.printDetails,
  ].filter((x): x is string => Boolean(x && x.trim()));

  for (const s of rawCraftSources) {
    craftSet.add(normalizeWhitespaceAndTypos(stripSupplierNoiseLine(s)));
  }

  const lines = rawDesc.split(/\r?\n/);
  let inDetailsSection = false;
  for (const rawLine of lines) {
    if (/details/i.test(rawLine)) {
      inDetailsSection = true;
      continue;
    }
    const cleanedLine = normalizeWhitespaceAndTypos(stripSupplierNoiseLine(rawLine));
    if (!cleanedLine) continue;
    if (inDetailsSection || rawLine.includes('✔️') || /\b(?:embroidered|printed shawl|plachi|sequin|applique)\b/i.test(cleanedLine)) {
      if (
        !/^(?:fabric|stuff|brand|\(shirt\)|\(dupatta\)|\(trouser\)|0?[23]pcs)/i.test(cleanedLine) &&
        cleanedLine.length >= 4 &&
        cleanedLine.length <= 90
      ) {
        craftSet.add(cleanedLine);
      }
    }
  }
  const craftDetails = Array.from(craftSet).slice(0, 6);

  // Clean raw name (remove Alhamdulilla / asterisks / duplicate noise)
  let baseName = normalizeWhitespaceAndTypos(stripSupplierNoiseLine(rawName));
  baseName = baseName
    .replace(/\bBest\s+sale\s+offer\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!baseName) {
    baseName = 'Unstitched Fabric Suit';
  }
  baseName = toTitleCase(baseName);

  // Enhance vague raw titles (e.g. "Winter Collection 2026" -> "BinSaeed Khaddar 3-Piece Winter Collection 2026")
  let cleanTitleEn = baseName;
  if (brand && !cleanTitleEn.toLowerCase().includes(brand.toLowerCase())) {
    cleanTitleEn = `${brand} ${cleanTitleEn}`;
  }
  if (primaryFabric) {
    const shortMat = primaryFabric.split(' ')[0];
    if (!cleanTitleEn.toLowerCase().includes(shortMat.toLowerCase())) {
      cleanTitleEn = `${cleanTitleEn} — ${primaryFabric}`;
    }
  }
  if (pieceType && !cleanTitleEn.toLowerCase().includes('piece') && !cleanTitleEn.toLowerCase().includes('3pc') && !cleanTitleEn.toLowerCase().includes('2pc')) {
    cleanTitleEn = `${cleanTitleEn} ${pieceType}`;
  }

  // Differentiate shawl/dupatta style in title if helpful
  if (dupattaFabric && !cleanTitleEn.toLowerCase().includes(dupattaFabric.toLowerCase())) {
    const cleanDup = toTitleCase(dupattaFabric);
    if (/\bshawl\b|\bdupatta\b|\bsilk\b|\bvelvet\b|\bplachi\b/i.test(cleanDup)) {
      cleanTitleEn = `${cleanTitleEn} (${cleanDup})`;
    }
  }

  const collectionTitle =
    (product.collectionName || '').trim() ||
    (product.collectionSlug === 'winter-collection' ? 'Winter Collection' : '');

  // Material & collection slug matching (strictly grounded in actual product data)
  const hayLower = [
    product.categorySlug,
    product.subcategorySlug,
    product.collectionSlug,
    product.fabric,
    product.shirtFabric,
    product.dupattaFabric,
    product.trouserFabric,
    primaryFabric,
    shirtFabric,
    dupattaFabric,
    trouserFabric,
    pieceType,
    season,
    normalizedCombined,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  const materialSlugs: string[] = [];
  const collectionSlugs: string[] = [];

  if (isFabric) {
    for (const def of FABRIC_COLLECTION_DEFS) {
      const directMatch =
        product.subcategorySlug?.toLowerCase() === def.slug ||
        product.categorySlug?.toLowerCase() === def.slug ||
        product.collectionSlug?.toLowerCase() === def.slug;

      let matched = directMatch;
      if (!matched) {
        if (def.slug === 'silk') {
          matched = /\bsilk\b/.test(hayLower);
        } else if (def.slug === 'raw-silk') {
          matched = /\braw\s*silk\b/.test(hayLower);
        } else if (def.slug === '3-piece-suits') {
          matched = /\b(?:0?3\s*pcs?|3-piece|3\s*piece|3pc)\b/.test(hayLower);
        } else if (def.slug === '2-piece-suits') {
          matched = /\b(?:0?2\s*pcs?|2-piece|2\s*piece|2pc)\b/.test(hayLower);
        } else {
          matched = def.aliases.some((alias) => {
            const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
            return new RegExp(`\\b${escaped}\\b`, 'i').test(hayLower);
          });
        }
      }

      if (matched) {
        collectionSlugs.push(def.slug);
        if (PRIMARY_MATERIAL_SLUGS.has(def.slug)) {
          materialSlugs.push(def.slug);
        }
      }
    }
  }

  // Build accurate, natural English descriptions without invented claims
  const specSummaryParts: string[] = [];
  if (pieceType) specSummaryParts.push(pieceType);
  if (primaryFabric) specSummaryParts.push(`${primaryFabric} fabric`);
  if (shirtFabric) specSummaryParts.push(`Shirt: ${shirtFabric}`);
  if (dupattaFabric) specSummaryParts.push(`Dupatta/Shawl: ${dupattaFabric}`);
  if (trouserFabric) specSummaryParts.push(`Trouser: ${trouserFabric}`);

  const cleanShortDescriptionEn =
    specSummaryParts.length > 0
      ? `${cleanTitleEn}. Features ${specSummaryParts.slice(0, 4).join(', ')}.${craftDetails[0] ? ` Details include ${craftDetails.slice(0, 2).join(', ')}.` : ''}`
      : `${cleanTitleEn} available online at NikZorah in PKR.`;

  const fullParagraphs: string[] = [];
  if (specSummaryParts.length > 0) {
    fullParagraphs.push(
      `${cleanTitleEn} — crafted in ${primaryFabric || 'unstitched fabric'}${pieceType ? ` (${pieceType})` : ''}.`
    );
  }
  const pieceRows = [
    shirtFabric ? `• Shirt: ${shirtFabric}` : '',
    dupattaFabric ? `• Dupatta / Shawl: ${dupattaFabric}` : '',
    trouserFabric ? `• Trouser: ${trouserFabric}` : '',
  ].filter(Boolean);
  if (pieceRows.length > 0) {
    fullParagraphs.push(pieceRows.join('\n'));
  }
  if (craftDetails.length > 0) {
    fullParagraphs.push(`Design Details:\n${craftDetails.map((c) => `• ${c}`).join('\n')}`);
  }
  if (Array.isArray(product.colors) && product.colors.length > 0) {
    fullParagraphs.push(`Available Colors: ${product.colors.join(', ')}`);
  }

  const cleanFullDescriptionEn =
    fullParagraphs.length > 0 ? fullParagraphs.join('\n\n') : cleanShortDescriptionEn;

  return {
    isFabric,
    cleanTitleEn,
    brand,
    collectionTitle,
    primaryFabric,
    shirtFabric,
    dupattaFabric,
    trouserFabric,
    pieceType,
    season,
    craftDetails,
    materialSlugs,
    collectionSlugs,
    cleanShortDescriptionEn,
    cleanFullDescriptionEn,
    isRawSupplierFormatted,
  };
}

export function productMatchesFabricCollection(
  product: FabricProductLike,
  collectionSlug: string
): boolean {
  if (!isFabricProduct(product)) return false;
  const cleanSlug = collectionSlug.trim().toLowerCase();
  if (!cleanSlug || cleanSlug === 'all' || cleanSlug === 'fabrics') return true;
  const facts = extractFabricProductFacts(product);
  return facts.collectionSlugs.includes(cleanSlug);
}

export function getAvailableFabricCollections(
  products: readonly FabricProductLike[],
  options?: { kinds?: ReadonlyArray<FabricCollectionMeta['kind']> }
): Array<{ meta: FabricCollectionMeta; count: number }> {
  const fabricProducts = products.filter(isFabricProduct);
  const counts = new Map<string, number>();

  for (const prod of fabricProducts) {
    const facts = extractFabricProductFacts(prod);
    for (const slug of facts.collectionSlugs) {
      counts.set(slug, (counts.get(slug) || 0) + 1);
    }
  }

  return FABRIC_COLLECTION_DEFS.filter((meta) => {
    if (options?.kinds && !options.kinds.includes(meta.kind)) return false;
    return (counts.get(meta.slug) || 0) > 0;
  }).map((meta) => ({
    meta,
    count: counts.get(meta.slug) || 0,
  }));
}

export function getFabricCollectionSeo(params: {
  collectionSlug?: string;
  language: 'en' | 'ur';
  productCount: number;
  baseOrigin?: string;
}): {
  title: string;
  description: string;
  h1: string;
  intro: string;
  canonicalUrl: string;
  noindex: boolean;
  collectionMeta?: FabricCollectionMeta;
} {
  const origin = (params.baseOrigin || CANONICAL_SITE_ORIGIN).replace(/\/+$/, '');
  const slug = params.collectionSlug?.trim().toLowerCase();
  const isUr = params.language === 'ur';

  if (!slug || slug === 'fabrics' || slug === 'all') {
    return {
      title: isUr ? FABRIC_CATEGORY_SEO.seoTitleUr : FABRIC_CATEGORY_SEO.seoTitleEn,
      description: isUr ? FABRIC_CATEGORY_SEO.seoDescriptionUr : FABRIC_CATEGORY_SEO.seoDescriptionEn,
      h1: isUr ? FABRIC_CATEGORY_SEO.h1Ur : FABRIC_CATEGORY_SEO.h1En,
      intro: isUr ? FABRIC_CATEGORY_SEO.introUr : FABRIC_CATEGORY_SEO.introEn,
      canonicalUrl: `${origin}/fabrics`,
      noindex: false,
    };
  }

  const meta = FABRIC_COLLECTION_BY_SLUG.get(slug);
  if (!meta) {
    return {
      title: isUr ? FABRIC_CATEGORY_SEO.seoTitleUr : FABRIC_CATEGORY_SEO.seoTitleEn,
      description: isUr ? FABRIC_CATEGORY_SEO.seoDescriptionUr : FABRIC_CATEGORY_SEO.seoDescriptionEn,
      h1: isUr ? FABRIC_CATEGORY_SEO.h1Ur : FABRIC_CATEGORY_SEO.h1En,
      intro: isUr ? FABRIC_CATEGORY_SEO.introUr : FABRIC_CATEGORY_SEO.introEn,
      canonicalUrl: `${origin}/fabrics`,
      noindex: false,
    };
  }

  const noindex = params.productCount <= 0;
  return {
    title: isUr ? meta.seoTitleUr : meta.seoTitleEn,
    description: isUr ? meta.seoDescriptionUr : meta.seoDescriptionEn,
    h1: isUr ? meta.h1Ur : meta.h1En,
    intro: noindex
      ? isUr
        ? `فی الحال ${meta.nameUr} کی کوئی پروڈکٹ اسٹاک میں شائع نہیں ہے۔ دستیاب ان سٹچڈ فیبرکس دیکھنے کے لیے مرکزی فیبرکس صفحہ ملاحظہ کریں۔`
        : `No ${meta.nameEn} products are currently available in our catalog. Explore currently available unstitched fabric collections on our main Fabrics page.`
      : isUr
      ? meta.introUr
      : meta.introEn,
    canonicalUrl: `${origin}/fabrics/${encodeURIComponent(meta.slug)}`,
    noindex,
    collectionMeta: meta,
  };
}

export function getFabricImageAlt(
  product: FabricProductLike,
  imageIndex = 0,
  role?: string
): string {
  const facts = extractFabricProductFacts(product);
  const roleLabel =
    role && role !== 'Other Images' && role !== 'Main Product Image'
      ? ` — ${role}`
      : imageIndex > 0
      ? ` — View ${imageIndex + 1}`
      : '';
  const fabricTag =
    facts.primaryFabric && !facts.cleanTitleEn.toLowerCase().includes(facts.primaryFabric.toLowerCase())
      ? ` (${facts.primaryFabric})`
      : '';
  return `${facts.cleanTitleEn}${fabricTag}${roleLabel}`.slice(0, 140);
}

function truncateAtWord(input: string, maxLen: number): string {
  if (input.length <= maxLen) return input;
  const sliced = input.slice(0, maxLen - 1);
  const lastSpace = sliced.lastIndexOf(' ');
  const clean = lastSpace > 40 ? sliced.slice(0, lastSpace) : sliced;
  return `${clean.replace(/[.,;:\s-]+$/, '')}.`;
}

export function buildFabricProductSeo(
  product: FabricProductLike,
  language: 'en' | 'ur',
  allProducts?: readonly FabricProductLike[]
): {
  title: string;
  description: string;
  keywords: string[];
  cleanTitle: string;
} {
  const facts = extractFabricProductFacts(product);
  const price =
    typeof product.salePrice === 'number' && product.salePrice > 0
      ? product.salePrice
      : typeof product.retailPrice === 'number'
      ? product.retailPrice
      : 0;
  const priceTag = price > 0 ? `PKR ${price.toLocaleString()}` : '';

  if (language === 'ur') {
    const customTitleUr = !containsRawWhatsappNoise(product.seo?.titleUr) ? product.seo?.titleUr?.trim() : '';
    const customDescUr = !containsRawWhatsappNoise(product.seo?.descriptionUr) ? product.seo?.descriptionUr?.trim() : '';
    const baseUr = customTitleUr || product.title?.ur?.trim() || product.nameUr?.trim() || facts.cleanTitleEn;
    const title = baseUr.includes('نک زورا') ? baseUr : `${baseUr} | نک زورا`;
    const desc =
      customDescUr ||
      `${baseUr}${facts.primaryFabric ? ` (${facts.primaryFabric})` : ''} نک زورا پاکستان پر ${priceTag ? `${priceTag} میں` : ''} دستیاب ہے۔ ملک بھر میں کیش آن ڈلیوری سہولت۔`;
    return {
      title,
      description: desc,
      keywords: facts.materialSlugs.map((s) => FABRIC_COLLECTION_BY_SLUG.get(s)?.targetKeyword || s),
      cleanTitle: baseUr,
    };
  }

  // Respect clean admin-authored SEO metadata if not noisy/WhatsApp-formatted
  const rawAdminSeoTitle = product.seo?.titleEn?.trim() || product.seoTitle?.trim() || '';
  const rawAdminSeoDesc = product.seo?.descriptionEn?.trim() || product.seoDescription?.trim() || '';

  const hasCleanAdminTitle =
    rawAdminSeoTitle.length >= 10 &&
    !containsRawWhatsappNoise(rawAdminSeoTitle) &&
    rawAdminSeoTitle.toLowerCase() !== (product.nameEn || '').trim().toLowerCase();

  const hasCleanAdminDesc =
    rawAdminSeoDesc.length >= 80 &&
    !containsRawWhatsappNoise(rawAdminSeoDesc) &&
    !rawAdminSeoDesc.endsWith('Emb') &&
    rawAdminSeoDesc !== (product.descriptionEn || '').slice(0, 200);

  const truncateTitleWords = (input: string, maxLen: number): string => {
    if (input.length <= maxLen) return input;
    const sliced = input.slice(0, maxLen);
    const lastSpace = sliced.lastIndexOf(' ');
    const clean = lastSpace >= Math.floor(maxLen * 0.45) ? sliced.slice(0, lastSpace) : sliced;
    return clean.replace(/[\s\-–—(]+$/, '').trim();
  };

  const uniqueRef = product.code?.trim() || product.id.slice(-4).toUpperCase();
  const baseTitle = hasCleanAdminTitle ? rawAdminSeoTitle : facts.cleanTitleEn;
  const maxCoreWithoutSuffix = 62 - ' | NikZorah'.length;
  const candidateCore = truncateTitleWords(baseTitle, maxCoreWithoutSuffix);

  let hasCollision = false;
  if (Array.isArray(allProducts) && allProducts.length > 1) {
    hasCollision = allProducts.some((other) => {
      if (other.id === product.id || !isFabricProduct(other)) return false;
      const otherFacts = extractFabricProductFacts(other);
      if (otherFacts.cleanTitleEn === facts.cleanTitleEn) return true;
      const otherAdmin = other.seo?.titleEn?.trim() || other.seoTitle?.trim() || '';
      const otherHasCleanAdmin =
        otherAdmin.length >= 10 &&
        !containsRawWhatsappNoise(otherAdmin) &&
        otherAdmin.toLowerCase() !== (other.nameEn || '').trim().toLowerCase();
      const otherBase = otherHasCleanAdmin ? otherAdmin : otherFacts.cleanTitleEn;
      return truncateTitleWords(otherBase, maxCoreWithoutSuffix) === candidateCore;
    });
  }

  const suffixText =
    hasCollision && !candidateCore.includes(uniqueRef) ? ` (${uniqueRef})` : '';
  const finalCore = suffixText
    ? `${truncateTitleWords(baseTitle, maxCoreWithoutSuffix - suffixText.length)}${suffixText}`
    : candidateCore;
  const title = finalCore.endsWith('| NikZorah') ? finalCore : `${finalCore} | NikZorah`;

  let description: string;
  if (hasCleanAdminDesc) {
    description = truncateAtWord(rawAdminSeoDesc, 158);
  } else {
    const parts: string[] = [`Shop ${facts.cleanTitleEn}`];
    if (hasCollision && product.id) {
      parts.push(`[${uniqueRef}]`);
    }
    if (priceTag) parts.push(`for ${priceTag}`);
    parts.push('online in Pakistan at NikZorah.');
    const detailBits = [
      facts.shirtFabric ? `Shirt: ${facts.shirtFabric}` : '',
      facts.dupattaFabric ? `Dupatta/Shawl: ${facts.dupattaFabric}` : '',
      facts.trouserFabric ? `Trouser: ${facts.trouserFabric}` : '',
      facts.craftDetails[0] || '',
    ].filter(Boolean);
    if (detailBits.length > 0) {
      parts.push(`${detailBits.slice(0, 2).join(', ')}.`);
    }
    parts.push('Cash on Delivery nationwide.');
    description = truncateAtWord(parts.join(' '), 158);
  }

  const keywords = Array.from(
    new Set(
      [
        'unstitched fabric online Pakistan',
        ...facts.materialSlugs.map((slug) => FABRIC_COLLECTION_BY_SLUG.get(slug)?.targetKeyword || ''),
        facts.primaryFabric ? `${facts.primaryFabric} fabric Pakistan` : '',
        facts.pieceType,
      ].filter(Boolean)
    )
  );

  return {
    title,
    description,
    keywords,
    cleanTitle: facts.cleanTitleEn,
  };
}

export function getFabricsFaqs(
  availableMaterials: ReadonlyArray<{ meta: FabricCollectionMeta; count: number }>,
  language: 'en' | 'ur'
): Array<{ question: string; answer: string }> {
  const matNames = availableMaterials.map((m) => (language === 'ur' ? m.meta.nameUr : m.meta.nameEn));
  const matTextEn =
    matNames.length > 0
      ? matNames.join(', ')
      : 'our currently published seasonal unstitched fabrics';
  const matTextUr =
    matNames.length > 0
      ? matNames.join('، ')
      : 'اس وقت اسٹور میں موجود موسمی ان سٹچڈ فیبرکس';

  if (language === 'ur') {
    return [
      {
        question: 'نک زورا پر اس وقت کون سے ان سٹچڈ فیبرکس دستیاب ہیں؟',
        answer: `اس وقت نک زورا پر ${matTextUr} میں ٹو پیس اور تھری پیس ان سٹچڈ سوٹس دستیاب ہیں۔ ہر پروڈکٹ کے صفحے پر قمیض، دوپٹہ یا شال اور ٹراؤزر کی اصل تفصیلات درج ہوتی ہیں۔`,
      },
      {
        question: 'ٹو پیس اور تھری پیس ان سٹچڈ سوٹ میں کیا شامل ہوتا ہے؟',
        answer:
          'تھری پیس ان سٹچڈ سوٹ میں عام طور پر قمیض، ٹراؤزر اور دوپٹہ یا شال شامل ہوتی ہے، جبکہ ٹو پیس سوٹ میں قمیض اور ٹراؤزر شامل ہوتا ہے۔ درست تفصیل ہر پروڈکٹ کارڈ اور تفصیلی صفحے پر دی گئی ہے۔',
      },
      {
        question: 'پاکستان میں آن لائن ڈلیوری چارجز اور کیش آن ڈلیوری کا طریقہ کار کیا ہے؟',
        answer: `آرڈرز ملک بھر میں ٹی سی ایس کورئیر کے ذریعے بھیجے جاتے ہیں۔ ${FREE_DELIVERY_MIN_TOTAL_UNITS} سے کم مصنوعات پر معیاری ڈلیوری چارجز ${STANDARD_DELIVERY_CHARGE_PKR} روپے ہیں جو آرڈر کی تصدیق کے بعد پیشگی ادا کیے جاتے ہیں، جبکہ ${FREE_DELIVERY_MIN_TOTAL_UNITS} یا زائد مصنوعات پر ڈلیوری بالکل مفت ہے۔ بقیہ رقم پارسل وصول کرتے وقت کیش آن ڈلیوری (COD) ادا کی جاتی ہے۔`,
      },
      {
        question: 'کیا ان سٹچڈ فیبرک کی واپسی یا تبدیلی کی سہولت موجود ہے؟',
        answer: `سلے ہوئے، کٹے ہوئے یا دھوئے ہوئے کپڑے یا محض پسند تبدیل ہونے پر واپسی نہیں ہوتی۔ البتہ خراب، ناقص یا غلط پروڈکٹ موصول ہونے کی صورت میں ڈلیوری کے ${RETURN_COMPLAINT_DEADLINE_HOURS} گھنٹے کے اندر واضح تصاویر یا ویڈیو کے ساتھ ریٹرن پالیسی صفحے پر رپورٹ درج کرائی جا سکتی ہے۔`,
      },
    ];
  }

  return [
    {
      question: 'What types of unstitched fabric are currently available at NikZorah?',
      answer: `NikZorah currently offers unstitched fabric suits in ${matTextEn}, including 2-piece and 3-piece unstitched options. Each product page lists the exact shirt, dupatta or shawl, and trouser fabric details.`,
    },
    {
      question: 'What is included in a 2-piece vs 3-piece unstitched fabric suit?',
      answer:
        'A 3-piece unstitched suit includes the shirt, trouser, and matching dupatta or shawl, while a 2-piece unstitched suit includes coordinated shirt and trouser pieces. Exact components are clearly stated on each product page.',
    },
    {
      question: 'How do I select the right fabric for the season or occasion?',
      answer:
        'Use the material and style filters on our Fabrics page to compare available fabrics, shawl or dupatta types, embroidery details, and PKR prices. Heavy embroidered velvet, khaddar, and dhank suits are suited for cooler weather, while silk and viscose suits offer a lighter formal drape.',
    },
    {
      question: 'How do shipping and Cash on Delivery work across Pakistan?',
      answer: `Orders ship nationwide via TCS Courier (estimated 3–5 working days after dispatch). Standard delivery is PKR ${STANDARD_DELIVERY_CHARGE_PKR} for orders under ${FREE_DELIVERY_MIN_TOTAL_UNITS} items, and orders with ${FREE_DELIVERY_MIN_TOTAL_UNITS} or more total items qualify for Free Delivery (PKR 0). Delivery charges are settled in advance after confirmation, and the remaining product total is paid via Cash on Delivery (COD).`,
    },
    {
      question: 'What is the return policy for unstitched fabrics?',
      answer: `Unstitched fabrics cannot be returned or exchanged for change of mind or after washing, cutting, or tailoring. If you receive a damaged, defective, or incorrect item, report it with photos or video within ${RETURN_COMPLAINT_DEADLINE_HOURS} hours of delivery via our Return Policy page.`,
    },
  ];
}

export function buildAbsoluteAssetUrl(url: string | undefined, origin = CANONICAL_SITE_ORIGIN): string {
  if (!url) return '';
  const trimmed = url.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('https://') || trimmed.startsWith('http://')) {
    return trimmed;
  }
  const cleanOrigin = origin.replace(/\/+$/, '');
  return trimmed.startsWith('/') ? `${cleanOrigin}${trimmed}` : `${cleanOrigin}/${trimmed}`;
}

export function buildFabricProductJsonLd(params: {
  product: FabricProductLike;
  canonicalUrl: string;
  effectivePrice: number;
  seoDescription: string;
  cleanTitle: string;
  reviews?: readonly ReviewDoc[];
  origin?: string;
}): Array<Record<string, unknown>> {
  const { product, canonicalUrl, effectivePrice, seoDescription, cleanTitle, reviews = [], origin = CANONICAL_SITE_ORIGIN } = params;
  const facts = extractFabricProductFacts(product);

  const hasStockCount = typeof product.stockQuantity === 'number';
  const stockCount = hasStockCount ? (product.stockQuantity as number) : 1;
  const availability = product.isPreOrder
    ? 'https://schema.org/PreOrder'
    : hasStockCount && stockCount <= 0
    ? 'https://schema.org/OutOfStock'
    : 'https://schema.org/InStock';

  const imageList = (product.images || [])
    .map((img) => buildAbsoluteAssetUrl(img, origin))
    .filter(Boolean);

  const productSchema: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: cleanTitle,
    description: seoDescription,
    sku: product.code || product.id,
    category: facts.primaryFabric ? `Unstitched Fabrics > ${facts.primaryFabric}` : 'Unstitched Fabrics',
    brand: {
      '@type': 'Brand',
      name: facts.brand || 'NikZorah',
    },
    ...(facts.primaryFabric ? { material: facts.primaryFabric } : {}),
    ...(imageList.length > 0 ? { image: imageList } : {}),
    ...(Array.isArray(product.colors) && product.colors.length > 0
      ? { color: product.colors.join(', ') }
      : {}),
    offers: {
      '@type': 'Offer',
      url: canonicalUrl,
      priceCurrency: 'PKR',
      price: String(Math.max(0, Math.round(effectivePrice))),
      availability,
      itemCondition: 'https://schema.org/NewCondition',
      seller: {
        '@type': 'Organization',
        name: 'NikZorah',
      },
    },
  };

  if (reviews.length > 0) {
    const avg =
      reviews.reduce((sum, r) => sum + Math.max(1, Math.min(5, Number(r.rating || 5))), 0) /
      reviews.length;
    productSchema.aggregateRating = {
      '@type': 'AggregateRating',
      ratingValue: avg.toFixed(1),
      reviewCount: reviews.length,
    };
  }

  const primaryMatSlug = facts.materialSlugs[0];
  const primaryMatMeta = primaryMatSlug ? FABRIC_COLLECTION_BY_SLUG.get(primaryMatSlug) : undefined;
  const breadcrumbItems: Array<Record<string, unknown>> = [
    {
      '@type': 'ListItem',
      position: 1,
      name: 'Home',
      item: `${origin.replace(/\/+$/, '')}/`,
    },
    {
      '@type': 'ListItem',
      position: 2,
      name: 'Fabrics',
      item: `${origin.replace(/\/+$/, '')}/fabrics`,
    },
  ];
  if (primaryMatMeta) {
    breadcrumbItems.push({
      '@type': 'ListItem',
      position: 3,
      name: primaryMatMeta.nameEn,
      item: `${origin.replace(/\/+$/, '')}/fabrics/${encodeURIComponent(primaryMatMeta.slug)}`,
    });
    breadcrumbItems.push({
      '@type': 'ListItem',
      position: 4,
      name: cleanTitle,
      item: canonicalUrl,
    });
  } else {
    breadcrumbItems.push({
      '@type': 'ListItem',
      position: 3,
      name: cleanTitle,
      item: canonicalUrl,
    });
  }

  const breadcrumbSchema: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: breadcrumbItems,
  };

  return [productSchema, breadcrumbSchema];
}

export function buildFabricsCategoryJsonLd(params: {
  canonicalUrl: string;
  title: string;
  description: string;
  collectionName?: string;
  collectionSlug?: string;
  products: readonly FabricProductLike[];
  faqs: ReadonlyArray<{ question: string; answer: string }>;
  origin?: string;
}): Array<Record<string, unknown>> {
  const origin = (params.origin || CANONICAL_SITE_ORIGIN).replace(/\/+$/, '');
  const listElements = params.products.slice(0, 30).map((p, idx) => {
    const facts = extractFabricProductFacts(p);
    return {
      '@type': 'ListItem',
      position: idx + 1,
      url: `${origin}/product/${encodeURIComponent(p.id)}`,
      name: facts.cleanTitleEn,
    };
  });

  const collectionPage: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    name: params.title,
    description: params.description,
    url: params.canonicalUrl,
    mainEntity: {
      '@type': 'ItemList',
      numberOfItems: params.products.length,
      itemListElement: listElements,
    },
  };

  const breadcrumbElements: Array<Record<string, unknown>> = [
    { '@type': 'ListItem', position: 1, name: 'Home', item: `${origin}/` },
    { '@type': 'ListItem', position: 2, name: 'Fabrics', item: `${origin}/fabrics` },
  ];
  if (params.collectionSlug && params.collectionName) {
    breadcrumbElements.push({
      '@type': 'ListItem',
      position: 3,
      name: params.collectionName,
      item: params.canonicalUrl,
    });
  }

  const breadcrumbList: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: breadcrumbElements,
  };

  const schemas: Array<Record<string, unknown>> = [collectionPage, breadcrumbList];

  if (params.faqs.length > 0) {
    schemas.push({
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: params.faqs.map((faq) => ({
        '@type': 'Question',
        name: faq.question,
        acceptedAnswer: {
          '@type': 'Answer',
          text: faq.answer,
        },
      })),
    });
  }

  return schemas;
}
