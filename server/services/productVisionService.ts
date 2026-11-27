import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type {
  AiGeneratedDescriptions,
  AiVisualAnalysisResult,
  ProductImageRole,
} from '../../src/types/nikzorah';

export const IMAGE_ROLES: readonly ProductImageRole[] = [
  'Main Product Image',
  'Front View',
  'Back View',
  'Shirt Details',
  'Embroidery Close-up',
  'Dupatta',
  'Trouser',
  'Model Wearing',
  'Other Images',
] as const;

export interface VisionImageInput {
  index: number;
  dataUrl?: string;
  name?: string;
}

export interface ValidatedVisionImage {
  index: number;
  inlineData: {
    mimeType: string;
    data: string;
  };
}

export interface CategoryHint {
  slug: string;
  nameEn: string;
  subcategories?: string[];
}

export interface ImageOnlyVisionAnalysisOutput {
  visualObservations: AiVisualAnalysisResult;
  imageAssignments: Array<{ index: number; role: ProductImageRole; caption: string }>;
  suggestedTitleEn: string;
  suggestedCategorySlug: string;
  suggestedSubcategorySlug: string;
  suggestedSubcategories: string[];
  suggestedTags: string[];
}

export function createGeminiVisionClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || !apiKey.trim()) return null;
  return new GoogleGenAI({
    apiKey: apiKey.trim(),
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export async function generateContentWithVisionFallback(
  ai: GoogleGenAI,
  params: Parameters<GoogleGenAI['models']['generateContent']>[0]
) {
  try {
    return await ai.models.generateContent(params);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const isTransient = msg.includes('503') || msg.includes('UNAVAILABLE') || msg.includes('429');
    if (isTransient && params.model === 'gemini-4-hydrogen') {
      return await ai.models.generateContent({
        ...params,
        model: 'gemini-3.1-flash-lite',
      });
    }
    throw err;
  }
}

export function parseDataUrlImage(dataUrl: string): { mimeType: string; data: string } | null {
  if (typeof dataUrl !== 'string') return null;
  const match = dataUrl.match(/^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/i);
  if (!match) return null;
  const mimeType = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
  const base64Data = match[2];
  // Cap single inline image base64 payload ~4MB
  if (base64Data.length > 5_500_000) return null;
  return { mimeType, data: base64Data };
}

export function validateVisionImages(rawImages: VisionImageInput[] = []): ValidatedVisionImage[] {
  const validImageParts: ValidatedVisionImage[] = [];
  const capped = rawImages.slice(0, 8);
  for (let i = 0; i < capped.length; i++) {
    const item = capped[i];
    if (item?.dataUrl) {
      const parsed = parseDataUrlImage(item.dataUrl);
      if (parsed) {
        validImageParts.push({
          index: typeof item.index === 'number' ? item.index : i,
          inlineData: parsed,
        });
      }
    }
  }
  return validImageParts;
}

function sanitizeImageAssignments(
  raw: Array<{ index: number; role: string; caption?: string }> | undefined
): Array<{ index: number; role: ProductImageRole; caption: string }> {
  if (!Array.isArray(raw)) return [];
  return raw.map((item) => ({
    index: Number(item.index),
    role: (IMAGE_ROLES as readonly string[]).includes(item.role)
      ? (item.role as ProductImageRole)
      : 'Other Images',
    caption: typeof item.caption === 'string' ? item.caption.slice(0, 140) : '',
  }));
}

/**
 * Vision-only product image analyzer.
 * Strictly identifies visible product traits (style, embroidery, print, silhouette, colors,
 * garment components) WITHOUT making unconfirmed claims about fiber composition or material quality.
 */
export async function analyzeUploadedImagesWithVision(
  ai: GoogleGenAI,
  images: ValidatedVisionImage[],
  availableCategories: CategoryHint[]
): Promise<ImageOnlyVisionAnalysisOutput> {
  const promptText = `You are the NikZorah Fabric visual merchandising inspector.
Analyze ONLY the uploaded product photograph(s) to identify visible garment or timepiece characteristics.

STRICT VISUAL EVIDENCE & MATERIAL HONESTY RULES (NON-NEGOTIABLE):
1. NEVER claim unconfirmed fabric names or material quality solely from a photo:
   - Do NOT state that a garment is "100% Pure Silk", "Velvet Micro 9000", "Swiss Voile Lawn", "Khaddar", "Cotton", "Chiffon", or "Linen", and do NOT claim GSM, thread count, or "premium/luxury/high-grade material quality" from pixels alone.
   - Instead, in visualObservations.visibleFabricAppearance, describe ONLY visible surface texture, sheen, drape, opacity, or weave appearance cautiously (e.g., "Matte textured surface with medium drape — exact fabric type requires supplier confirmation").
   - Always include direct confirmation questions in visualObservations.unconfirmedQuestions asking the administrator to confirm exact fabric composition, piece count, and quality specs.
2. IDENTIFY VISIBLE CHARACTERISTICS ACCURATELY:
   - clothingType (e.g., "Appears to be 3-Piece Suit Presentation", "Unstitched Fabric Set", "Single Shirt", "Wristwatch", or "Unknown")
   - colors (dominant & accent hues visible)
   - visibleEmbroidery (neckline/border/motif/sequin/tilla/threadwork appearance, or "None visible")
   - printedPatterns (floral/geometric/digital print style, or "None visible")
   - designStyle (e.g., "Festive Embroidered", "Classic Everyday Print", "Formal Shawl Style", "Minimalist Watch")
   - neckDesign, sleeveDesign, dupattaAppearance, trouserAppearance, presentationStyle ("Model Shoot", "Flat Lay", "Folded Pack", "Close-up")
   - Mark any unseen garment part as "Not visible in uploaded images" or "Unknown".
3. IMAGE ROLE ASSIGNMENT:
   - Assign each uploaded image index (${images.map((p) => p.index).join(', ')}) exactly one role from:
     "Main Product Image", "Front View", "Back View", "Shirt Details", "Embroidery Close-up", "Dupatta", "Trouser", "Model Wearing", "Other Images".
4. CATEGORY & TAG SUGGESTIONS:
   - Pick the closest categorySlug from availableCategories: ${JSON.stringify(availableCategories)}.
   - Provide descriptive non-material-guaranteed suggestedTitleEn (do not assert unconfirmed fabric materials in title unless clearly labeled as e.g. "Embroidered Suit") and suggestedTags based on visible style.
`;

  const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [
    { text: promptText },
  ];
  for (const img of images) {
    parts.push({ text: `Uploaded Image Index ${img.index}:` });
    parts.push({ inlineData: img.inlineData });
  }

  const response = await generateContentWithVisionFallback(ai, {
    model: 'gemini-4-hydrogen',
    contents: [{ role: 'user', parts }],
    config: {
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          visualObservations: {
            type: Type.OBJECT,
            properties: {
              clothingType: { type: Type.STRING },
              visibleFabricAppearance: { type: Type.STRING },
              colors: { type: Type.ARRAY, items: { type: Type.STRING } },
              visibleEmbroidery: { type: Type.STRING },
              printedPatterns: { type: Type.STRING },
              designStyle: { type: Type.STRING },
              neckDesign: { type: Type.STRING },
              sleeveDesign: { type: Type.STRING },
              dupattaAppearance: { type: Type.STRING },
              trouserAppearance: { type: Type.STRING },
              presentationStyle: { type: Type.STRING },
              unconfirmedQuestions: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
            required: [
              'clothingType',
              'visibleFabricAppearance',
              'colors',
              'visibleEmbroidery',
              'printedPatterns',
              'designStyle',
              'neckDesign',
              'sleeveDesign',
              'dupattaAppearance',
              'trouserAppearance',
              'presentationStyle',
              'unconfirmedQuestions',
            ],
          },
          imageAssignments: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                index: { type: Type.INTEGER },
                role: { type: Type.STRING },
                caption: { type: Type.STRING },
              },
              required: ['index', 'role', 'caption'],
            },
          },
          suggestedTitleEn: { type: Type.STRING },
          suggestedCategorySlug: { type: Type.STRING },
          suggestedSubcategorySlug: { type: Type.STRING },
          suggestedSubcategories: { type: Type.ARRAY, items: { type: Type.STRING } },
          suggestedTags: { type: Type.ARRAY, items: { type: Type.STRING } },
        },
        required: [
          'visualObservations',
          'imageAssignments',
          'suggestedTitleEn',
          'suggestedCategorySlug',
          'suggestedSubcategorySlug',
          'suggestedSubcategories',
          'suggestedTags',
        ],
      },
    },
  });

  const parsed = JSON.parse(response.text || '{}') as ImageOnlyVisionAnalysisOutput;
  return {
    visualObservations: parsed.visualObservations,
    imageAssignments: sanitizeImageAssignments(parsed.imageAssignments),
    suggestedTitleEn: parsed.suggestedTitleEn || '',
    suggestedCategorySlug: parsed.suggestedCategorySlug || 'fabrics',
    suggestedSubcategorySlug: parsed.suggestedSubcategorySlug || '',
    suggestedSubcategories: Array.isArray(parsed.suggestedSubcategories)
      ? parsed.suggestedSubcategories
      : [],
    suggestedTags: Array.isArray(parsed.suggestedTags) ? parsed.suggestedTags : [],
  };
}

