import { useEffect, useState } from 'react';
import type { Alert, AuditLog, MarketDataResponse, SystemState } from './types';
import { supabase, supabaseConfig } from './supabase';
import { fetchWithTimeout } from './http';

export async function logAudit(
  category: string,
  action: string,
  severity: 'info' | 'warning' | 'critical' = 'info',
  details?: Record<string, unknown>
) {
  const { error } = await supabase
    .from('audit_logs')
    .insert({ category, action, severity, details: details ?? null });
  if (error) console.error('audit log failed:', error.message);
}

export async function raiseAlert(title: string, message: string, severity: Alert['severity'] = 'info') {
  const { error } = await supabase.from('alerts').insert({ title, message, severity });
  if (error) console.error('alert failed:', error.message);
}

export function useSystemState() {
  const [state, setState] = useState<SystemState | null>(null);

  useEffect(() => {
    let cancelled = false;
    // Unique key per mount: re-mounting with the same key would return the
    // already-subscribed channel and throw "callbacks after subscribe()".
    const channelKey = `system-state-changes-${Math.random().toString(36).slice(2)}`;

    supabase
      .from('system_state')
      .select('id, mode, kill_switch, live_trading_enabled, updated_at')
      .eq('id', 1)
      .maybeSingle()
      .then(({ data }) => {
        if (!cancelled && data) setState(data as SystemState);
      });

    const channel = supabase
      .channel(channelKey)
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'system_state' },
        (payload) => setState(payload.new as SystemState)
      )
      .subscribe();

    return () => {
      cancelled = true;
      supabase.removeChannel(channel);
    };
  }, []);

  return state;
}

export function useUnreadAlerts() {
  const [alerts, setAlerts] = useState<Alert[]>([]);

  useEffect(() => {
    supabase
      .from('alerts')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(20)
      .then(({ data }) => {
        if (data) setAlerts(data as Alert[]);
      });
  }, []);

  return alerts;
}

export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('ar', {
    dateStyle: 'medium',
    timeStyle: 'short',
    numberingSystem: 'latn',
  });
}

export function formatNumber(n: number | null | undefined, digits = 2): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—';
  return n.toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

export const MODE_LABELS: Record<SystemState['mode'], string> = {
  paper: 'تداول تجريبي',
  ready: 'جاهز',
  live: 'تداول حقيقي',
  emergency: 'إيقاف طوارئ',
};

export const MODE_COLORS: Record<SystemState['mode'], string> = {
  paper: 'bg-emerald-500/15 text-emerald-400',
  ready: 'bg-amber-500/15 text-amber-400',
  live: 'bg-red-500/15 text-red-400',
  emergency: 'bg-red-700/25 text-red-300',
};

export function useRecentAudit(limit = 10) {
  const [logs, setLogs] = useState<AuditLog[]>([]);
  useEffect(() => {
    supabase
      .from('audit_logs')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(limit)
      .then(({ data }) => {
        if (data) setLogs(data as AuditLog[]);
      });
  }, [limit]);
  return logs;
}

export async function fetchMarketData(
  symbol?: string,
  timeframe = '1h',
  limit = 60,
): Promise<MarketDataResponse> {
  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData.session?.access_token;
  if (!token) throw new Error('يلزم تسجيل الدخول لجلب بيانات السوق.');

  const params = new URLSearchParams({ timeframe, limit: String(limit) });
  if (symbol) params.set('symbol', symbol);
  const response = await fetchWithTimeout(
    `${supabaseConfig.url}/functions/v1/market-data?${params}`,
    {
      method: symbol ? 'GET' : 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        apikey: supabaseConfig.anonKey,
      },
    },
  );
  const body = await response.json().catch(() => null) as MarketDataResponse | null;
  if (!response.ok || !body || body.error) {
    throw new Error(body?.error ?? `تعذر جلب بيانات السوق (${response.status}).`);
  }
  return body;
}

// Background heartbeat: keeps price alerts, pending limit-order activation, and
// the automatic circuit breaker working while the authenticated console is open.
export function useMarketHeartbeat(intervalMs = 60_000) {
  useEffect(() => {
    let cancelled = false;
    let inFlight = false;

    const beat = async () => {
      // Avoid overlapping requests and do not spend API quota while the
      // operator tab is hidden. A fresh beat runs when it becomes visible.
      if (cancelled || inFlight || document.visibilityState !== 'visible') return;
      inFlight = true;
      try {
        await fetchMarketData();
      } catch {
        // The visible sections surface their own errors; heartbeat is silent.
      } finally {
        inFlight = false;
      }
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') void beat();
    };

    void beat();
    const timer = window.setInterval(() => void beat(), intervalMs);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [intervalMs]);
}
