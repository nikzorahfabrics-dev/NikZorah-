import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  Plus,
  X,
  Send,
  Mic,
  MicOff,
  Volume2,
  VolumeX,
  Headphones,
  MessageCircle,
  ExternalLink,
  SlidersHorizontal,
  Image as ImageIcon,
  Upload,
  Camera,
  RefreshCw,
  AlertCircle,
  RotateCcw,
  Check,
  Sparkles,
} from 'lucide-react';
import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import { useApp } from '../contexts/AppContext';
import { db } from '../lib/firebase';
import { apiFetch } from '../lib/apiClient';
import { SafeImage } from './SafeImage';
import { DEFAULT_BRAND_LOGO_URL } from './BrandLogo';
import { buildWhatsAppUrl, OFFICIAL_WHATSAPP_DISPLAY } from './WhatsAppButton';
import { getLocalizedProductTitle, getProductCardThumbUrl } from '../lib/i18nHelpers';
import type { ProductDoc } from '../types/nikzorah';

export const MAX_ASSISTANT_IMAGES = 5;
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const LEGACY_BADGE_URL = '/assets/aistudio/NikZorah_Luxury_E-Commerce_Badge_532064a8.png';
const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/avif']);
const ALLOWED_EXTENSION_RE = /\.(jpe?g|png|webp|avif)$/i;

interface ChatAttachmentThumb {
  id: string;
  fileName: string;
  displayUrl: string;
}

interface ChatMessage {
  role: 'user' | 'model';
  text: string;
  attachments?: ChatAttachmentThumb[];
  matchedProducts?: ProductDoc[];
}

interface DraftAttachment {
  id: string;
  fingerprint: string;
  file: File;
  fileName: string;
  previewUrl: string;
  status: 'preparing' | 'uploading' | 'ready' | 'error';
  progress: number;
  uploadedUrl?: string;
  base64Data?: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  error?: string;
}

function serializeProductForAi(p: ProductDoc) {
  return {
    id: p.id,
    code: p.code,
    nameEn: p.nameEn,
    nameUr: p.nameUr,
    brand: p.brand || p.watchBrand,
    collectionName: p.collectionName,
    collectionSlug: p.collectionSlug,
    categorySlug: p.categorySlug,
    subcategorySlug: p.subcategorySlug,
    pieceType: p.pieceType,
    season: p.season,
    fabric: p.fabric,
    shirtFabric: p.shirtFabric,
    dupattaFabric: p.dupattaFabric,
    trouserFabric: p.trouserFabric,
    fabricQuality: p.fabricQuality,
    fabricDetails: p.fabricDetails,
    fabricMeasurements: p.fabricMeasurements,
    embroidery: p.embroidery,
    neckDesign: p.neckDesign,
    embroideryDetails: p.embroideryDetails,
    sleevesDetails: p.sleevesDetails,
    frontDesign: p.frontDesign,
    backDesign: p.backDesign,
    dupattaDesign: p.dupattaDesign,
    trouserDesign: p.trouserDesign,
    colors: p.colors,
    variants: p.variants,
    components: p.components,
    careInstructions: p.careInstructions,
    shortDescriptionEn: p.shortDescriptionEn,
    descriptionEn: p.descriptionEn?.slice(0, 350),
    watchBrand: p.watchBrand,
    watchGender: p.watchGender,
    strapMaterial: p.strapMaterial,
    movementType: p.movementType,
    retailPrice: p.retailPrice,
    salePrice: p.salePrice,
    stockQuantity: p.stockQuantity,
    isPreOrder: p.isPreOrder,
    expectedAvailability: p.expectedAvailability,
  };
}

function isSupportedImageFile(file: File): boolean {
  const mime = (file.type || '').toLowerCase();
  if (mime && ALLOWED_MIME_TYPES.has(mime)) return true;
  if (!mime && ALLOWED_EXTENSION_RE.test(file.name || '')) return true;
  return false;
}

function fileFingerprint(file: File): string {
  return `${file.name}:${file.size}:${file.lastModified}`;
}

async function optimizeImageForAssistant(
  file: File
): Promise<{ base64Data: string; mimeType: 'image/jpeg' | 'image/png' | 'image/webp'; blob: Blob }> {
  const objectUrl = URL.createObjectURL(file);
  let bitmap: ImageBitmap | null = null;
  try {
    if (typeof createImageBitmap === 'function') {
      try {
        bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      } catch {
        bitmap = null;
      }
    }

    let source: CanvasImageSource;
    let natWidth = 1;
    let natHeight = 1;

    if (bitmap) {
      source = bitmap;
      natWidth = bitmap.width || 1;
      natHeight = bitmap.height || 1;
    } else {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Unable to read image pixels. Please pick another file.'));
        el.src = objectUrl;
      });
      source = img;
      natWidth = img.naturalWidth || 1;
      natHeight = img.naturalHeight || 1;
    }

    const maxEdge = 1200;
    const scale = Math.min(1, maxEdge / Math.max(natWidth, natHeight));
    const width = Math.max(1, Math.round(natWidth * scale));
    const height = Math.max(1, Math.round(natHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Image canvas is unavailable in this browser.');
    }

    ctx.drawImage(source, 0, 0, width, height);

    const outMime: 'image/jpeg' | 'image/png' | 'image/webp' = 'image/webp';

    let blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), outMime, 0.82)
    );
    let finalMime: 'image/jpeg' | 'image/png' | 'image/webp' = outMime;
    if (!blob || blob.size === 0) {
      finalMime = 'image/jpeg';
      blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (b) => {
            if (b && b.size > 0) resolve(b);
            else reject(new Error('Image compression failed.'));
          },
          'image/jpeg',
          0.82
        );
      });
    }

    const base64Data = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        const res = String(reader.result || '');
        const idx = res.indexOf(',');
        resolve(idx >= 0 ? res.slice(idx + 1) : res);
      };
      reader.onerror = () => reject(new Error('Failed to encode compressed image.'));
      reader.readAsDataURL(blob);
    });

    return { base64Data, mimeType: finalMime, blob };
  } finally {
    if (bitmap) bitmap.close();
    URL.revokeObjectURL(objectUrl);
  }
}

