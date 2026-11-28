import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  MessageSquare,
  X,
  Send,
  Mic,
  MicOff,
  Volume2,
  VolumeX,
  Headphones,
  MessageCircle,
  Sparkles,
  ExternalLink,
} from 'lucide-react';
import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import { useApp } from '../contexts/AppContext';
import { db } from '../lib/firebase';
import { SafeImage } from './SafeImage';
import { getLocalizedProductTitle, getProductCardThumbUrl } from '../lib/i18nHelpers';
import type { ProductDoc } from '../types/nikzorah';

interface ChatMessage {
  role: 'user' | 'model';
  text: string;
  matchedProducts?: ProductDoc[];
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
      products.find((p) => p.id === slugOrId || p.code.toLowerCase() === slugOrId.toLowerCase()) ||
      null
    );
  }, [location.pathname, products]);

  const [assistantLang, setAssistantLang] = useState<'en' | 'ur' | 'roman-ur'>(
    language === 'ur' ? 'ur' : 'en'
  );
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      role: 'model',
      text:
        language === 'ur'
          ? 'السلام علیکم! میں نک زورا اے آئی ہیلپر ہوں۔ آپ مجھ سے کسی بھی سوٹ یا گھڑی کے کپڑے، کڑھائی، رنگ، قیمت، اسٹاک اور کیش آن ڈیلیوری کی تفصیل پوچھ سکتے ہیں۔'
          : 'Assalam-o-Alaikum! I am the NikZorah AI Helper. Ask me in English, Roman Urdu, or اردو about any product’s fabric, embroidery, colors, price, stock, or Cash on Delivery!',
    },
  ]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [listening, setListening] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [ttsEnabled, setTtsEnabled] = useState(false);
  const recognitionRef = useRef<any>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const activeAudioRef = useRef<HTMLAudioElement | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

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
  }, [messages, aiOpen]);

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
      const res = await fetch('/api/ai/tts', {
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
          const apiRes = await fetch('/api/ai/transcribe', {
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

  const findReferencedProducts = (replyText: string): ProductDoc[] => {
    const lower = replyText.toLowerCase();
    const matched = products.filter(
      (p) =>
        (p.code && lower.includes(p.code.toLowerCase())) ||
        (p.nameEn && p.nameEn.length > 6 && lower.includes(p.nameEn.toLowerCase()))
    );
    return matched.slice(0, 3);
  };

  const sendMessage = async (overrideText?: string) => {
    const text = (overrideText ?? input).trim();
    if (!text || loading) return;

    const nextHistory = [...messages, { role: 'user' as const, text }];
    setMessages(nextHistory);
    if (!overrideText) setInput('');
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

      const res = await fetch('/api/ai/assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: text,
          language: assistantLang,
          history: messages.slice(-6).map((m) => ({ role: m.role, text: m.text })),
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
        }),
      });

      const data = await res.json();
      const reply =
        data.reply ||
        data.error ||
        `I could not verify that detail right now. Please contact our team on WhatsApp ${publicSettings.whatsappNumber}.`;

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
          text: `Connection issue. Please reach human support via Support Tickets or WhatsApp ${publicSettings.whatsappNumber}.`,
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      {!aiOpen && (
        <button
          type="button"
          onClick={() => setAiOpen(true)}
          aria-label="Open NikZorah CustomerAssistant Chatbot"
          className="fixed bottom-36 md:bottom-20 right-5 z-40 inline-flex items-center gap-2 px-4 py-3 rounded-full bg-[#1E242B] text-white dark:bg-white dark:text-[#0F1419] shadow-md ring-1 ring-black/10 dark:ring-white/15 hover:-translate-y-0.5 transition-all text-xs font-semibold whitespace-nowrap"
        >
          <Sparkles className="w-4 h-4 text-[#F06A28]" />
          <span>{language === 'ur' ? 'کسٹمر اسسٹنٹ' : 'CustomerAssistant'}</span>
        </button>
      )}

      {aiOpen && (
        <div
          role="dialog"
          aria-label="NikZorah CustomerAssistant Chatbot"
          className="fixed bottom-20 md:bottom-6 right-4 sm:right-5 z-50 w-[92vw] max-w-md h-[560px] max-h-[82vh] bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-white/15 rounded-2xl shadow-2xl flex flex-col overflow-hidden"
        >
          {/* Header */}
          <div className="px-4 py-3.5 bg-[#1E242B] text-white dark:bg-[#0F1419] flex items-center justify-between gap-2 border-b border-white/10">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-lg bg-[#F06A28]/20 text-[#F06A28] flex items-center justify-center shrink-0">
                <MessageSquare className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <h3 className="font-display text-sm font-semibold truncate">
                  {language === 'ur' ? 'کسٹمر اسسٹنٹ' : 'CustomerAssistant'}
                </h3>
                <p className="text-[11px] text-white/70 truncate">
                  {language === 'ur'
                    ? 'مصنوعات، شپنگ اور آرڈر اسٹیٹس · EN / اردو / Roman Urdu'
                    : 'Products, Shipping & Order Status · EN / اردو / Roman Urdu'}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              {ttsSupported && (
                <button
                  type="button"
                  onClick={() => setTtsEnabled((v) => !v)}
                  title={ttsEnabled ? 'Disable voice reply' : 'Enable voice reply'}
                  aria-label="Toggle voice reply"
                  className="p-1.5 rounded-lg hover:bg-white/10 transition-colors"
                >
                  {ttsEnabled ? <Volume2 className="w-4 h-4 text-[#F06A28]" /> : <VolumeX className="w-4 h-4" />}
                </button>
              )}
              <button
                type="button"
                onClick={() => setAiOpen(false)}
                aria-label="Close AI helper"
                className="p-1.5 rounded-lg hover:bg-white/10 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Language Switch & Quick Links */}
          <div className="px-4 py-2 border-b border-[#E5E7EB] dark:border-white/10 flex items-center justify-between gap-2 text-xs bg-[#F8F9FB] dark:bg-[#0F1419]">
            <div className="flex items-center gap-1">
              {(['en', 'ur', 'roman-ur'] as const).map((lng) => (
                <button
                  key={lng}
                  type="button"
                  onClick={() => setAssistantLang(lng)}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap ${
                    assistantLang === lng
                      ? 'bg-[#F06A28] text-white'
                      : 'text-[#64748B] dark:text-[#94A3B8] hover:text-[#1E242B] dark:hover:text-white'
                  }`}
                >
                  {lng === 'en' ? 'English' : lng === 'ur' ? 'اردو' : 'Roman Urdu'}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2.5 shrink-0">
              <Link
                to="/account/support"
                onClick={() => setAiOpen(false)}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-[#1E242B] dark:text-slate-200 hover:text-[#F06A28]"
              >
                <Headphones className="w-3 h-3" />
                <span>{language === 'ur' ? 'سپورٹ' : 'Support'}</span>
              </Link>
              <a
                href={`https://wa.me/92${publicSettings.whatsappNumber.replace(/^0/, '')}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[11px] font-medium text-[#F06A28] hover:underline"
              >
                <MessageCircle className="w-3 h-3" />
                <span>{language === 'ur' ? 'واٹس ایپ' : 'WhatsApp'}</span>
              </a>
            </div>
          </div>

          {/* Active Product Banner when browsing a Product Detail Page */}
          {currentProduct && (
            <div className="px-4 py-2 bg-[#FFF7ED] dark:bg-[#F06A28]/10 border-b border-[#F06A28]/20 flex items-center justify-between gap-2 text-[11px]">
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
          <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-white dark:bg-[#161D24]">
            {messages.map((m, idx) => (
              <div key={idx} className="space-y-2">
                <div className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                  <div
                    dir={assistantLang === 'ur' && m.role === 'model' ? 'auto' : 'ltr'}
                    className={`max-w-[86%] rounded-xl px-3.5 py-2.5 text-xs leading-relaxed whitespace-pre-wrap ${
                      m.role === 'user'
                        ? 'bg-[#1E242B] text-white dark:bg-[#F06A28] dark:text-white'
                        : 'bg-[#F8F9FB] dark:bg-[#0F1419] text-[#1E242B] dark:text-slate-100 border border-[#E5E7EB] dark:border-white/10'
                    }`}
                  >
                    {m.text}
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
                                PKR {(mp.salePrice && mp.salePrice > 0 ? mp.salePrice : mp.retailPrice).toLocaleString()} · {mp.code}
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
                    className="text-start px-3 py-1.5 rounded-lg border border-[#E5E7EB] dark:border-white/10 bg-[#F8F9FB] dark:bg-[#0F1419] text-[11px] text-[#475569] dark:text-[#94A3B8] hover:border-[#F06A28] hover:text-[#1E242B] dark:hover:text-white transition-colors"
                  >
                    {qp}
                  </button>
                ))}
              </div>
            )}

            {loading && (
              <div className="text-xs text-[#64748B] dark:text-[#94A3B8]">
                {assistantLang === 'ur' || language === 'ur'
                  ? 'پروڈکٹ کی تفصیل چیک کی جا رہی ہے...'
                  : 'Checking product details...'}
              </div>
            )}
            <div ref={endRef} />
          </div>

          {/* Voice listening or error indicator */}
          {(listening || voiceError) && (
            <div
              className={`px-3.5 py-1.5 text-[11px] border-t flex items-center justify-between gap-2 ${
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

          {/* Input Bar */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              sendMessage();
            }}
            className="p-3 border-t border-[#E5E7EB] dark:border-white/10 flex items-center gap-2 bg-[#F8F9FB] dark:bg-[#0F1419]"
          >
            {(speechSupported || mediaRecorderSupported) && (
              <button
                type="button"
                onClick={toggleVoiceInput}
                disabled={transcribing}
                aria-label="Voice input"
                title={listening ? 'Stop listening' : 'Speak in English or Urdu'}
                className={`p-2 rounded-lg border transition-colors ${
                  listening
                    ? 'bg-red-600 text-white border-red-600'
                    : 'bg-white dark:bg-[#161D24] border-[#E5E7EB] dark:border-white/15 hover:border-[#F06A28]'
                }`}
              >
                {listening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
              </button>
            )}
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
                  ? 'سوٹ، شپنگ یا آرڈر کی تفصیل پوچھیں...'
                  : assistantLang === 'roman-ur'
                  ? 'Suit, shipping ya order status poochein...'
                  : 'Ask about products, shipping, or order status...'
              }
              className="flex-1 bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-white/15 rounded-lg text-xs text-[#1E242B] dark:text-white outline-none focus:border-[#F06A28] px-3 py-2"
            />
            <button
              type="submit"
              disabled={loading || !input.trim()}
              aria-label="Send message"
              className="p-2 rounded-lg bg-[#F06A28] hover:bg-[#D9581A] text-white disabled:opacity-45 transition-colors"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
        </div>
      )}
    </>
  );
};
