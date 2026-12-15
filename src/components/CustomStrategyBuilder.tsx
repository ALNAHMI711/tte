import { useRef, useState } from 'react';
import { Blocks, Download, Play, Plus, Upload, X } from 'lucide-react';
import { fetchMarketData, formatNumber } from '../lib/helpers';
import { periodsPerYearForTimeframe, type StrategyBacktestResult } from '../lib/strategyEngine';
import {
  MAX_IMPORT_CHARS,
  MAX_RULES_PER_SIDE,
  RULE_LABELS,
  defaultRule,
  describeRules,
  loadCustomStrategy,
  parseCustomStrategy,
  parseCustomStrategyJson,
  ruleNeedsPeriod2,
  ruleNeedsThreshold,
  runCustomBacktest,
  saveCustomStrategy,
  type CustomStrategyConfig,
  type RuleLogic,
  type RuleType,
  type StrategyRule,
} from '../lib/customStrategy';

interface Props {
  symbol: string;
  timeframe: string;
  feePct: number;
  slippagePct: number;
  onApply: (config: CustomStrategyConfig) => void;
}

function RuleEditor({
  rules, onChange, label,
}: {
  rules: StrategyRule[];
  onChange: (rules: StrategyRule[]) => void;
  label: string;
}) {
  const update = (index: number, patch: Partial<StrategyRule>) => {
    onChange(rules.map((rule, i) => (i === index ? { ...rule, ...patch } : rule)));
  };
  return (
    <div className="space-y-2">
      {rules.map((rule, index) => (
        <div key={index} className="flex flex-wrap items-end gap-2 rounded-xl bg-dark-800 p-2">
          <div className="flex-1 min-w-44">
            <label className="label" htmlFor={`${label}-type-${index}`}>القاعدة {index + 1}</label>
            <select
              id={`${label}-type-${index}`}
              className="input text-xs"
              value={rule.type}
              onChange={(e) => update(index, defaultRule(e.target.value as RuleType))}
            >
              {(Object.keys(RULE_LABELS) as RuleType[]).map((type) => (
                <option key={type} value={type}>{RULE_LABELS[type]}</option>
              ))}
            </select>
          </div>
          <div className="w-20">
            <label className="label" htmlFor={`${label}-period-${index}`}>الفترة</label>
            <input
              id={`${label}-period-${index}`} className="input text-xs" type="number"
              min="2" max="200" step="1" value={rule.period}
              onChange={(e) => update(index, { period: Number(e.target.value) })}
            />
          </div>
          {ruleNeedsPeriod2(rule.type) && (
            <div className="w-20">
              <label className="label" htmlFor={`${label}-period2-${index}`}>بطيئة</label>
              <input
                id={`${label}-period2-${index}`} className="input text-xs" type="number"
                min="3" max="300" step="1" value={rule.period2 ?? ''}
                onChange={(e) => update(index, { period2: Number(e.target.value) })}
              />
            </div>
          )}
          {ruleNeedsThreshold(rule.type) && (
            <div className="w-24">
              <label className="label" htmlFor={`${label}-threshold-${index}`}>
                {rule.type.startsWith('supertrend') ? 'المضاعف' : 'الحد'}
              </label>
              <input
                id={`${label}-threshold-${index}`} className="input text-xs" type="number"
                step="any" value={rule.threshold ?? ''}
                onChange={(e) => update(index, { threshold: Number(e.target.value) })}
              />
            </div>
          )}
          <button
            type="button"
            className="btn-ghost text-xs !px-2"
            onClick={() => onChange(rules.filter((_, i) => i !== index))}
            disabled={label === 'entry' && rules.length <= 1}
            aria-label={`حذف قاعدة ${label === 'entry' ? 'الدخول' : 'الخروج'} ${index + 1}`}
          >
            <X size={14} />
          </button>
        </div>
      ))}
      {rules.length < MAX_RULES_PER_SIDE && (
        <button
          type="button"
          className="btn-ghost text-xs"
          onClick={() => onChange([...rules, defaultRule(label === 'entry' ? 'rsi_above' : 'rsi_cross_down')])}
        >
          <Plus size={14} /> إضافة قاعدة
        </button>
      )}
    </div>
  );
}