function uploadAttachmentWithProgress(
  blob: Blob,
  fileName: string,
  mimeType: string,
  onProgress: (pct: number) => void,
  registerXhr: (xhr: XMLHttpRequest) => void
): Promise<{ url: string }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    registerXhr(xhr);
    xhr.open('POST', '/api/ai/assistant/upload-image', true);
    xhr.timeout = 45000;

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) {
        const pct = Math.min(98, Math.max(8, Math.round((event.loaded / event.total) * 100)));
        onProgress(pct);
      }
    };

    xhr.onload = () => {
      let parsed: Record<string, any> = {};
      try {
        parsed = JSON.parse(xhr.responseText || '{}') as Record<string, any>;
      } catch {
        reject(new Error(`Invalid JSON response (HTTP ${xhr.status}).`));
        return;
      }

      if (xhr.status >= 200 && xhr.status < 300 && parsed.success) {
        const url = String(parsed.data?.url || '');
        onProgress(100);
        resolve({ url });
        return;
      }

      reject(new Error(String(parsed.error || parsed.message || `Upload failed (HTTP ${xhr.status}).`)));
    };

    xhr.onerror = () => reject(new Error('Network error while uploading image.'));
    xhr.ontimeout = () => reject(new Error('Image upload timed out. Please retry.'));
    xhr.onabort = () => reject(new Error('Upload cancelled.'));

    const form = new FormData();
    const safeName = /\.(jpe?g|png|webp)$/i.test(fileName) ? fileName : `${fileName || 'photo'}.jpg`;
    form.append('file', blob, safeName);
    xhr.send(form);
  });
}

