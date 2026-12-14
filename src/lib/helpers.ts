import { useEffect, useState } from 'react';
import type { Alert, AuditLog, MarketDataResponse, SystemState } from './types';
import { supabase } from './supabase';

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
  return new Date(iso).toLocaleString('ar', {
    dateStyle: 'medium',
    timeStyle: 'short',
    numberingSystem: 'latn',
  });
}

export function formatNumber(n: number | null | undefined, digits = 2): string {
  if (n === null || n === undefined) return '—';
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
  const response = await fetch(
    `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/market-data?${params}`,
    {
      method: symbol ? 'GET' : 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        apikey: import.meta.env.VITE_SUPABASE_ANON_KEY,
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
    const beat = () => {
      fetchMarketData().catch(() => {});
    };
    beat();
    const timer = window.setInterval(beat, intervalMs);
    return () => window.clearInterval(timer);
  }, [intervalMs]);
}
