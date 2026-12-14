import { useEffect, useState } from 'react';
import { Github, GitBranch, CheckCircle2, XCircle, ArrowLeftCircle } from 'lucide-react';
import { supabase } from '../lib/supabase';
import type { GithubUpdate } from '../lib/types';
import { formatDateTime, logAudit } from '../lib/helpers';

const STAGES: GithubUpdate['stage'][] = [
  'verify',
  'secrets_scan',
  'static_analysis',
  'deps_check',
  'tests',
  'backtest',
  'paper',
  'approval',
  'deployed',
];

const STAGE_LABEL: Record<GithubUpdate['stage'], string> = {
  verify: 'التحقق من المصدر',
  secrets_scan: 'فحص الأسرار',
  static_analysis: 'تحليل ثابت للكود',
  deps_check: 'فحص الاعتماديات',
  tests: 'الاختبارات',
  backtest: 'اختبار تاريخي',
  paper: 'Paper Trading',
  approval: 'موافقة إدارية',
  deployed: 'نشر مثبت قابل للرجوع',
};

const STATUS_LABEL: Record<GithubUpdate['status'], string> = {
  pending: 'قيد التنفيذ',
  passed: 'اجتاز',
  failed: 'فشل',
  approved: 'معتمد',
  deployed: 'منشور',
};

const STATUS_STYLE: Record<GithubUpdate['status'], string> = {
  pending: 'bg-amber-500/15 text-amber-400',
  passed: 'bg-emerald-500/15 text-emerald-400',
  failed: 'bg-red-500/15 text-red-400',
  approved: 'bg-sky-500/15 text-sky-400',
  deployed: 'bg-emerald-500/15 text-emerald-400',
};

