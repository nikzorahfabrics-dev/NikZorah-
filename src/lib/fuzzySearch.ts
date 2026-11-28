import type { ProductDoc } from '../types/nikzorah';

export interface FuzzyMatchResult {
  product: ProductDoc;
  score: number;
  matchedField: string;
}

function normalize(text: string | undefined | null): string {
  if (!text) return '';
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function levenshteinBounded(a: string, b: string, maxDist = 2): number {
  const lenA = a.length;
  const lenB = b.length;
  if (Math.abs(lenA - lenB) > maxDist) return maxDist + 1;
  if (lenA === 0) return lenB;
  if (lenB === 0) return lenA;

  let prev = new Array<number>(lenB + 1);
  let curr = new Array<number>(lenB + 1);
  for (let j = 0; j <= lenB; j++) prev[j] = j;

  for (let i = 1; i <= lenA; i++) {
    curr[0] = i;
    let rowMin = curr[0];
    for (let j = 1; j <= lenB; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      if (curr[j] < rowMin) rowMin = curr[j];
    }
    if (rowMin > maxDist) return maxDist + 1;
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[lenB];
}

function orderedSubsequenceScore(query: string, target: string): number {
  if (!query || !target || query.length < 2) return 0;
  let qi = 0;
  let consecutive = 0;
  let maxConsecutive = 0;
  for (let ti = 0; ti < target.length && qi < query.length; ti++) {
    if (target[ti] === query[qi]) {
      qi++;
      consecutive++;
      if (consecutive > maxConsecutive) maxConsecutive = consecutive;
    } else {
      consecutive = 0;
    }
  }
  if (qi < query.length) return 0;
  const compactness = query.length / target.length;
  return 28 + maxConsecutive * 4 + compactness * 20;
}

function scoreTokenAgainstField(token: string, fieldValue: string): number {
  if (!token || !fieldValue) return 0;
  if (fieldValue === token) return 120;
  if (fieldValue.startsWith(token)) return 100;

  const words = fieldValue.split(/[\s\-_/]+/).filter(Boolean);
  for (const w of words) {
    if (w === token) return 105;
    if (w.startsWith(token)) return 88;
  }

  if (fieldValue.includes(token)) {
    return 74;
  }

  // Typo tolerance with bounded Levenshtein on individual words
  const maxDist = token.length >= 6 ? 2 : token.length >= 3 ? 1 : 0;
  if (maxDist > 0) {
    let bestWordScore = 0;
    for (const w of words) {
      if (w.length < 2) continue;
      // Compare against whole word or prefix slice of same length for partial typing
      const distWhole = levenshteinBounded(token, w, maxDist);
      if (distWhole <= maxDist) {
        const s = 66 - distWhole * 16;
        if (s > bestWordScore) bestWordScore = s;
      }
      if (w.length > token.length) {
        const prefixSlice = w.slice(0, token.length);
        const distPrefix = levenshteinBounded(token, prefixSlice, maxDist);
        if (distPrefix <= maxDist) {
          const s = 60 - distPrefix * 16;
          if (s > bestWordScore) bestWordScore = s;
        }
      }
    }
    if (bestWordScore > 0) return bestWordScore;
  }

  return orderedSubsequenceScore(token, fieldValue);
}

export function fuzzySearchProducts(
  products: ProductDoc[],
  rawQuery: string,
  limitResults = 24
): FuzzyMatchResult[] {
  const q = normalize(rawQuery);
  if (!q) return [];

  const tokens = q.split(/\s+/).filter(Boolean);
  const results: FuzzyMatchResult[] = [];

  for (const product of products) {
    const weightedFields: Array<{ label: string; value: string; weight: number }> = [
      { label: 'SKU', value: normalize(product.code), weight: 1.35 },
      { label: 'Title', value: normalize(product.title?.en || product.nameEn), weight: 1.3 },
      { label: 'Urdu Title', value: normalize(product.title?.ur || product.nameUr), weight: 1.25 },
      { label: 'Brand', value: normalize(product.brand || product.watchBrand), weight: 1.15 },
      { label: 'Collection', value: normalize(product.collectionName || product.collectionSlug), weight: 1.05 },
      { label: 'Fabric', value: normalize([product.fabric, product.shirtFabric, product.dupattaFabric].filter(Boolean).join(' ')), weight: 1.05 },
      { label: 'Category', value: normalize([product.categorySlug, product.subcategorySlug, product.productType].filter(Boolean).join(' ')), weight: 0.95 },
      { label: 'Tags', value: normalize((product.tags || []).join(' ')), weight: 0.95 },
      { label: 'Colors', value: normalize((product.colors || []).join(' ')), weight: 0.85 },
      { label: 'Details', value: normalize([product.embroidery, product.embroideryDetails, product.neckDesign, product.pieceType].filter(Boolean).join(' ')), weight: 0.75 },
    ].filter((f) => f.value.length > 0);

    let totalScore = 0;
    let bestFieldLabel = 'Catalog';
    let bestFieldScore = 0;
    let matchedTokens = 0;

    for (const token of tokens) {
      let tokenBest = 0;
      let tokenField = '';
      for (const f of weightedFields) {
        const s = scoreTokenAgainstField(token, f.value) * f.weight;
        if (s > tokenBest) {
          tokenBest = s;
          tokenField = f.label;
        }
      }
      if (tokenBest >= 28) {
        matchedTokens++;
        totalScore += tokenBest;
        if (tokenBest > bestFieldScore) {
          bestFieldScore = tokenBest;
          bestFieldLabel = tokenField;
        }
      }
    }

    // Require all tokens to loosely match for multi-word queries, or single token >= 32
    const minTokensRequired = tokens.length <= 1 ? 1 : Math.ceil(tokens.length * 0.7);
    if (matchedTokens >= minTokensRequired && totalScore >= 32) {
      // Multi-token full phrase bonus
      if (tokens.length > 1) {
        for (const f of weightedFields) {
          if (f.value.includes(q)) {
            totalScore += 45 * f.weight;
          }
        }
      }
      if (product.featured) totalScore += 4;
      results.push({
        product,
        score: totalScore,
        matchedField: bestFieldLabel,
      });
    }
  }

  results.sort((a, b) => b.score - a.score);
  return results.slice(0, limitResults);
}