export const AiAssistantWidget: React.FC = () => {
  const {
    aiOpen,
    setAiOpen,
    aiPromptPreset,
    products,
    knowledgeBase,
    user,
    language,
    publicSettings,
  } = useApp();

  const location = useLocation();

  const currentProduct = useMemo(() => {
    const match = location.pathname.match(/^\/product\/([^/]+)/);
    if (!match) return null;
    const slugOrId = decodeURIComponent(match[1]);
    return (
      products.find(
        (p) => p.id === slugOrId || (p.code || '').toLowerCase() === slugOrId.toLowerCase()
      ) || null
    );
  }, [location.pathname, products]);

  const savedLogo = (publicSettings.logoUrl || '').trim();
  const officialLogoSrc =
    savedLogo && savedLogo !== LEGACY_BADGE_URL ? savedLogo : DEFAULT_BRAND_LOGO_URL;
  const [logoLoadFailed, setLogoLoadFailed] = useState(false);

  useEffect(() => {
    setLogoLoadFailed(false);
  }, [officialLogoSrc]);

  const [assistantLang, setAssistantLang] = useState<'en' | 'ur' | 'roman-ur'>(
    language === 'ur' ? 'ur' : 'en'
  );
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      role: 'model',
      text:
        language === 'ur'
          ? 'السلام علیکم! نک زورا پر خوش آمدید۔ آپ کسی بھی سوٹ یا گھڑی کے کپڑے، کڑھائی، رنگ، قیمت، اسٹاک یا تصویر بھیج کر ملتی جلتی مصنوعات کے بارے میں پوچھ سکتے ہیں۔'
          : 'Assalam-o-Alaikum! Welcome to NikZorah. Ask me in English, Roman Urdu, or اردو — or attach a suit/watch photo to check fabric style, embroidery, colors & similar items!',
    },
  ]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [listening, setListening] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [ttsEnabled, setTtsEnabled] = useState(false);

  // Header settings menu (houses Language Switcher, Support, WhatsApp)
  const [settingsOpen, setSettingsOpen] = useState(false);

  // Attachment (+) menu & draft attachment queue
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  const [attachments, setAttachments] = useState<DraftAttachment[]>([]);
  const [attachmentNotice, setAttachmentNotice] = useState<string | null>(null);
  const [replaceTargetId, setReplaceTargetId] = useState<string | null>(null);

  const recognitionRef = useRef<any>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const activeAudioRef = useRef<HTMLAudioElement | null>(null);
  const activeXhrsRef = useRef<Map<string, XMLHttpRequest>>(new Map());
  const attachmentsRef = useRef<DraftAttachment[]>([]);
  const endRef = useRef<HTMLDivElement>(null);

  const galleryInputRef = useRef<HTMLInputElement>(null);
  const deviceInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const replaceInputRef = useRef<HTMLInputElement>(null);
  const settingsContainerRef = useRef<HTMLDivElement>(null);
  const attachMenuContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    attachmentsRef.current = attachments;
  }, [attachments]);

  // Revoke any remaining preview URLs and abort active uploads on unmount
  useEffect(() => {
    return () => {
      activeXhrsRef.current.forEach((xhr) => xhr.abort());
      activeXhrsRef.current.clear();
      attachmentsRef.current.forEach((att) => {
        if (att.previewUrl.startsWith('blob:')) {
          URL.revokeObjectURL(att.previewUrl);
        }
      });
    };
  }, []);

  // Close menus on outside click or Escape
  useEffect(() => {
    if (!settingsOpen && !attachMenuOpen) return;
    const handlePointerDown = (ev: MouseEvent | TouchEvent) => {
      const target = ev.target as Node | null;
      if (settingsOpen && settingsContainerRef.current && target && !settingsContainerRef.current.contains(target)) {
        setSettingsOpen(false);
      }
      if (attachMenuOpen && attachMenuContainerRef.current && target && !attachMenuContainerRef.current.contains(target)) {
        setAttachMenuOpen(false);
      }
    };
    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        setSettingsOpen(false);
        setAttachMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [settingsOpen, attachMenuOpen]);

  const speechSupported =
    typeof window !== 'undefined' &&
    Boolean((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);
  const mediaRecorderSupported =
    typeof window !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    typeof navigator.mediaDevices?.getUserMedia === 'function' &&
    typeof MediaRecorder !== 'undefined';
  const ttsSupported = typeof window !== 'undefined';

  useEffect(() => {
    setAssistantLang(language === 'ur' ? 'ur' : 'en');
  }, [language]);

  useEffect(() => {
    if (aiPromptPreset && aiOpen) {
      setInput(aiPromptPreset);
    }
  }, [aiPromptPreset, aiOpen]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, aiOpen, attachments.length]);

  const quickPrompts = useMemo(() => {
    const isUr = assistantLang === 'ur' || language === 'ur';
    if (currentProduct) {
      const prodTitle = getLocalizedProductTitle(currentProduct, language);
      if (isUr) {
        return [
          `${prodTitle} کے کپڑے اور کڑھائی کی مکمل تفصیل بتائیں`,
          `اس پروڈکٹ کے شپنگ چارجز، ڈلیوری کا وقت اور کیش آن ڈلیوری اصول کیا ہیں؟`,
          `میرے حالیہ آرڈر کا اسٹیٹس چیک کریں`,
        ];
      }
      return [
        `Tell me complete fabric & embroidery details of ${currentProduct.nameEn}`,
        `What is the shipping fee, delivery time, and COD rule for this item?`,
        `Check my recent order status`,
      ];
    }
    if (isUr) {
      return [
        'شپنگ چارجز اور ڈلیوری کا وقت کیا ہے؟',
        'میرے حالیہ آرڈر کا اسٹیٹس چیک کریں',
        'دستیاب تھری پیس ان سٹچڈ سوٹس اور قیمتیں دکھائیں',
      ];
    }
    return [
      'What are your shipping charges and delivery time?',
      'Check my recent order status',
      'Show available 3-piece unstitched suits & prices',
    ];
  }, [currentProduct, assistantLang, language]);

  const speakText = async (text: string) => {
    if (!ttsEnabled) return;
    if (activeAudioRef.current) {
      activeAudioRef.current.pause();
      activeAudioRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }

    try {
      const res = await apiFetch('/api/ai/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: text.slice(0, 750) }),
      });
      if (res.ok) {
        const data = (await res.json()) as { audioBase64?: string; mimeType?: string };
        if (data.audioBase64) {
          const audio = new Audio(`data:${data.mimeType || 'audio/wav'};base64,${data.audioBase64}`);
          activeAudioRef.current = audio;
          await audio.play();
          return;
        }
      }
    } catch {
      // Fall back to browser speechSynthesis
    }

    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = assistantLang === 'ur' ? 'ur-PK' : 'en-PK';
      window.speechSynthesis.speak(utter);
    }
  };

  const toggleVoiceInput = async () => {
    setVoiceError(null);
    if (speechSupported) {
      if (listening && recognitionRef.current) {
        recognitionRef.current.stop();
        setListening(false);
        return;
      }
      try {
        const SpeechRec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
        const rec = new SpeechRec();
        rec.lang = assistantLang === 'ur' ? 'ur-PK' : 'en-PK';
        rec.interimResults = false;
        rec.maxAlternatives = 1;
        rec.onresult = (event: any) => {
          const transcript = event.results?.[0]?.[0]?.transcript || '';
          if (transcript) {
            setInput((prev) => (prev.trim() ? `${prev.trim()} ${transcript}` : transcript));
          }
          setListening(false);
        };
        rec.onerror = (ev: any) => {
          const code = ev?.error || '';
          if (code === 'not-allowed' || code === 'service-not-allowed') {
            setVoiceError('Microphone access was blocked. Allow microphone permission in your browser settings.');
          } else if (code === 'no-speech') {
            setVoiceError('No speech detected. Tap the mic and speak clearly.');
          } else if (code === 'audio-capture') {
            setVoiceError('No working microphone found on this device.');
          } else {
            setVoiceError('Voice recognition could not complete. Please type or try again.');
          }
          setListening(false);
        };
        rec.onend = () => setListening(false);
        recognitionRef.current = rec;
        setListening(true);
        rec.start();
      } catch {
        setVoiceError('Could not start Web Speech API voice input in this browser.');
        setListening(false);
      }
      return;
    }

    if (!mediaRecorderSupported) {
      setVoiceError('Voice input is not supported in this browser.');
      return;
    }
    if (listening && mediaRecorderRef.current) {
      mediaRecorderRef.current.stop();
      setListening(false);
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      audioChunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) audioChunksRef.current.push(ev.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(audioChunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        if (blob.size === 0) return;
        setTranscribing(true);
        try {
          const reader = new FileReader();
          const base64Promise = new Promise<string>((resolve, reject) => {
            reader.onloadend = () => {
              const resStr = String(reader.result || '');
              resolve(resStr.includes(',') ? resStr.split(',')[1] : resStr);
            };
            reader.onerror = reject;
          });
          reader.readAsDataURL(blob);
          const audioBase64 = await base64Promise;
          const apiRes = await apiFetch('/api/ai/transcribe', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              audioBase64,
              mimeType: recorder.mimeType || 'audio/webm',
              language: assistantLang,
            }),
          });
          if (apiRes.ok) {
            const data = (await apiRes.json()) as { transcript?: string };
            if (data.transcript) setInput(data.transcript);
          } else {
            setVoiceError('Unable to transcribe recorded voice right now.');
          }
        } finally {
          setTranscribing(false);
        }
      };
      mediaRecorderRef.current = recorder;
      setListening(true);
      recorder.start();
    } catch {
      setVoiceError('Microphone permission denied or unavailable.');
      setListening(false);
    }
  };

  const processAttachmentSlot = useCallback(async (id: string, file: File) => {
    try {
      setAttachments((prev) =>
        prev.map((att) =>
          att.id === id ? { ...att, status: 'preparing', progress: 8, error: undefined } : att
        )
      );

      const optimized = await optimizeImageForAssistant(file);

      if (!attachmentsRef.current.some((att) => att.id === id)) {
        return; // Removed while optimizing
      }

      setAttachments((prev) =>
        prev.map((att) =>
          att.id === id
            ? {
                ...att,
                status: 'uploading',
                progress: 15,
                base64Data: optimized.base64Data,
                mimeType: optimized.mimeType,
              }
            : att
        )
      );

      const uploaded = await uploadAttachmentWithProgress(
        optimized.blob,
        file.name,
        optimized.mimeType,
        (pct) => {
          setAttachments((prev) =>
            prev.map((att) => (att.id === id ? { ...att, progress: pct } : att))
          );
        },
        (xhr) => {
          activeXhrsRef.current.set(id, xhr);
        }
      );

      activeXhrsRef.current.delete(id);

      setAttachments((prev) =>
        prev.map((att) =>
          att.id === id
            ? {
                ...att,
                status: 'ready',
                progress: 100,
                uploadedUrl: uploaded.url,
                error: undefined,
              }
            : att
        )
      );
    } catch (err) {
      activeXhrsRef.current.delete(id);
      const msg = err instanceof Error ? err.message : 'Unable to upload image.';
      if (msg === 'Upload cancelled.') return;
      setAttachments((prev) =>
        prev.map((att) =>
          att.id === id ? { ...att, status: 'error', error: msg } : att
        )
      );
    }
  }, []);

  const handleFilesSelected = useCallback(
    (fileList: FileList | null, targetReplaceId?: string | null) => {
      setAttachMenuOpen(false);
      setAttachmentNotice(null);
      if (!fileList || fileList.length === 0) return;

      const incoming = Array.from(fileList);

      if (targetReplaceId) {
        const replacementFile = incoming[0];
        if (!replacementFile) return;

        if (!isSupportedImageFile(replacementFile)) {
          setAttachmentNotice(
            assistantLang === 'ur'
              ? 'صرف JPG، JPEG، PNG یا WEBP تصاویر منتخب کریں۔'
              : 'Please choose a valid JPG, JPEG, PNG, or WEBP image.'
          );
          return;
        }
        if (replacementFile.size === 0 || replacementFile.size > MAX_UPLOAD_BYTES) {
          setAttachmentNotice('Image must be non-empty and up to 10 MB.');
          return;
        }

        const fp = fileFingerprint(replacementFile);
        const dupOther = attachmentsRef.current.some(
          (a) => a.id !== targetReplaceId && a.fingerprint === fp
        );
        if (dupOther) {
          setAttachmentNotice('This exact image is already attached.');
          return;
        }

        const existingXhr = activeXhrsRef.current.get(targetReplaceId);
        if (existingXhr) {
          existingXhr.abort();
          activeXhrsRef.current.delete(targetReplaceId);
        }

        const nextPreviewUrl = URL.createObjectURL(replacementFile);
        const oldAtt = attachmentsRef.current.find((a) => a.id === targetReplaceId);
        if (oldAtt && oldAtt.previewUrl.startsWith('blob:')) {
          URL.revokeObjectURL(oldAtt.previewUrl);
        }

        setAttachments((prev) =>
          prev.map((att) =>
            att.id === targetReplaceId
              ? {
                  ...att,
                  fingerprint: fp,
                  file: replacementFile,
                  fileName: replacementFile.name,
                  previewUrl: nextPreviewUrl,
                  status: 'preparing',
                  progress: 5,
                  uploadedUrl: undefined,
                  base64Data: undefined,
                  error: undefined,
                }
              : att
          )
        );
        setReplaceTargetId(null);
        void processAttachmentSlot(targetReplaceId, replacementFile);
        return;
      }

      const currentList = attachmentsRef.current;
      const availableSlots = MAX_ASSISTANT_IMAGES - currentList.length;
      if (availableSlots <= 0) {
        setAttachmentNotice(
          assistantLang === 'ur'
            ? `زیادہ سے زیادہ ${MAX_ASSISTANT_IMAGES} تصاویر منسلک کی جا سکتی ہیں۔`
            : `Maximum ${MAX_ASSISTANT_IMAGES} images allowed per message.`
        );
        return;
      }

      const existingFingerprints = new Set(currentList.map((a) => a.fingerprint));
      const errors: string[] = [];
      const accepted: DraftAttachment[] = [];

      for (const file of incoming) {
        if (accepted.length >= availableSlots) {
          errors.push(`Limit of ${MAX_ASSISTANT_IMAGES} images reached; extra files were skipped.`);
          break;
        }
        if (!isSupportedImageFile(file)) {
          errors.push(`"${file.name}" skipped (only JPG, JPEG, PNG, WEBP allowed).`);
          continue;
        }
        if (file.size === 0) {
          errors.push(`"${file.name}" is empty.`);
          continue;
        }
        if (file.size > MAX_UPLOAD_BYTES) {
          errors.push(`"${file.name}" exceeds 10 MB limit.`);
          continue;
        }
        const fp = fileFingerprint(file);
        if (existingFingerprints.has(fp)) {
          errors.push(`"${file.name}" is already attached.`);
          continue;
        }
        existingFingerprints.add(fp);

        const id = `att_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        accepted.push({
          id,
          fingerprint: fp,
          file,
          fileName: file.name,
          previewUrl: URL.createObjectURL(file),
          status: 'preparing',
          progress: 5,
          mimeType: 'image/jpeg',
        });
      }

      if (errors.length > 0) {
        setAttachmentNotice(errors[0]);
      }

      if (accepted.length > 0) {
        setAttachments((prev) => [...prev, ...accepted]);
        accepted.forEach((slot) => {
          void processAttachmentSlot(slot.id, slot.file);
        });
      }
    },
    [assistantLang, processAttachmentSlot]
  );

  const removeAttachment = (id: string) => {
    const activeXhr = activeXhrsRef.current.get(id);
    if (activeXhr) {
      activeXhr.abort();
      activeXhrsRef.current.delete(id);
    }
    const target = attachmentsRef.current.find((a) => a.id === id);
    if (target && target.previewUrl.startsWith('blob:')) {
      URL.revokeObjectURL(target.previewUrl);
    }
    setAttachments((prev) => prev.filter((a) => a.id !== id));
    setAttachmentNotice(null);
  };

  const retryAttachment = (att: DraftAttachment) => {
    setAttachmentNotice(null);
    void processAttachmentSlot(att.id, att.file);
  };

  const triggerReplaceAttachment = (id: string) => {
    setReplaceTargetId(id);
    setAttachMenuOpen(false);
    if (replaceInputRef.current) {
      replaceInputRef.current.value = '';
      replaceInputRef.current.click();
    }
  };

  const findReferencedProducts = (replyText: string): ProductDoc[] => {
    const lower = replyText.toLowerCase();
    const matched = products.filter(
      (p) =>
        (p.code && lower.includes(p.code.toLowerCase())) ||
        (p.nameEn && p.nameEn.length > 6 && lower.includes(p.nameEn.toLowerCase()))
    );
    return matched.slice(0, 3);
  };

  const hasUploadingAttachment = attachments.some(
    (a) => a.status === 'preparing' || a.status === 'uploading'
  );
  const hasFailedAttachment = attachments.some((a) => a.status === 'error');
  const readyAttachments = attachments.filter((a) => a.status === 'ready' && a.base64Data);

  const sendMessage = async (overrideText?: string) => {
    if (loading) return;
    const text = (overrideText ?? input).trim();
    const outgoingImages = overrideText ? [] : readyAttachments;

    if (!overrideText) {
      if (hasUploadingAttachment) {
        setAttachmentNotice(
          assistantLang === 'ur'
            ? 'براہ کرم تصاویر اپ لوڈ مکمل ہونے کا انتظار کریں۔'
            : 'Please wait for image uploads to finish before sending.'
        );
        return;
      }
      if (hasFailedAttachment) {
        setAttachmentNotice(
          assistantLang === 'ur'
            ? 'براہ کرم ناکام تصویر ہٹائیں یا دوبارہ کوشش کریں۔'
            : 'Please remove or retry failed image attachments before sending.'
        );
        return;
      }
    }

    if (!text && outgoingImages.length === 0) return;

    setAttachmentNotice(null);
    setAttachMenuOpen(false);
    setSettingsOpen(false);

    const chatAttachments: ChatAttachmentThumb[] | undefined =
      outgoingImages.length > 0
        ? outgoingImages.map((img) => ({
            id: img.id,
            fileName: img.fileName,
            displayUrl:
              img.uploadedUrl &&
              (img.uploadedUrl.startsWith('/') || img.uploadedUrl.startsWith('http'))
                ? img.uploadedUrl
                : `data:${img.mimeType};base64,${img.base64Data}`,
          }))
        : undefined;

    const userHistoryText =
      text ||
      (assistantLang === 'ur'
        ? `[${outgoingImages.length} تصویر منسلک کی گئی]`
        : `[Attached ${outgoingImages.length} image${outgoingImages.length > 1 ? 's' : ''}]`);

    const nextHistory: ChatMessage[] = [
      ...messages,
      {
        role: 'user',
        text: text,
        attachments: chatAttachments,
      },
    ];
    setMessages(nextHistory);

    if (!overrideText) {
      setInput('');
      outgoingImages.forEach((att) => {
        if (att.previewUrl.startsWith('blob:')) {
          URL.revokeObjectURL(att.previewUrl);
        }
      });
      setAttachments([]);
    }

    setLoading(true);

    try {
      let recentOrdersSummary: Array<{
        orderNumber: string;
        orderStatus: string;
        paymentStatus: string;
      }> = [];

      if (user && user.emailVerified) {
        try {
          const snap = await getDocs(
            query(collection(db, 'orders'), where('userId', '==', user.uid), limit(5))
          );
          recentOrdersSummary = snap.docs.map((d) => {
            const o = d.data() as any;
            return {
              orderNumber: o.orderNumber,
              orderStatus: o.orderStatus,
              paymentStatus: o.paymentStatus,
            };
          });
        } catch {
          // Non-blocking order lookup
        }
      }

      const idToken =
        user && user.emailVerified ? await user.getIdToken().catch(() => '') : '';

      const res = await apiFetch('/api/ai/assistant', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
        },
        body: JSON.stringify({
          message: text,
          images: outgoingImages.map((img) => ({
            mimeType: img.mimeType,
            data: img.base64Data,
            fileName: img.fileName,
            url: img.uploadedUrl,
          })),
          language: assistantLang,
          history: messages.slice(-6).map((m) => ({
            role: m.role,
            text:
              m.text ||
              (m.attachments && m.attachments.length > 0
                ? `[Attached ${m.attachments.length} image(s)]`
                : ''),
          })),
          currentProduct: currentProduct ? serializeProductForAi(currentProduct) : null,
          shippingConfig: {
            shippingFeePkr: publicSettings.shippingFeePkr,
            freeShippingThresholdPkr: publicSettings.freeShippingThresholdPkr,
            paymentMethod: 'Cash on Delivery (COD)',
          },
          catalogContext: products.slice(0, 50).map(serializeProductForAi),
          knowledgeBase: knowledgeBase.map((k) => ({
            title: k.title,
            contentEn: k.contentEn,
            contentUr: k.contentUr,
          })),
          isAuthenticated: Boolean(user && user.emailVerified),
          recentOrdersSummary,
          fallbackPromptLabel: userHistoryText,
        }),
      });

      const data = await res.json();
      const reply =
        data.reply ||
        data.error ||
        `I could not verify that detail right now. Please contact our team on WhatsApp ${publicSettings.whatsappNumber || OFFICIAL_WHATSAPP_DISPLAY}.`;

      const referenced = findReferencedProducts(reply);
      setMessages((prev) => [
        ...prev,
        {
          role: 'model',
          text: reply,
          matchedProducts: referenced.length > 0 ? referenced : undefined,
        },
      ]);
      speakText(reply);
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          role: 'model',
          text: `Connection issue. Please reach human support via Support Tickets or WhatsApp ${publicSettings.whatsappNumber || OFFICIAL_WHATSAPP_DISPLAY}.`,
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  const whatsAppHref = buildWhatsAppUrl(
    publicSettings.whatsappNumber || OFFICIAL_WHATSAPP_DISPLAY,
    'Assalam-o-Alaikum NikZorah, I would like assistance with an inquiry.'
  );

  const canSend =
    !loading &&
    !hasUploadingAttachment &&
    !hasFailedAttachment &&
    (input.trim().length > 0 || readyAttachments.length > 0);

  return (
    <>
      {!aiOpen && (
        <button
          type="button"
          onClick={() => setAiOpen(true)}
          aria-label="Open NikZorah AI Concierge"
          className="fixed bottom-36 md:bottom-20 right-5 z-40 inline-flex items-center gap-2.5 pl-2.5 pr-4 py-2 rounded-full bg-[#141A22] hover:bg-[#1B232E] text-white shadow-lg shadow-black/25 ring-1 ring-[#D4AF37]/45 hover:-translate-y-0.5 transition-all text-xs font-semibold whitespace-nowrap cursor-pointer"
        >
          <span className="w-7 h-7 rounded-full overflow-hidden bg-white ring-1 ring-[#D4AF37]/60 shrink-0 inline-flex items-center justify-center">
            {!logoLoadFailed ? (
              <img
                src={officialLogoSrc}
                alt="NikZorah"
                onError={() => setLogoLoadFailed(true)}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover scale-[1.04]"
              />
            ) : (
              <span className="font-display text-xs font-bold text-[#141A22]">N</span>
            )}
          </span>
          <span className="flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-[#D4AF37]" />
            <span>{language === 'ur' ? 'نک زورا اسسٹنٹ' : 'NikZorah Assistant'}</span>
          </span>
        </button>
      )}

      {aiOpen && (
        <div
          role="dialog"
          aria-label="NikZorah Shopping Concierge"
          className="fixed bottom-20 md:bottom-6 inset-x-3 sm:inset-x-auto sm:right-5 z-50 sm:w-[92vw] sm:max-w-md h-[min(590px,calc(100dvh-6.25rem))] md:h-[min(600px,calc(100dvh-2.75rem))] bg-white dark:bg-[#161D24] border border-[#D4AF37]/30 dark:border-[#D4AF37]/25 rounded-2xl shadow-2xl shadow-black/25 flex flex-col overflow-hidden transition-all duration-200"
        >
          {/* Top Luxury Gradient Accent Border */}
          <div
            aria-hidden="true"
            className="h-[3px] w-full shrink-0 bg-gradient-to-r from-[#C89B3C] via-[#F06A28] to-[#C89B3C]"
          />

          {/* Redesigned Premium Dark Navy / Charcoal Header with Official NikZorah Logo */}
          <div className="relative shrink-0 px-4 py-3 bg-gradient-to-b from-[#161D26] to-[#11171F] text-white flex items-center justify-between gap-2 border-b border-[#D4AF37]/25">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl overflow-hidden bg-white ring-1 ring-[#D4AF37]/50 shadow-sm shrink-0 flex items-center justify-center">
                {!logoLoadFailed ? (
                  <img
                    src={officialLogoSrc}
                    alt="NikZorah Official Logo"
                    onError={() => setLogoLoadFailed(true)}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover scale-[1.03]"
                  />
                ) : (
                  <div className="w-full h-full bg-gradient-to-br from-[#1C2430] to-[#0F141A] flex items-center justify-center">
                    <span className="font-display text-lg font-bold tracking-wider text-[#E5C158]">
                      N
                    </span>
                  </div>
                )}
              </div>

              <div className="min-w-0">
                <div className="flex items-center gap-1.5 min-w-0">
                  <h3 className="font-display text-sm sm:text-[15px] font-semibold tracking-wide text-white truncate">
                    {language === 'ur' ? 'نک زورا' : 'NikZorah'}
                  </h3>
                  <span className="w-1.5 h-1.5 rounded-full bg-[#E5C158] shrink-0" />
                </div>
                <p className="text-[11px] text-[#CBD5E1] truncate">
                  {assistantLang === 'ur'
                    ? 'ذاتی شاپنگ کنسیئرج · فیبرک اور اسٹائل گائیڈ'
                    : assistantLang === 'roman-ur'
                    ? 'Personal Shopping Concierge · Photo & Fabric Guide'
                    : 'Personal Shopping Concierge · Photo & Fabric Guide'}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0" ref={settingsContainerRef}>
              {/* Header Settings Trigger (Replaces removed secondary bar cleanly) */}
              <button
                type="button"
                onClick={() => setSettingsOpen((prev) => !prev)}
                aria-expanded={settingsOpen}
                aria-label="Language & support options"
                title="Language, Customer Support & WhatsApp"
                className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-[11px] font-medium transition-colors cursor-pointer border ${
                  settingsOpen
                    ? 'bg-[#D4AF37]/20 text-[#F5D67B] border-[#D4AF37]/45'
                    : 'bg-white/5 text-white/85 hover:bg-white/10 border-white/10'
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-[#E5C158]" />
                <span className="uppercase tracking-wider">
                  {assistantLang === 'ur' ? 'اردو' : assistantLang === 'roman-ur' ? 'RU' : 'EN'}
                </span>
              </button>

              {ttsSupported && (
                <button
                  type="button"
                  onClick={() => setTtsEnabled((v) => !v)}
                  title={ttsEnabled ? 'Disable voice reply' : 'Enable voice reply'}
                  aria-label="Toggle voice reply"
                  className="p-1.5 rounded-lg hover:bg-white/10 transition-colors cursor-pointer"
                >
                  {ttsEnabled ? (
                    <Volume2 className="w-4 h-4 text-[#F06A28]" />
                  ) : (
                    <VolumeX className="w-4 h-4 text-white/80" />
                  )}
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setSettingsOpen(false);
                  setAttachMenuOpen(false);
                  setAiOpen(false);
                }}
                aria-label="Close NikZorah Assistant"
                className="p-1.5 rounded-lg hover:bg-white/10 transition-colors cursor-pointer text-white/85 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>

              {/* Compact Internal Settings Popover */}
              {settingsOpen && (
                <div className="absolute right-3 top-[calc(100%+0.4rem)] w-64 max-w-[calc(100vw-2.5rem)] rounded-xl bg-[#161D26] border border-[#D4AF37]/30 shadow-2xl p-3 z-40 text-xs text-white space-y-3">
                  <div>
                    <p className="text-[10px] uppercase tracking-wider text-[#E5C158] font-semibold mb-1.5">
                      {language === 'ur' ? 'زبان منتخب کریں' : 'Assistant Language'}
                    </p>
                    <div className="grid grid-cols-3 gap-1">
                      {(['en', 'ur', 'roman-ur'] as const).map((lng) => {
                        const active = assistantLang === lng;
                        return (
                          <button
                            key={lng}
                            type="button"
                            onClick={() => {
                              setAssistantLang(lng);
                              setSettingsOpen(false);
                            }}
                            className={`px-2 py-1.5 rounded-lg text-[11px] font-medium transition-colors flex items-center justify-center gap-1 cursor-pointer ${
                              active
                                ? 'bg-[#F06A28] text-white'
                                : 'bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white'
                            }`}
                          >
                            {active && <Check className="w-3 h-3 shrink-0" />}
                            <span>
                              {lng === 'en' ? 'English' : lng === 'ur' ? 'اردو' : 'Roman'}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="border-t border-white/10 pt-2.5 space-y-1.5">
                    <Link
                      to="/account/support"
                      onClick={() => {
                        setSettingsOpen(false);
                        setAiOpen(false);
                      }}
                      className="flex items-center justify-between px-2.5 py-2 rounded-lg bg-white/5 hover:bg-white/10 text-slate-100 transition-colors"
                    >
                      <span className="inline-flex items-center gap-2 font-medium">
                        <Headphones className="w-3.5 h-3.5 text-[#E5C158]" />
                        <span>{language === 'ur' ? 'کسٹمر سپورٹ' : 'Customer Support'}</span>
                      </span>
                      <ExternalLink className="w-3 h-3 text-slate-400" />
                    </Link>

                    <a
                      href={whatsAppHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => setSettingsOpen(false)}
                      className="flex items-center justify-between px-2.5 py-2 rounded-lg bg-[#F06A28]/15 hover:bg-[#F06A28]/25 text-[#FDBA74] border border-[#F06A28]/30 transition-colors"
                    >
                      <span className="inline-flex items-center gap-2 font-medium">
                        <MessageCircle className="w-3.5 h-3.5 text-[#F06A28]" />
                        <span>{language === 'ur' ? 'واٹس ایپ سپورٹ' : 'WhatsApp Support'}</span>
                      </span>
                      <ExternalLink className="w-3 h-3 text-[#F06A28]" />
                    </a>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Active Product Banner when browsing a Product Detail Page */}
          {currentProduct && (
            <div className="shrink-0 px-4 py-2 bg-[#FFF7ED] dark:bg-[#F06A28]/10 border-b border-[#F06A28]/20 flex items-center justify-between gap-2 text-[11px]">
              <span className="text-[#1E242B] dark:text-white truncate font-medium">
                {language === 'ur' ? 'زیر مشاہدہ: ' : 'Viewing: '}
                {getLocalizedProductTitle(currentProduct, language)}
              </span>
              <span className="font-mono-tabular text-[#F06A28] shrink-0">
                {currentProduct.code}
              </span>
            </div>
          )}

          {/* Chat Messages */}
          <div className="flex-1 min-h-0 overflow-y-auto p-3.5 sm:p-4 space-y-3 bg-white dark:bg-[#161D24]">
            {messages.map((m, idx) => (
              <div key={idx} className="space-y-2">
                <div className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                  <div
                    dir={assistantLang === 'ur' && m.role === 'model' ? 'auto' : 'ltr'}
                    className={`max-w-[86%] rounded-xl px-3.5 py-2.5 text-xs leading-relaxed whitespace-pre-wrap ${
                      m.role === 'user'
                        ? 'bg-[#161D26] text-white dark:bg-[#F06A28] dark:text-white'
                        : 'bg-[#F8F9FB] dark:bg-[#0F1419] text-[#1E242B] dark:text-slate-100 border border-[#E5E7EB] dark:border-white/10'
                    }`}
                  >
                    {m.attachments && m.attachments.length > 0 && (
                      <div
                        className={`grid gap-1.5 ${
                          m.attachments.length === 1 ? 'grid-cols-1' : 'grid-cols-2'
                        } ${m.text ? 'mb-2' : ''}`}
                      >
                        {m.attachments.map((att) => (
                          <div
                            key={att.id}
                            className="relative rounded-lg overflow-hidden border border-white/15 bg-black/20"
                          >
                            <img
                              src={att.displayUrl}
                              alt={att.fileName}
                              className="w-full max-h-36 object-cover"
                            />
                          </div>
                        ))}
                      </div>
                    )}
                    {m.text ? <div>{m.text}</div> : null}
                  </div>
                </div>

                {m.matchedProducts && m.matchedProducts.length > 0 && (
                  <div className="space-y-1.5 pl-1">
                    {m.matchedProducts.map((mp) => {
                      const mpTitle = getLocalizedProductTitle(mp, language);
                      const mpThumb = getProductCardThumbUrl(mp) || mp.images?.[0];
                      return (
                        <Link
                          key={mp.id}
                          to={`/product/${mp.id}`}
                          onClick={() => setAiOpen(false)}
                          className="flex items-center justify-between gap-2.5 p-2 rounded-xl border border-[#E5E7EB] dark:border-white/10 bg-[#F8F9FB] dark:bg-[#0F1419] hover:border-[#F06A28] transition-colors"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            {mpThumb ? (
                              <SafeImage
                                src={mpThumb}
                                alt={mpTitle}
                                className="w-10 h-12 rounded-lg object-cover shrink-0"
                              />
                            ) : (
                              <div className="w-10 h-12 rounded-lg bg-[#E5E7EB] dark:bg-white/10 shrink-0" />
                            )}
                            <div className="min-w-0">
                              <p className="text-xs font-semibold text-[#1E242B] dark:text-white truncate">
                                {mpTitle}
                              </p>
                              <p className="text-[11px] font-mono-tabular text-[#F06A28]">
                                {((mp.salePrice && mp.salePrice > 0 ? mp.salePrice : mp.retailPrice) ?? 0) > 0
                                  ? `PKR ${((mp.salePrice && mp.salePrice > 0 ? mp.salePrice : mp.retailPrice) ?? 0).toLocaleString()}`
                                  : 'Price on Request'}
                                {mp.code ? ` · ${mp.code}` : ''}
                              </p>
                            </div>
                          </div>
                          <ExternalLink className="w-3.5 h-3.5 text-[#64748B] shrink-0" />
                        </Link>
                      );
                    })}
                  </div>
                )}
              </div>
            ))}

            {messages.length <= 1 && !loading && (
              <div className="pt-1 flex flex-wrap gap-1.5">
                {quickPrompts.map((qp) => (
                  <button
                    key={qp}
                    type="button"
                    onClick={() => sendMessage(qp)}
                    className="text-start px-3 py-1.5 rounded-lg border border-[#E5E7EB] dark:border-white/10 bg-[#F8F9FB] dark:bg-[#0F1419] text-[11px] text-[#475569] dark:text-[#94A3B8] hover:border-[#F06A28] hover:text-[#1E242B] dark:hover:text-white transition-colors cursor-pointer"
                  >
                    {qp}
                  </button>
                ))}
              </div>
            )}

            {loading && (
              <div className="text-xs text-[#64748B] dark:text-[#94A3B8] flex items-center gap-2">
                <span className="inline-block w-2 h-2 rounded-full bg-[#F06A28] animate-pulse" />
                <span>
                  {assistantLang === 'ur' || language === 'ur'
                    ? 'تصویر اور پروڈکٹ کی تفصیل چیک کی جا رہی ہے...'
                    : 'Analyzing request & checking catalog details...'}
                </span>
              </div>
            )}
            <div ref={endRef} />
          </div>

          {/* Voice listening or error indicator */}
          {(listening || voiceError) && (
            <div
              className={`shrink-0 px-3.5 py-1.5 text-[11px] border-t flex items-center justify-between gap-2 ${
                voiceError
                  ? 'bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300 border-red-200 dark:border-red-900'
                  : 'bg-[#FFF7ED] dark:bg-[#F06A28]/15 text-[#9A3412] dark:text-[#FDBA74] border-[#F06A28]/20'
              }`}
            >
              <span>
                {voiceError ||
                  (assistantLang === 'ur' || language === 'ur'
                    ? 'مائیکروفون سن رہا ہے — پروڈکٹ، شپنگ یا آرڈر کے بارے میں سوال بولیں...'
                    : 'Listening via microphone — speak your product, shipping, or order question...')}
              </span>
              {voiceError && (
                <button type="button" onClick={() => setVoiceError(null)} className="underline shrink-0">
                  {language === 'ur' ? 'بند کریں' : 'Dismiss'}
                </button>
              )}
            </div>
          )}

          {/* Attachment Validation / Upload Notice */}
          {attachmentNotice && (
            <div className="shrink-0 px-3.5 py-1.5 text-[11px] border-t bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-900 flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{attachmentNotice}</span>
              </span>
              <button
                type="button"
                onClick={() => setAttachmentNotice(null)}
                className="underline shrink-0 cursor-pointer"
              >
                {language === 'ur' ? 'بند کریں' : 'Dismiss'}
              </button>
            </div>
          )}

          {/* Selected Image Preview Strip (Thumbnails, Upload Progress, Replace & Remove) */}
          {attachments.length > 0 && (
            <div className="shrink-0 px-3 py-2 border-t border-[#E5E7EB] dark:border-white/10 bg-[#F8F9FB] dark:bg-[#11171F]">
              <div className="flex items-center justify-between mb-1.5 text-[10px] font-medium text-[#64748B] dark:text-slate-400">
                <span>
                  {assistantLang === 'ur'
                    ? `منسلک تصاویر (${attachments.length}/${MAX_ASSISTANT_IMAGES})`
                    : `Attached Images (${attachments.length}/${MAX_ASSISTANT_IMAGES})`}
                </span>
                {hasUploadingAttachment && (
                  <span className="text-[#F06A28]">
                    {assistantLang === 'ur' ? 'اپ لوڈ ہو رہا ہے...' : 'Uploading...'}
                  </span>
                )}
              </div>

              <div className="flex items-start gap-2.5 overflow-x-auto pb-1">
                {attachments.map((att) => (
                  <div key={att.id} className="relative shrink-0 w-16 group">
                    <div className="relative w-16 h-16 rounded-xl overflow-hidden border border-[#E5E7EB] dark:border-white/15 bg-white dark:bg-[#161D24]">
                      <img
                        src={att.previewUrl}
                        alt={att.fileName}
                        className="w-full h-full object-cover"
                      />

                      {(att.status === 'preparing' || att.status === 'uploading') && (
                        <div className="absolute inset-0 bg-black/55 flex flex-col items-center justify-center px-1">
                          <span className="text-[10px] font-mono-tabular font-semibold text-white">
                            {att.progress}%
                          </span>
                          <div className="w-full h-1 bg-white/25 rounded-full overflow-hidden mt-1">
                            <div
                              className="h-full bg-[#F06A28] transition-all duration-150"
                              style={{ width: `${att.progress}%` }}
                            />
                          </div>
                        </div>
                      )}

                      {att.status === 'error' && (
                        <div className="absolute inset-0 bg-red-950/75 flex flex-col items-center justify-center p-1 text-center">
                          <AlertCircle className="w-3.5 h-3.5 text-red-300" />
                          <button
                            type="button"
                            onClick={() => retryAttachment(att)}
                            className="mt-0.5 inline-flex items-center gap-0.5 text-[9px] font-semibold text-white underline cursor-pointer"
                          >
                            <RotateCcw className="w-2.5 h-2.5" />
                            Retry
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Replace & Remove controls */}
                    <button
                      type="button"
                      onClick={() => triggerReplaceAttachment(att.id)}
                      aria-label={`Replace ${att.fileName}`}
                      title="Replace image"
                      className="absolute -bottom-1 -left-1 w-5 h-5 rounded-full bg-[#161D26] text-white border border-white/20 shadow flex items-center justify-center hover:bg-[#F06A28] transition-colors cursor-pointer"
                    >
                      <RefreshCw className="w-2.5 h-2.5" />
                    </button>

                    <button
                      type="button"
                      onClick={() => removeAttachment(att.id)}
                      aria-label={`Remove ${att.fileName}`}
                      title="Remove image"
                      className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-red-600 text-white border border-white shadow flex items-center justify-center hover:bg-red-700 transition-colors cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>

                    {att.status === 'error' && att.error && (
                      <p className="mt-1 text-[9px] leading-tight text-red-600 dark:text-red-400 truncate" title={att.error}>
                        {att.error}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Hidden File Inputs for Gallery, Device, Camera & Replace */}
          <input
            ref={galleryInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            multiple
            className="hidden"
            onChange={(e) => {
              handleFilesSelected(e.target.files, null);
              e.target.value = '';
            }}
          />
          <input
            ref={deviceInputRef}
            type="file"
            accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
            multiple
            className="hidden"
            onChange={(e) => {
              handleFilesSelected(e.target.files, null);
              e.target.value = '';
            }}
          />
          <input
            ref={cameraInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={(e) => {
              handleFilesSelected(e.target.files, null);
              e.target.value = '';
            }}
          />
          <input
            ref={replaceInputRef}
            type="file"
            accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
            className="hidden"
            onChange={(e) => {
              handleFilesSelected(e.target.files, replaceTargetId);
              e.target.value = '';
            }}
          />

          {/* Bottom Input Area: [ + ] [ Microphone ] [ Message Input ] [ Send ] */}
          <div className="relative shrink-0" ref={attachMenuContainerRef}>
            {attachMenuOpen && (
              <div
                role="menu"
                aria-label="Image attachment options"
                className="absolute bottom-[calc(100%+0.5rem)] left-2.5 sm:left-3 z-30 w-64 max-w-[calc(100%-1.5rem)] rounded-xl bg-[#161D26] text-white border border-[#D4AF37]/30 shadow-2xl p-2 space-y-1"
              >
                <div className="px-2 py-1 flex items-center justify-between text-[10px] text-[#CBD5E1] border-b border-white/10">
                  <span className="font-semibold text-[#E5C158]">
                    {assistantLang === 'ur' ? 'تصویر منتخب کریں' : 'Attach Product Photo'}
                  </span>
                  <span>
                    {attachments.length}/{MAX_ASSISTANT_IMAGES}
                  </span>
                </div>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setAttachMenuOpen(false);
                    galleryInputRef.current?.click();
                  }}
                  className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg hover:bg-white/10 text-left text-xs transition-colors cursor-pointer"
                >
                  <ImageIcon className="w-4 h-4 text-[#E5C158] shrink-0" />
                  <span>
                    {assistantLang === 'ur' ? 'گیلری سے تصویر منتخب کریں' : 'Choose Image from Gallery'}
                  </span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setAttachMenuOpen(false);
                    deviceInputRef.current?.click();
                  }}
                  className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg hover:bg-white/10 text-left text-xs transition-colors cursor-pointer"
                >
                  <Upload className="w-4 h-4 text-[#F06A28] shrink-0" />
                  <span>
                    {assistantLang === 'ur' ? 'ڈیوائس سے تصویر اپ لوڈ کریں' : 'Upload Image from Device'}
                  </span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setAttachMenuOpen(false);
                    cameraInputRef.current?.click();
                  }}
                  className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg hover:bg-white/10 text-left text-xs transition-colors cursor-pointer"
                >
                  <Camera className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span>
                    {assistantLang === 'ur' ? 'کیمرہ سے تصویر لیں' : 'Camera Capture'}
                  </span>
                </button>

                <p className="px-2 pt-1 text-[10px] text-slate-400">
                  JPG, JPEG, PNG, WEBP · Max {MAX_ASSISTANT_IMAGES} images
                </p>
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                sendMessage();
              }}
              className="p-2.5 sm:p-3 border-t border-[#E5E7EB] dark:border-white/10 flex items-center gap-1.5 sm:gap-2 bg-[#F8F9FB] dark:bg-[#0F1419]"
            >
              {/* 1. Plus (+) Attachment Button */}
              <button
                type="button"
                onClick={() => {
                  setSettingsOpen(false);
                  setAttachMenuOpen((prev) => !prev);
                }}
                aria-label="Attach image"
                aria-expanded={attachMenuOpen}
                title="Attach product photo"
                className={`shrink-0 w-9 h-9 sm:w-10 sm:h-10 inline-flex items-center justify-center rounded-lg border transition-colors cursor-pointer ${
                  attachMenuOpen || attachments.length > 0
                    ? 'bg-[#161D26] text-[#E5C158] border-[#D4AF37]/60'
                    : 'bg-white dark:bg-[#161D24] text-[#1E242B] dark:text-white border-[#E5E7EB] dark:border-white/15 hover:border-[#F06A28]'
                }`}
              >
                <Plus className={`w-4 h-4 transition-transform ${attachMenuOpen ? 'rotate-45' : ''}`} />
              </button>

              {/* 2. Microphone Button */}
              <button
                type="button"
                onClick={toggleVoiceInput}
                disabled={transcribing}
                aria-label="Voice input"
                title={listening ? 'Stop listening' : 'Speak in English or Urdu'}
                className={`shrink-0 w-9 h-9 sm:w-10 sm:h-10 inline-flex items-center justify-center rounded-lg border transition-colors cursor-pointer ${
                  listening
                    ? 'bg-red-600 text-white border-red-600'
                    : 'bg-white dark:bg-[#161D24] text-[#1E242B] dark:text-white border-[#E5E7EB] dark:border-white/15 hover:border-[#F06A28]'
                }`}
              >
                {listening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
              </button>

              {/* 3. Message Input Field */}
              <input
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder={
                  transcribing
                    ? 'Transcribing voice...'
                    : listening
                    ? 'Listening...'
                    : assistantLang === 'ur'
                    ? 'سوٹ، تصویر یا آرڈر کے بارے میں پوچھیں...'
                    : assistantLang === 'roman-ur'
                    ? 'Suit, photo ya order ke bare mein poochein...'
                    : 'Ask about products, attach a photo, or check orders...'
                }
                className="min-w-0 flex-1 h-9 sm:h-10 bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-white/15 rounded-lg text-xs text-[#1E242B] dark:text-white outline-none focus:border-[#F06A28] px-2.5 sm:px-3 py-2"
              />

              {/* 4. Send Message Button */}
              <button
                type="submit"
                disabled={!canSend}
                aria-label="Send message"
                title="Send message"
                className="shrink-0 w-9 h-9 sm:w-10 sm:h-10 inline-flex items-center justify-center rounded-lg bg-[#F06A28] hover:bg-[#D9581A] text-white disabled:opacity-45 disabled:cursor-not-allowed transition-colors cursor-pointer"
              >
                <Send className="w-4 h-4" />
              </button>
            </form>
          </div>
        </div>
      )}
    </>
  );
};