export function CustomStrategyBuilder({ symbol, timeframe, feePct, slippagePct, onApply }: Props) {
  const [config, setConfig] = useState<CustomStrategyConfig>(() => (
    loadCustomStrategy(typeof window === 'undefined' ? null : window.localStorage)
  ));
  const [result, setResult] = useState<StrategyBacktestResult | null>(null);
  const [meta, setMeta] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  const patch = (next: Partial<CustomStrategyConfig>) => {
    setConfig((prev) => ({ ...prev, ...next }));
    setResult(null);
  };

  const validated = (): CustomStrategyConfig | null => {
    const clean = parseCustomStrategy(config);
    if (!clean) {
      setError('تحقق من القواعد: فترات صحيحة بين 2 و200، الفترة البطيئة أكبر من السريعة، وحدود ضمن نطاق كل مؤشر، ونسب بين 0 و100.');
      return null;
    }
    setError('');
    return clean;
  };

  const save = () => {
    const clean = validated();
    if (!clean) return;
    const ok = saveCustomStrategy(window.localStorage, clean);
    setMessage(ok ? 'حُفظت الاستراتيجية المخصصة في هذا المتصفح فقط.' : 'تعذر الحفظ في هذا المتصفح.');
  };

  const exportJson = () => {
    const clean = validated();
    if (!clean) return;
    const blob = new Blob([JSON.stringify(clean, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'tte-custom-strategy.json';
    link.click();
    URL.revokeObjectURL(url);
  };

  const importJson = async (file: File) => {
    if (file.size > MAX_IMPORT_CHARS) {
      setError(`ملف الاستيراد أكبر من الحد المسموح (${MAX_IMPORT_CHARS} حرف).`);
      return;
    }
    const clean = parseCustomStrategyJson(await file.text());
    if (!clean) {
      setError('ملف غير صالح: يجب أن يكون JSON استراتيجية مخصصة بقواعد ونطاقات صحيحة. لم يُغيَّر شيء.');
      return;
    }
    setConfig(clean);
    setResult(null);
    setError('');
    setMessage(`استُوردت «${clean.name}» بعد التحقق. راجع القواعد قبل الاختبار أو الحفظ.`);
  };

  const run = async () => {
    const clean = validated();
    if (!clean) return;
    const sym = symbol.trim().toUpperCase();
    if (!/^[A-Z0-9]{5,20}$/.test(sym)) {
      setError('أدخل رمز اختبار صحيحًا في إعدادات الاختبار أعلاه.');
      return;
    }
    setBusy(true);
    setMessage('');
    try {
      const market = await fetchMarketData(sym, timeframe, 500);
      const candles = (market.klines ?? []).slice(0, -1);
      if (candles.length < 60) throw new Error('لا توجد شموع مغلقة كافية للاختبار.');
      const next = runCustomBacktest(candles, clean, {
        feePct,
        slippagePct,
        periodsPerYear: periodsPerYearForTimeframe(timeframe),
      });
      setResult(next);
      setMeta(`${sym} · ${timeframe} · ${candles.length} شمعة مغلقة · رسوم ${feePct}% · انزلاق ${slippagePct}%`);
      setMessage('اكتمل اختبار الاستراتيجية المخصصة. النتيجة تاريخية تحليلية فقط، ولم تُحفظ أو تُفعّل أي استراتيجية.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر إكمال الاختبار.');
    } finally {
      setBusy(false);
    }
  };

  const logicSelect = (value: RuleLogic, onChange: (v: RuleLogic) => void, id: string) => (
    <select id={id} className="input !w-auto text-xs" value={value} onChange={(e) => onChange(e.target.value as RuleLogic)}>
      <option value="all">تحقق الكل (و)</option>
      <option value="any">تحقق أي قاعدة (أو)</option>
    </select>
  );

  return (
    <div className="card">
      <h3 className="font-bold mb-2 flex items-center gap-2">
        <Blocks size={18} className="text-emerald-400" /> منشئ استراتيجية بقواعد قابلة للتركيب
      </h3>
      <p className="text-xs text-slate-500 mb-4">
        ركّب قواعد دخول وخروج من مؤشرات حقيقية واختبرها على شموع مغلقة بالرسوم والانزلاق
        المضبوطين أعلاه. القواعد بيانات فقط بلا كود، وتُحفظ في هذا المتصفح أو تُصدَّر JSON.
        الاختبار لا يفعّل تداولًا ولا يضمن نتيجة مستقبلية.
      </p>
      {message && <p className="mb-3 rounded-xl border border-emerald-600/30 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-300" role="status">{message}</p>}
      {error && <p className="mb-3 rounded-xl border border-red-600/30 bg-red-500/10 px-3 py-2 text-sm text-red-300" role="alert">{error}</p>}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-3 mb-4">
        <div>
          <label className="label" htmlFor="custom-name">اسم الاستراتيجية</label>
          <input id="custom-name" className="input" maxLength={80} value={config.name} onChange={(e) => patch({ name: e.target.value })} />
        </div>
        <div>
          <label className="label" htmlFor="custom-stop">وقف الخسارة %</label>
          <input id="custom-stop" className="input" type="number" min="0" max="100" step="0.1" value={config.stopLossPct} onChange={(e) => patch({ stopLossPct: Number(e.target.value) })} />
        </div>
        <div>
          <label className="label" htmlFor="custom-take">جني الربح %</label>
          <input id="custom-take" className="input" type="number" min="0" max="100" step="0.1" value={config.takeProfitPct} onChange={(e) => patch({ takeProfitPct: Number(e.target.value) })} />
        </div>
        <div>
          <label className="label" htmlFor="custom-trailing">وقف متتبع %</label>
          <input id="custom-trailing" className="input" type="number" min="0" max="100" step="0.1" value={config.trailingStopPct} onChange={(e) => patch({ trailingStopPct: Number(e.target.value) })} />
        </div>
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div>
          <div className="flex items-center justify-between mb-2">
            <h4 className="font-bold text-sm">قواعد الدخول</h4>
            {logicSelect(config.entryLogic, (v) => patch({ entryLogic: v }), 'custom-entry-logic')}
          </div>
          <RuleEditor label="entry" rules={config.entryRules} onChange={(rules) => patch({ entryRules: rules })} />
          <p className="text-[11px] text-slate-500 mt-2">{describeRules(config.entryRules, config.entryLogic)}</p>
        </div>
        <div>
          <div className="flex items-center justify-between mb-2">
            <h4 className="font-bold text-sm">قواعد الخروج</h4>
            {logicSelect(config.exitLogic, (v) => patch({ exitLogic: v }), 'custom-exit-logic')}
          </div>
          <RuleEditor label="exit" rules={config.exitRules} onChange={(rules) => patch({ exitRules: rules })} />
          <p className="text-[11px] text-slate-500 mt-2">{describeRules(config.exitRules, config.exitLogic)}</p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2 mt-4">
        <button type="button" className="btn-primary text-xs" onClick={run} disabled={busy}>
          <Play size={14} /> {busy ? 'جارٍ الاختبار…' : `اختبار على ${symbol || 'الرمز'} ${timeframe}`}
        </button>
        <button type="button" className="btn-ghost text-xs" onClick={save}>حفظ في المتصفح</button>
        <button
          type="button" className="btn-ghost text-xs"
          onClick={() => { const clean = validated(); if (clean) onApply(clean); }}
        >
          ملء نموذج الاستراتيجية بهذه القواعد
        </button>
        <button type="button" className="btn-ghost text-xs" onClick={exportJson}>
          <Download size={14} /> تصدير JSON
        </button>
        <button type="button" className="btn-ghost text-xs" onClick={() => fileRef.current?.click()}>
          <Upload size={14} /> استيراد JSON
        </button>
        <input
          ref={fileRef} type="file" accept="application/json,.json" className="hidden"
          aria-label="استيراد استراتيجية مخصصة JSON"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) void importJson(file);
          }}
        />
      </div>
      {result && (
        <div className="mt-4">
          <p className="text-[11px] text-slate-500 mb-2">{meta}</p>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-center text-xs">
            {[
              ['الصفقات', String(result.total_trades)],
              ['نسبة الفوز', `${result.win_rate}%`],
              ['العائد', `${formatNumber(result.total_return_pct)}%`],
              ['شراء واحتفاظ', `${formatNumber(result.buy_hold_return_pct)}%`],
              ['أقصى تراجع', `${formatNumber(result.max_drawdown_pct)}%`],
              ['عامل الربح', formatNumber(result.profit_factor)],
              ['التوقع/صفقة', `${formatNumber(result.expectancy_pct, 3)}%`],
              ['Sharpe', result.sharpe_ratio === null ? '—' : formatNumber(result.sharpe_ratio)],
            ].map(([label, value]) => (
              <div key={label} className="bg-dark-800 rounded-xl p-3">
                <p className="text-slate-500 mb-1">{label}</p>
                <p className="font-bold">{value}</p>
              </div>
            ))}
          </div>
          {result.trades.length > 0 && (
            <details className="mt-3 text-xs">
              <summary className="cursor-pointer font-semibold text-slate-300">آخر صفقات الاختبار</summary>
              <div className="mt-2 overflow-x-auto">
                <table className="w-full text-center">
                  <thead><tr className="text-slate-500"><th className="p-1">دخول</th><th className="p-1">خروج</th><th className="p-1">العائد</th><th className="p-1">السبب</th></tr></thead>
                  <tbody>
                    {result.trades.slice(-10).map((trade, i) => (
                      <tr key={`${trade.entryIndex}-${trade.exitIndex}-${i}`} className="border-t border-dark-700">
                        <td className="p-1">{formatNumber(trade.entryPrice)}</td>
                        <td className="p-1">{formatNumber(trade.exitPrice)}</td>
                        <td className={`p-1 font-bold ${trade.returnPct >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>{formatNumber(trade.returnPct)}%</td>
                        <td className="p-1">{trade.reason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          )}
        </div>
      )}
    </div>
  );
}