export function GithubSection() {
  const [updates, setUpdates] = useState<GithubUpdate[]>([]);
  const [title, setTitle] = useState('');
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);

  const load = () => {
    supabase.from('github_updates').select('*').order('created_at', { ascending: false }).then(({ data }) => {
      if (data) setUpdates(data as GithubUpdate[]);
    });
  };

  useEffect(load, []);

  const addUpdate = async () => {
    if (!title.trim()) return;
    if (url.trim()) {
      try {
        const parsed = new URL(url.trim());
        if (parsed.protocol !== 'https:' || parsed.hostname !== 'github.com') {
          return alert('رابط المصدر يجب أن يكون رابط HTTPS على github.com.');
        }
      } catch {
        return alert('رابط المصدر غير صالح.');
      }
    }
    setBusy(true);
    const { error } = await supabase
      .from('github_updates')
      .insert({ title: title.trim(), source_url: url.trim() || null, stage: 'verify', status: 'pending' });
    setBusy(false);
    if (error) return alert('تعذر الإنشاء: ' + error.message);
    await logAudit('github', `بدأت معالجة تحديث جديد: ${title.trim()}`);
    setTitle(''); setUrl('');
    load();
  };

  const advance = async (u: GithubUpdate) => {
    const idx = STAGES.indexOf(u.stage);
    const nextStage = STAGES[idx + 1];
    if (!nextStage) return;
    // This console is a manual release checklist. It does not run CI checks
    // itself, so the audit trail must not claim that automated checks passed.
    let status: GithubUpdate['status'] = 'passed';
    let notes: string | null = 'أكّد المشغّل إكمال هذه المرحلة يدويًا.';
    if (nextStage === 'approval') {
      status = 'pending';
      notes = 'بانتظار موافقة إدارية صريحة.';
    }
    if (nextStage === 'deployed') {
      status = 'deployed';
      notes = 'أكّد المشغّل نشر نسخة مثبتة قابلة للرجوع.';
    }
    await supabase.from('github_updates').update({ stage: nextStage, status, notes }).eq('id', u.id);
    await logAudit('github', `التحديث «${u.title}» وصل إلى مرحلة ${STAGE_LABEL[nextStage]}`, nextStage === 'deployed' ? 'warning' : 'info');
    load();
  };

  const fail = async (u: GithubUpdate) => {
    await supabase.from('github_updates').update({ status: 'failed', notes: 'رُفض في هذه المرحلة يدويًا.' }).eq('id', u.id);
    await logAudit('github', `فشل التحديث «${u.title}» في مرحلة ${STAGE_LABEL[u.stage]}`, 'warning');
    load();
  };

  const approve = async (u: GithubUpdate) => {
    await supabase.from('github_updates').update({ status: 'passed', notes: 'تمت الموافقة الإدارية؛ يمكن الآن تأكيد النشر.' }).eq('id', u.id);
    await logAudit('github', `موافقة إدارية على التحديث «${u.title}»`, 'critical');
    load();
  };

  return (
    <div className="space-y-6">
      <div className="card">
        <h3 className="font-bold mb-4 flex items-center gap-2"><Github size={18} /> إضافة تحديث أو استراتيجية جديدة</h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="label">العنوان</label>
            <input className="input" placeholder="مثال: استراتيجية التراجع v2" value={title} onChange={(e) => setTitle(e.target.value)} />
          </div>
          <div>
            <label className="label">رابط المصدر (GitHub)</label>
            <input className="input" placeholder="https://github.com/…" value={url} onChange={(e) => setUrl(e.target.value)} dir="ltr" />
          </div>
        </div>
        <button className="btn-primary mt-4" onClick={addUpdate} disabled={busy || !title.trim()}>بدء المعالجة</button>
      </div>

      <div className="space-y-4">
        {updates.map((u) => {
          const stageIdx = STAGES.indexOf(u.stage);
          return (
            <div key={u.id} className="card">
              <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
                <div>
                  <h4 className="font-bold flex items-center gap-2">
                    <GitBranch size={16} className="text-emerald-400" />
                    {u.title}
                  </h4>
                  {u.source_url && (
                    <a href={u.source_url} target="_blank" rel="noreferrer" className="text-xs text-sky-400 hover:underline" dir="ltr">
                      {u.source_url}
                    </a>
                  )}
                  <p className="text-[11px] text-slate-500 mt-1">{formatDateTime(u.created_at)}</p>
                </div>
                <span className={`badge ${STATUS_STYLE[u.status]}`}>{STATUS_LABEL[u.status]}</span>
              </div>

              <div className="flex flex-wrap gap-1.5 mb-4">
                {STAGES.map((stage, i) => {
                  const done = i < stageIdx || (u.status === 'deployed' && stage === 'deployed');
                  const current = i === stageIdx && u.status !== 'deployed';
                  return (
                    <span
                      key={stage}
                      className={`badge ${
                        current
                          ? u.status === 'failed' ? 'bg-red-500/20 text-red-300' : 'bg-amber-500/20 text-amber-300'
                          : done ? 'bg-emerald-500/15 text-emerald-400' : 'bg-dark-800 text-slate-600'
                      }`}
                    >
                      {done ? '✓ ' : current ? '● ' : ''}{STAGE_LABEL[stage]}
                    </span>
                  );
                })}
              </div>

              {u.notes && <p className="text-xs text-slate-400 mb-3">{u.notes}</p>}

              <div className="flex flex-wrap gap-2">
                {u.status === 'passed' && u.stage !== 'deployed' && (
                  <button className="btn-primary text-xs" onClick={() => advance(u)}>
                    <ArrowLeftCircle size={14} />
                    نقل إلى المرحلة التالية
                  </button>
                )}
                {u.stage === 'approval' && u.status === 'pending' && (
                  <button className="btn-primary text-xs" onClick={() => approve(u)}>
                    <CheckCircle2 size={14} />
                    منح الموافقة الإدارية
                  </button>
                )}
                {u.status !== 'failed' && u.status !== 'deployed' && (
                  <button className="btn-danger text-xs" onClick={() => fail(u)}>
                    <XCircle size={14} />
                    إيقاف ورفض
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