/**
 * Combined Vision + Supplier Text Product Analyzer.
 * Separates visually observed impressions from supplier-confirmed specifications.
 */
export async function analyzeProductImagesAndSupplierText(
  ai: GoogleGenAI,
  params: {
    supplierDetails: string;
    images: ValidatedVisionImage[];
    availableCategories: CategoryHint[];
  }
) {
  const { supplierDetails, images, availableCategories } = params;

  const promptText = `You are the senior merchandising & catalog AI specialist for NikZorah Fabric, a luxury Pakistani fashion, unstitched fabrics, and curated timepiece store.

Analyze the supplied product inputs carefully and return structured JSON matching the schema.

CRITICAL GROUNDING & ACCURACY RULES (NON-NEGOTIABLE):
1. STRICT SEPARATION OF VISUAL OBSERVATION VS SUPPLIER-CONFIRMED SPECS:
   - You MUST distinguish what is visually observed in the images vs what is explicitly confirmed in the Supplier Details text.
   - NEVER claim a fabric material or material quality (such as "Velvet", "Khaddar", "Lawn", "Cotton", "Linen", "Chiffon", "Organza", "Silk", GSM, or "pure/high-grade quality") solely from an image unless that exact detail is confirmed in the Supplier Details text.
   - If Supplier Details does NOT confirm a fabric material or quality, leave confirmed fabric fields empty ("") or mark as "Unknown (awaiting supplier confirmation)", describe only surface texture cautiously in visualObservations.visibleFabricAppearance, and add clear questions inside visualObservations.unconfirmedQuestions.
   - If a visual feature cannot be identified confidently from photos, write "Unknown".
2. NEVER INVENT COMMERCIAL DATA OR MEASUREMENTS:
   - NEVER generate fake prices (retailPrice, wholesalePrice, resellerPrice, discountPrice), stock quantities, or fabric measurements if they are NOT explicitly written in the Supplier Details.
   - Leave missing prices / stockQuantity as null (or omit) and missing text specs as "".
3. PRESERVE ALL SUPPLIER FACTS:
   - Fix spelling typos and elevate presentation without altering or removing any supplier specifications (piece count, fabric names, collection names, embroidery notes, etc.).
4. SMART CATEGORY DETECTION:
   - Pick the best matching categorySlug from availableCategories (${JSON.stringify(availableCategories)}) — typically "fabrics" or "watches", or another active category slug if provided.
   - Populate subcategorySuggestions with relevant NikZorah descriptors (e.g. "2 Piece", "3 Piece", "Unstitched Suits", "Khaddar", "Lawn", "Velvet", "Cotton", "Linen", "Chiffon", "Embroidered", "Digital Printed", "Winter Collection", "Summer Collection", "Luxury Collection", or watch subcategories).
5. BILINGUAL LUXURY DESCRIPTIONS (EN + اردو):
   - shortEn & shortUr: crisp 1-2 sentence luxury product intro.
   - fullEn & fullUr: detailed, structured presentation covering ONLY confirmed specifications and clearly observed styling.
   - marketingEn & marketingUr: engaging promotional copy with NikZorah brand voice for social/catalog cards.
   - Use authentic Pakistani fashion terms in Urdu (e.g. نفیس کڑھائی، قمیض، دوپٹہ، ٹراؤزر، ان سٹچڈ سوٹ) while keeping factual details intact.
6. SMART IMAGE ORGANIZATION:
   - For every image index provided (${images.map((p) => p.index).join(', ') || 'none'}), assign exactly one role from:
     "Main Product Image", "Front View", "Back View", "Shirt Details", "Embroidery Close-up", "Dupatta", "Trouser", "Model Wearing", "Other Images".
   - Pick the clearest hero image as "Main Product Image".

SUPPLIER DETAILS TEXT:
${supplierDetails || '(None provided — analyze uploaded images visually only, mark unconfirmed specs as Unknown or empty.)'}
`;

  const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [
    { text: promptText },
  ];

  for (const img of images) {
    parts.push({ text: `Uploaded Image Index ${img.index}:` });
    parts.push({ inlineData: img.inlineData });
  }

  const response = await generateContentWithVisionFallback(ai, {
    model: 'gemini-4-hydrogen',
    contents: [{ role: 'user', parts }],
    config: {
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          visualObservations: {
            type: Type.OBJECT,
            properties: {
              clothingType: { type: Type.STRING },
              visibleFabricAppearance: { type: Type.STRING },
              colors: { type: Type.ARRAY, items: { type: Type.STRING } },
              visibleEmbroidery: { type: Type.STRING },
              printedPatterns: { type: Type.STRING },
              designStyle: { type: Type.STRING },
              neckDesign: { type: Type.STRING },
              sleeveDesign: { type: Type.STRING },
              dupattaAppearance: { type: Type.STRING },
              trouserAppearance: { type: Type.STRING },
              presentationStyle: { type: Type.STRING },
              unconfirmedQuestions: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
            required: [
              'clothingType',
              'visibleFabricAppearance',
              'colors',
              'visibleEmbroidery',
              'printedPatterns',
              'designStyle',
              'neckDesign',
              'sleeveDesign',
              'dupattaAppearance',
              'trouserAppearance',
              'presentationStyle',
              'unconfirmedQuestions',
            ],
          },
          extractedFields: {
            type: Type.OBJECT,
            properties: {
              titleEn: { type: Type.STRING },
              titleUr: { type: Type.STRING },
              brand: { type: Type.STRING },
              collectionName: { type: Type.STRING },
              season: { type: Type.STRING },
              categorySlug: { type: Type.STRING },
              subcategorySlug: { type: Type.STRING },
              subcategorySuggestions: { type: Type.ARRAY, items: { type: Type.STRING } },
              productType: { type: Type.STRING },
              pieceType: { type: Type.STRING },
              sku: { type: Type.STRING },
              tags: { type: Type.ARRAY, items: { type: Type.STRING } },
              colors: { type: Type.ARRAY, items: { type: Type.STRING } },
              shirtFabric: { type: Type.STRING },
              dupattaFabric: { type: Type.STRING },
              trouserFabric: { type: Type.STRING },
              fabric: { type: Type.STRING },
              fabricQuality: { type: Type.STRING },
              fabricDetails: { type: Type.STRING },
              fabricMeasurements: { type: Type.STRING },
              neckDesign: { type: Type.STRING },
              embroideryDetails: { type: Type.STRING },
              sleevesDetails: { type: Type.STRING },
              frontDesign: { type: Type.STRING },
              backDesign: { type: Type.STRING },
              dupattaDesign: { type: Type.STRING },
              trouserDesign: { type: Type.STRING },
              components: { type: Type.STRING },
              careInstructions: { type: Type.STRING },
              wholesalePrice: { type: Type.NUMBER, nullable: true },
              retailPrice: { type: Type.NUMBER, nullable: true },
              resellerPrice: { type: Type.NUMBER, nullable: true },
              discountPrice: { type: Type.NUMBER, nullable: true },
              stockQuantity: { type: Type.NUMBER, nullable: true },
            },
            required: [
              'titleEn',
              'titleUr',
              'brand',
              'collectionName',
              'season',
              'categorySlug',
              'subcategorySlug',
              'subcategorySuggestions',
              'productType',
              'pieceType',
              'sku',
              'tags',
              'colors',
              'shirtFabric',
              'dupattaFabric',
              'trouserFabric',
              'fabric',
              'fabricQuality',
              'fabricDetails',
              'fabricMeasurements',
              'neckDesign',
              'embroideryDetails',
              'sleevesDetails',
              'frontDesign',
              'backDesign',
              'dupattaDesign',
              'trouserDesign',
              'components',
              'careInstructions',
            ],
          },
          descriptions: {
            type: Type.OBJECT,
            properties: {
              shortEn: { type: Type.STRING },
              shortUr: { type: Type.STRING },
              fullEn: { type: Type.STRING },
              fullUr: { type: Type.STRING },
              marketingEn: { type: Type.STRING },
              marketingUr: { type: Type.STRING },
            },
            required: ['shortEn', 'shortUr', 'fullEn', 'fullUr', 'marketingEn', 'marketingUr'],
          },
          imageAssignments: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                index: { type: Type.INTEGER },
                role: { type: Type.STRING },
                caption: { type: Type.STRING },
              },
              required: ['index', 'role', 'caption'],
            },
          },
        },
        required: ['visualObservations', 'extractedFields', 'descriptions', 'imageAssignments'],
      },
    },
  });

  const parsed = JSON.parse(response.text || '{}') as {
    visualObservations?: AiVisualAnalysisResult;
    extractedFields?: Record<string, unknown>;
    descriptions?: AiGeneratedDescriptions;
    imageAssignments?: Array<{ index: number; role: string; caption?: string }>;
  };

  return {
    visualObservations: parsed.visualObservations,
    extractedFields: parsed.extractedFields,
    descriptions: parsed.descriptions,
    imageAssignments: sanitizeImageAssignments(parsed.imageAssignments),
  };
}

