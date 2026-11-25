import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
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
} from 'lucide-react';
import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import { useApp } from '../contexts/AppContext';
import { db } from '../lib/firebase';

interface ChatMessage {
  role: 'user' | 'model';
  text: string;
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

  const [assistantLang, setAssistantLang] = useState<'en' | 'ur' | 'roman-ur'>(
    language === 'ur' ? 'ur' : 'en'
  );
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      role: 'model',
      text:
        language === 'ur'
          ? 'السلام علیکم! میں نک زورا اے آئی شاپنگ اسسٹنٹ ہوں۔ آپ مجھ سے دستیاب ملبوسات، قیمتوں، آرڈرز یا ہول سیل/ری سیلر پالیسی کے بارے میں پوچھ سکتے ہیں۔'
          : 'Assalam-o-Alaikum! I am the NikZorah AI Concierge. Ask me about verified catalog suits, fabrics, wholesale/reseller programs, or your order status.',
    },
  ]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [listening, setListening] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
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
    if (aiPromptPreset && aiOpen) {
      setInput(aiPromptPreset);
    }
  }, [aiPromptPreset, aiOpen]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, aiOpen]);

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
    if (speechSupported) {
      if (listening && recognitionRef.current) {
        recognitionRef.current.stop();
        setListening(false);
        return;
      }
      const SpeechRec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
      const rec = new SpeechRec();
      rec.lang = assistantLang === 'ur' ? 'ur-PK' : 'en-PK';
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      rec.onresult = (event: any) => {
        const transcript = event.results?.[0]?.[0]?.transcript || '';
        if (transcript) {
          setInput(transcript);
        }
        setListening(false);
      };
      rec.onerror = () => setListening(false);
      rec.onend = () => setListening(false);
      recognitionRef.current = rec;
      setListening(true);
      rec.start();
      return;
    }

    if (!mediaRecorderSupported) return;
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
          }
        } finally {
          setTranscribing(false);
        }
      };
      mediaRecorderRef.current = recorder;
      setListening(true);
      recorder.start();
    } catch {
      setListening(false);
    }
  };

  const sendMessage = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const text = input.trim();
    if (!text || loading) return;

    const nextHistory = [...messages, { role: 'user' as const, text }];
    setMessages(nextHistory);
    setInput('');
    setLoading(true);

    try {
      let recentOrdersSummary: Array<{
        orderNumber: string;
        orderStatus: string;
        paymentStatus: string;
        tcsConsignmentNumber?: string;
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
              tcsConsignmentNumber: o.tcsConsignmentNumber,
            };
          });
        } catch {}
      }

      const res = await fetch('/api/ai/assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: text,
          language: assistantLang,
          history: messages.slice(-6),
          catalogContext: products.slice(0, 50).map((p) => ({
            id: p.id,
            code: p.code,
            nameEn: p.nameEn,
            nameUr: p.nameUr,
            categorySlug: p.categorySlug,
            collectionSlug: p.collectionSlug,
            fabric: p.fabric,
            embroidery: p.embroidery,
            retailPrice: p.retailPrice,
            salePrice: p.salePrice,
            stockQuantity: p.stockQuantity,
            isPreOrder: p.isPreOrder,
            expectedAvailability: p.expectedAvailability,
          })),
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
      setMessages((prev) => [...prev, { role: 'model', text: reply }]);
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
          aria-label="Open NikZorah AI Concierge"
          className="fixed bottom-5 end-5 z-40 inline-flex items-center gap-2 px-4 py-3 rounded-full bg-[#0B3B2E] text-[#FAF8F3] dark:bg-[#C5A059] dark:text-[#0A120F] shadow-lg hover:scale-[1.02] transition-transform text-xs font-medium"
        >
          <MessageSquare className="w-4 h-4" />
          <span>NikZorah Concierge</span>
        </button>
      )}

      {aiOpen && (
        <div className="fixed bottom-5 end-5 z-50 w-[92vw] max-w-md h-[540px] max-h-[82vh] bg-[#FAF8F3] dark:bg-[#111C18] border border-[#171717]/15 dark:border-[#C5A059]/30 rounded-xl shadow-2xl flex flex-col overflow-hidden">
          <div className="px-4 py-3 bg-[#0B3B2E] text-[#FAF8F3] dark:bg-[#06281F] flex items-center justify-between gap-2">
            <div>
              <h3 className="font-display text-base font-semibold">NikZorah AI Concierge</h3>
              <p className="text-[11px] text-[#FAF8F3]/75">Verified Catalog · English / اردو / Roman Urdu</p>
            </div>
            <div className="flex items-center gap-1.5">
              {ttsSupported && (
                <button
                  type="button"
                  onClick={() => setTtsEnabled((v) => !v)}
                  title={ttsEnabled ? 'Disable voice reply' : 'Enable voice reply'}
                  className="p-1.5 rounded hover:bg-white/10"
                >
                  {ttsEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
                </button>
              )}
              <button
                type="button"
                onClick={() => setAiOpen(false)}
                aria-label="Close AI assistant"
                className="p-1.5 rounded hover:bg-white/10"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="px-4 py-2 border-b border-[#171717]/10 dark:border-[#F4EFE6]/10 flex items-center justify-between gap-2 text-xs bg-[#F3EFE6] dark:bg-[#0E1814]">
            <div className="flex items-center gap-1">
              {(['en', 'ur', 'roman-ur'] as const).map((lng) => (
                <button
                  key={lng}
                  type="button"
                  onClick={() => setAssistantLang(lng)}
                  className={`px-2 py-1 rounded text-[11px] font-medium ${
                    assistantLang === lng
                      ? 'bg-[#0B3B2E] text-[#FAF8F3] dark:bg-[#C5A059] dark:text-[#0A120F]'
                      : 'text-[#5C5852] dark:text-[#A6A196]'
                  }`}
                >
                  {lng === 'en' ? 'English' : lng === 'ur' ? 'اردو' : 'Roman Urdu'}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2">
              <Link
                to="/account/support"
                onClick={() => setAiOpen(false)}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-[#0B3B2E] dark:text-[#C5A059] hover:underline"
              >
                <Headphones className="w-3 h-3" />
                <span>Human Support</span>
              </Link>
              <a
                href={`https://wa.me/92${publicSettings.whatsappNumber.replace(/^0/, '')}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[11px] font-medium text-[#0B3B2E] dark:text-[#C5A059] hover:underline"
              >
                <MessageCircle className="w-3 h-3" />
                <span>WhatsApp</span>
              </a>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-3">
            {messages.map((m, idx) => (
              <div key={idx} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                <div
                  className={`max-w-[85%] rounded-lg px-3.5 py-2.5 text-xs leading-relaxed whitespace-pre-wrap ${
                    m.role === 'user'
                      ? 'bg-[#0B3B2E] text-[#FAF8F3] dark:bg-[#C5A059] dark:text-[#0A120F]'
                      : 'bg-white dark:bg-[#0E1814] border border-[#171717]/10 dark:border-[#F4EFE6]/10'
                  }`}
                >
                  {m.text}
                </div>
              </div>
            ))}
            {loading && (
              <div className="text-xs text-[#5C5852] dark:text-[#A6A196]">Verifying catalog &amp; details...</div>
            )}
            <div ref={endRef} />
          </div>

          <form
            onSubmit={sendMessage}
            className="p-3 border-t border-[#171717]/10 dark:border-[#F4EFE6]/10 flex items-center gap-2 bg-white dark:bg-[#0E1814]"
          >
            {speechSupported || mediaRecorderSupported ? (
              <button
                type="button"
                onClick={toggleVoiceInput}
                disabled={transcribing}
                aria-label="Voice input"
                title={listening ? 'Stop listening' : 'Speak in English or Urdu'}
                className={`p-2 rounded-md border ${
                  listening
                    ? 'bg-red-600 text-white border-red-600'
                    : 'border-[#171717]/15 dark:border-[#F4EFE6]/15 hover:bg-[#F3EFE6] dark:hover:bg-[#111C18]'
                }`}
              >
                {listening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
              </button>
            ) : (
              <span className="text-[10px] text-[#5C5852] dark:text-[#A6A196] px-1">Text Mode</span>
            )}
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={
                transcribing
                  ? 'Transcribing voice...'
                  : assistantLang === 'ur'
                  ? 'سوٹ، قیمت یا آرڈر کے بارے میں پوچھیں...'
                  : 'Ask about suits, fabrics, or orders...'
              }
              className="flex-1 bg-transparent text-xs outline-none px-2 py-1.5"
            />
            <button
              type="submit"
              disabled={loading || !input.trim()}
              className="p-2 rounded-md bg-[#0B3B2E] text-[#FAF8F3] dark:bg-[#C5A059] dark:text-[#0A120F] disabled:opacity-40"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
        </div>
      )}
    </>
  );
};
