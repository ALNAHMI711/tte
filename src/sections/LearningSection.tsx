import { useMemo, useState } from 'react';
import { BookOpen, CheckCircle2, GraduationCap, RotateCcw, XCircle } from 'lucide-react';
import {
  LESSONS,
  loadLearningProgress,
  saveLearningProgress,
  summarizeLearning,
  type LearningProgress,
} from '../lib/learning';
import { calculatePositionSize } from '../lib/strategyEngine';
import { formatNumber } from '../lib/helpers';

/**
 * Arabic learning center: short lessons with one interactive quiz each,
 * progress kept only in this browser, and a risk-sizing practice
 * calculator. Descriptive education only — no recommendations.
 */
export function LearningSection() {
  const [progress, setProgress] = useState<LearningProgress>(() =>
    loadLearningProgress(typeof window === 'undefined' ? null : window.localStorage),
  );
  const [openId, setOpenId] = useState<string | null>(LESSONS[0]?.id ?? null);
  const [answers, setAnswers] = useState<Record<string, number>>({});

  const [balance, setBalance] = useState('1000');
  const [riskPct, setRiskPct] = useState('1');
  const [entry, setEntry] = useState('100');
  const [stop, setStop] = useState('95');
  const sizing = useMemo(
    () =>
      calculatePositionSize(
        Number(balance),
        Number(riskPct),
        Number(entry),
        Number(stop),
      ),
    [balance, riskPct, entry, stop],
  );

  const summary = summarizeLearning(progress);

  const answerQuiz = (lessonId: string, optionIndex: number, correctIndex: number) => {
    setAnswers((prev) => ({ ...prev, [lessonId]: optionIndex }));
    setProgress((prev) => {
      const next: LearningProgress = {
        ...prev,
        [lessonId]: { completedAt: Date.now(), correct: optionIndex === correctIndex },
      };
      saveLearningProgress(
        typeof window === 'undefined' ? null : window.localStorage,
        next,
      );
      return next;
    });
  };

  const resetProgress = () => {
    setProgress({});
    setAnswers({});
    saveLearningProgress(
      typeof window === 'undefined' ? null : window.localStorage,
      {},
    );
  };

  return (
    <div className="space-y-6">
      <div className="card">
        <h3 className="font-bold mb-2 flex items-center gap-2">
          <GraduationCap size={18} className="text-emerald-400" aria-hidden="true" />
          مركز التعلم
        </h3>
        <p className="text-sm text-slate-400 mb-4">
          دروس قصيرة بالعربية مع تمرين تفاعلي لكل درس. المحتوى تعليمي وصفي
          فقط، وليس توصية بشراء أو بيع أي أصل، ولا يضمن أي نتيجة. تقدمك
          يُحفظ في هذا المتصفح فقط.
        </p>
        <div
          className="h-2.5 rounded-full bg-dark-800 overflow-hidden"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={summary.percent}
          aria-label="تقدم الدروس"
        >
          <div
            className="h-full bg-emerald-500 transition-all"
            style={{ width: `${summary.percent}%` }}
          />
        </div>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
          <span>
            أكملت {summary.completed} من {summary.total} دروس
            {summary.completed > 0 && ` — إجابات صحيحة: ${summary.correct}`}
          </span>
          {summary.completed > 0 && (
            <button type="button" className="btn-ghost text-xs px-2 py-1" onClick={resetProgress}>
              <RotateCcw size={12} aria-hidden="true" />
              إعادة التقدم
            </button>
          )}
        </div>
      </div>

      <div className="space-y-3">
        {LESSONS.map((lesson, index) => {
          const entryProgress = progress[lesson.id];
          const chosen = answers[lesson.id];
          const open = openId === lesson.id;
          return (
            <div key={lesson.id} className="card !p-0 overflow-hidden">
              <button
                type="button"
                className="w-full flex items-center gap-3 px-5 py-4 text-right"
                onClick={() => setOpenId(open ? null : lesson.id)}
                aria-expanded={open}
              >
                <span className="badge bg-dark-800 text-slate-300">{index + 1}</span>
                <span className="flex-1">
                  <span className="block font-bold text-sm">{lesson.title}</span>
                  <span className="block text-[11px] text-slate-500">
                    {lesson.minutes} دقائق تقريبًا
                  </span>
                </span>
                {entryProgress &&
                  (entryProgress.correct ? (
                    <CheckCircle2 size={18} className="text-emerald-400" aria-label="أكملت التمرين بنجاح" />
                  ) : (
                    <XCircle size={18} className="text-amber-400" aria-label="أكملت التمرين، راجع الشرح" />
                  ))}
              </button>
              {open && (
                <div className="px-5 pb-5 space-y-4">
                  <p className="text-sm text-slate-300">{lesson.summary}</p>
                  <ul className="list-disc pr-5 space-y-1.5 text-sm text-slate-400">
                    {lesson.points.map((point) => (
                      <li key={point}>{point}</li>
                    ))}
                  </ul>
                  <fieldset className="rounded-2xl border border-dark-700 bg-dark-800/60 p-4">
                    <legend className="px-1 text-sm font-bold flex items-center gap-2">
                      <BookOpen size={14} className="text-sky-400" aria-hidden="true" />
                      تمرين سريع
                    </legend>
                    <p className="text-sm mb-3">{lesson.quiz.question}</p>
                    <div className="flex flex-wrap gap-2">
                      {lesson.quiz.options.map((option, optionIndex) => {
                        const isChosen = chosen === optionIndex;
                        const isCorrect = optionIndex === lesson.quiz.correctIndex;
                        return (
                          <button
                            key={option}
                            type="button"
                            aria-pressed={isChosen}
                            onClick={() => answerQuiz(lesson.id, optionIndex, lesson.quiz.correctIndex)}
                            className={`btn text-xs ${
                              chosen === undefined
                                ? 'btn-ghost'
                                : isCorrect
                                  ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                                  : isChosen
                                    ? 'bg-red-500/20 text-red-300 border border-red-500/40'
                                    : 'btn-ghost opacity-60'
                            }`}
                          >
                            {option}
                          </button>
                        );
                      })}
                    </div>
                    {chosen !== undefined && (
                      <p className="mt-3 text-xs text-slate-300" role="status">
                        {chosen === lesson.quiz.correctIndex ? 'صحيح. ' : 'ليست الإجابة الصحيحة. '}
                        {lesson.quiz.explanation}
                      </p>
                    )}
                  </fieldset>
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="card">
        <h3 className="font-bold mb-2">تمرين عملي: حاسبة حجم الصفقة بالمخاطرة</h3>
        <p className="text-xs text-slate-500 mb-4">
          جرّب أرقامًا افتراضية: الخسارة المخططة عند وقف الخسارة هي مبلغ
          المخاطرة، قبل الرسوم والانزلاق. هذه أداة تعليمية لا تنفذ أي أمر.
        </p>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label className="label" htmlFor="learn-balance">رصيد تجريبي ($)</label>
            <input id="learn-balance" className="input" type="number" min="0" step="any" value={balance} onChange={(e) => setBalance(e.target.value)} />
          </div>
          <div>
            <label className="label" htmlFor="learn-risk">المخاطرة %</label>
            <input id="learn-risk" className="input" type="number" min="0" max="10" step="any" value={riskPct} onChange={(e) => setRiskPct(e.target.value)} />
          </div>
          <div>
            <label className="label" htmlFor="learn-entry">سعر الدخول</label>
            <input id="learn-entry" className="input" type="number" min="0" step="any" value={entry} onChange={(e) => setEntry(e.target.value)} />
          </div>
          <div>
            <label className="label" htmlFor="learn-stop">وقف الخسارة</label>
            <input id="learn-stop" className="input" type="number" min="0" step="any" value={stop} onChange={(e) => setStop(e.target.value)} />
          </div>
        </div>
        {sizing.errors.length > 0 ? (
          <p className="mt-3 text-xs text-amber-300" role="status">{sizing.errors.join(' ')}</p>
        ) : (
          <dl className="mt-4 grid grid-cols-2 lg:grid-cols-4 gap-3 text-sm">
            <div className="rounded-xl bg-dark-800 px-3 py-2">
              <dt className="text-[11px] text-slate-500">مبلغ المخاطرة</dt>
              <dd className="font-bold" dir="ltr">${formatNumber(sizing.riskAmount)}</dd>
            </div>
            <div className="rounded-xl bg-dark-800 px-3 py-2">
              <dt className="text-[11px] text-slate-500">الكمية</dt>
              <dd className="font-bold" dir="ltr">{formatNumber(sizing.quantity, 6)}</dd>
            </div>
            <div className="rounded-xl bg-dark-800 px-3 py-2">
              <dt className="text-[11px] text-slate-500">قيمة الصفقة</dt>
              <dd className="font-bold" dir="ltr">${formatNumber(sizing.notional)}</dd>
            </div>
            <div className="rounded-xl bg-dark-800 px-3 py-2">
              <dt className="text-[11px] text-slate-500">مسافة الوقف</dt>
              <dd className="font-bold" dir="ltr">{formatNumber(sizing.stopDistancePct)}%</dd>
            </div>
          </dl>
        )}
      </div>
    </div>
  );
}