export async function editProductWithAiInstruction(
  ai: GoogleGenAI,
  params: {
    command: string;
    productDraft: Record<string, unknown>;
    originalSupplierDetails: string;
  }
) {
  const prompt = `You are the NikZorah Fabric AI Product Editor.
Execute the administrator's editing command on the provided product data.

STRICT RULES:
1. Preserve ALL original factual product specifications, fabrics, prices, and details. Never invent unstated fabrics, material quality, prices, stock, or measurements.
2. Only modify the fields relevant to the requested command; return updated values cleanly and omit or leave unchanged any unrelated fields.
3. Maintain the refined Pakistani luxury retail tone of NikZorah Fabric.

Admin Command: "${params.command}"

Original Supplier Details (for factual verification):
${params.originalSupplierDetails.slice(0, 4000)}

Current Product Record:
${JSON.stringify(params.productDraft || {})}
`;

  const response = await generateContentWithVisionFallback(ai, {
    model: 'gemini-4-hydrogen',
    contents: prompt,
    config: {
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          summaryNote: { type: Type.STRING },
          nameEn: { type: Type.STRING, nullable: true },
          nameUr: { type: Type.STRING, nullable: true },
          shortDescriptionEn: { type: Type.STRING, nullable: true },
          shortDescriptionUr: { type: Type.STRING, nullable: true },
          descriptionEn: { type: Type.STRING, nullable: true },
          descriptionUr: { type: Type.STRING, nullable: true },
          marketingDescriptionEn: { type: Type.STRING, nullable: true },
          marketingDescriptionUr: { type: Type.STRING, nullable: true },
          shirtFabric: { type: Type.STRING, nullable: true },
          dupattaFabric: { type: Type.STRING, nullable: true },
          trouserFabric: { type: Type.STRING, nullable: true },
          fabric: { type: Type.STRING, nullable: true },
          fabricQuality: { type: Type.STRING, nullable: true },
          fabricDetails: { type: Type.STRING, nullable: true },
          fabricMeasurements: { type: Type.STRING, nullable: true },
          tags: { type: Type.ARRAY, items: { type: Type.STRING }, nullable: true },
        },
        required: ['summaryNote'],
      },
    },
  });

  return JSON.parse(response.text || '{}') as Record<string, unknown>;
}

export async function regenerateBilingualDescriptions(
  ai: GoogleGenAI,
  params: {
    productDraft: Record<string, unknown>;
    originalSupplierDetails: string;
  }
) {
  const prompt = `You are the NikZorah Fabric copywriter.
Regenerate three polished, luxury bilingual descriptions (English + Urdu اردو) strictly based on these confirmed product specifications. Never invent prices, stock, measurements, or unconfirmed fabrics/material quality.

Confirmed Product Data:
${JSON.stringify(params.productDraft || {})}

Original Supplier Details:
${params.originalSupplierDetails.slice(0, 3000)}
`;

  const response = await generateContentWithVisionFallback(ai, {
    model: 'gemini-4-hydrogen',
    contents: prompt,
    config: {
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          shortEn: { type: Type.STRING },
          shortUr: { type: Type.STRING },
          fullEn: { type: Type.STRING },
          fullUr: { type: Type.STRING },
          marketingEn: { type: Type.STRING },
          marketingUr: { type: Type.STRING },
        },
        required: ['shortEn', 'shortUr', 'fullEn', 'fullUr', 'marketingEn', 'marketingUr'],
      },
    },
  });

  return JSON.parse(response.text || '{}') as AiGeneratedDescriptions;
}
