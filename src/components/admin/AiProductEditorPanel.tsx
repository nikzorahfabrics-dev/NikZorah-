import React, { useState } from 'react';
import { Sparkles, Wand2, Check, X, Loader2 } from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { editProductWithAiService } from '../../services/aiProductVisionService';

export const PRESET_AI_EDITOR_COMMANDS = [
  'Polish title and description in English and Urdu.',
  'Extract key product features from provided details.',
  'Create a short 1-2 sentence summary (EN & UR).',
  'Write a clear social media caption (EN & UR).',
  'Organize provided details cleanly without inventing facts.',
  'Suggest simple product tags.',
];

export interface AiProductEditUpdates {
  summaryNote?: string;
  nameEn?: string | null;
  nameUr?: string | null;
  shortDescriptionEn?: string | null;
  shortDescriptionUr?: string | null;
  descriptionEn?: string | null;
  descriptionUr?: string | null;
  marketingDescriptionEn?: string | null;
  marketingDescriptionUr?: string | null;
  features?: string[] | null;
  shirtFabric?: string | null;
  dupattaFabric?: string | null;
  trouserFabric?: string | null;
  fabric?: string | null;
  fabricQuality?: string | null;
  fabricDetails?: string | null;
  fabricMeasurements?: string | null;
  tags?: string[] | null;
}

export const AiProductEditorPanel: React.FC<{
  productDraft: Record<string, unknown>;
  originalSupplierDetails?: string;
  onApplyUpdates: (updates: AiProductEditUpdates) => Promise<void> | void;
  onClose?: () => void;
  title?: string;
  applyButtonLabel?: string;
}> = ({
  productDraft,
  originalSupplierDetails = '',
  onApplyUpdates,
  onClose,
  title,
  applyButtonLabel,
}) => {
  const { user, language, showToast } = useApp();
  const isUr = language === 'ur';
  const resolvedTitle = title || (isUr ? 'AI پروڈکٹ ایڈیٹر' : 'AI Product Editor');
  const resolvedApplyLabel = applyButtonLabel || (isUr ? 'AI تبدیلیاں لاگو کریں' : 'Apply AI Changes');
  const [command, setCommand] = useState(PRESET_AI_EDITOR_COMMANDS[0]);
  const [customCommand, setCustomCommand] = useState('');
  const [running, setRunning] = useState(false);
  const [applying, setApplying] = useState(false);
  const [pendingUpdates, setPendingUpdates] = useState<AiProductEditUpdates | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const runCommand = async (cmdToRun: string) => {
    const cleanCmd = cmdToRun.trim();
    if (!cleanCmd) return;
    if (!user) {
      showToast('Sign in as NikZorah admin first.', 'error');
      return;
    }

    setRunning(true);
    setErrorMsg(null);
    setPendingUpdates(null);
    try {
      const data = await editProductWithAiService({
        user,
        command: cleanCmd,
        productDraft,
        originalSupplierDetails,
      });
      setPendingUpdates(data.updates || null);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'AI Product Editor could not process this request.';
      setErrorMsg(msg);
    } finally {
      setRunning(false);
    }
  };

  const handleApply = async () => {
    if (!pendingUpdates) return;
    setApplying(true);
    try {
      await onApplyUpdates(pendingUpdates);
      setPendingUpdates(null);
    } finally {
      setApplying(false);
    }
  };

  const previewEntries = pendingUpdates
    ? Object.entries(pendingUpdates).filter(([key, val]) => {
        if (key === 'summaryNote') return false;
        if (val === null || val === undefined) return false;
        if (Array.isArray(val)) return val.length > 0;
        return String(val).trim().length > 0;
      })
    : [];

  return (
    <div className="rounded-2xl bg-white dark:bg-[#161B22] border border-[#E5E7EB] dark:border-white/10 p-5 space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-lg bg-[#EEF2FF] text-[#6366F1] dark:bg-[#6366F1]/20 dark:text-[#A5B4FC] flex items-center justify-center">
            <Wand2 className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-[#1E242B] dark:text-white">{resolvedTitle}</h3>
            <p className="text-[11px] text-[#64748B]">
              {isUr
                ? 'صرف فراہم کردہ تفصیلات استعمال کرتے ہوئے انگریزی اور اردو میں وضاحت، فیچرز یا ٹیگز بہتر بنائیں۔'
                : 'Refine descriptions, features, or tags in English and Urdu using only supplied product facts.'}
            </p>
          </div>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close AI Editor"
            className="p-1.5 rounded-lg text-[#64748B] hover:bg-[#F8F9FB] dark:hover:bg-white/5"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Preset Command Chips */}
      <div className="flex flex-wrap gap-1.5">
        {PRESET_AI_EDITOR_COMMANDS.map((preset) => (
          <button
            key={preset}
            type="button"
            disabled={running}
            onClick={() => {
              setCommand(preset);
              runCommand(preset);
            }}
            className={`px-2.5 py-1.5 rounded-lg text-[11px] font-medium border transition-colors ${
              command === preset
                ? 'border-[#6366F1] bg-[#EEF2FF] text-[#4F46E5] dark:bg-[#6366F1]/20 dark:text-[#A5B4FC]'
                : 'border-[#E5E7EB] dark:border-white/10 text-[#475569] dark:text-[#9CA3AF] hover:border-[#6366F1]'
            }`}
          >
            {preset}
          </button>
        ))}
      </div>

      {/* Custom Command Input */}
      <div className="flex flex-col sm:flex-row gap-2">
        <input
          type="text"
          value={customCommand}
          onChange={(e) => setCustomCommand(e.target.value)}
          placeholder={
            isUr
              ? 'اپنی ہدایت لکھیں (مثلاً انگریزی اور اردو دونوں میں مختصر خلاصہ بنائیں)...'
              : 'Or type a custom AI instruction (e.g. Refine both English and Urdu summaries cleanly)...'
          }
          className="flex-1 px-3 py-2 text-xs rounded-lg border border-[#E5E7EB] dark:border-white/10 bg-[#F8F9FB] dark:bg-[#0D1117] text-[#1E242B] dark:text-white focus:outline-none focus:border-[#6366F1]"
        />
        <button
          type="button"
          disabled={running || (!customCommand.trim() && !command)}
          onClick={() => runCommand(customCommand.trim() || command)}
          className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[#6366F1] hover:bg-[#4F46E5] text-white disabled:opacity-50 whitespace-nowrap"
        >
          {running ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
          <span>{running ? (isUr ? 'AI کام کر رہا ہے...' : 'Running AI...') : isUr ? 'AI چلائیں' : 'Run AI Command'}</span>
        </button>
      </div>

      {errorMsg && (
        <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-700/50 text-xs text-amber-800 dark:text-amber-300">
          {errorMsg}
        </div>
      )}

      {pendingUpdates && (
        <div className="p-4 rounded-xl bg-[#F8F9FB] dark:bg-[#0D1117] border border-[#6366F1]/30 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-semibold text-[#1E242B] dark:text-white">
              {isUr ? 'AI تجویز: ' : 'AI Suggestion: '}
              {pendingUpdates.summaryNote || (isUr ? 'لاگو کرنے کے لیے تیار' : 'Ready to apply')}
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setPendingUpdates(null)}
                className="px-3 py-1.5 rounded-lg border border-[#E5E7EB] dark:border-white/10 text-[#64748B]"
              >
                {isUr ? 'منسوخ کریں' : 'Discard'}
              </button>
              <button
                type="button"
                disabled={applying || previewEntries.length === 0}
                onClick={handleApply}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold disabled:opacity-50"
              >
                <Check className="w-3.5 h-3.5" />
                <span>{applying ? (isUr ? 'لاگو ہو رہا ہے...' : 'Applying...') : resolvedApplyLabel}</span>
              </button>
            </div>
          </div>

          <div className="space-y-2 max-h-64 overflow-y-auto">
            {previewEntries.map(([field, value]) => (
              <div
                key={field}
                className="p-2.5 rounded-lg bg-white dark:bg-[#161B22] border border-[#E5E7EB] dark:border-white/10"
              >
                <p className="text-[10px] font-semibold uppercase tracking-wider text-[#6366F1] mb-1">
                  {field}
                </p>
                <p
                  className="text-xs text-[#1E242B] dark:text-slate-200 whitespace-pre-line"
                  dir={field.endsWith('Ur') ? 'rtl' : 'ltr'}
                >
                  {Array.isArray(value) ? value.join(', ') : String(value)}
                </p>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
