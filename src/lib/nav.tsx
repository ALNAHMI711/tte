import type { ReactNode } from 'react';
import {
  LayoutDashboard,
  KeyRound,
  BarChart3,
  FlaskConical,
  BrainCircuit,
  ShieldAlert,
  ClipboardList,
  Bot,
  Rocket,
  History,
  Lock,
  Github,
  GraduationCap,
} from 'lucide-react';

export interface NavItem {
  id: string;
  label: string;
  icon: ReactNode;
  sensitive?: boolean;
}

export const NAV_ITEMS: NavItem[] = [
  { id: 'home', label: 'الرئيسية والحالة', icon: <LayoutDashboard size={18} /> },
  { id: 'platforms', label: 'المنصات ومفاتيح API', icon: <KeyRound size={18} />, sensitive: true },
  { id: 'markets', label: 'الأسواق والشموع', icon: <BarChart3 size={18} /> },
  { id: 'strategies', label: 'الاستراتيجيات والاختبارات', icon: <FlaskConical size={18} /> },
  { id: 'ai', label: 'الذكاء الاصطناعي والإشارات', icon: <BrainCircuit size={18} /> },
  { id: 'risks', label: 'إدارة المخاطر', icon: <ShieldAlert size={18} /> },
  { id: 'orders', label: 'الأوامر والتنفيذ', icon: <ClipboardList size={18} /> },
  { id: 'paper', label: 'Paper Trading', icon: <Bot size={18} /> },
  { id: 'live', label: 'Live Trading', icon: <Rocket size={18} />, sensitive: true },
  { id: 'audit', label: 'السجل والتنبيهات', icon: <History size={18} /> },
  { id: 'security', label: 'إعدادات الأمان', icon: <Lock size={18} />, sensitive: true },
  { id: 'github', label: 'تحديثات GitHub', icon: <Github size={18} /> },
  { id: 'learn', label: 'مركز التعلم', icon: <GraduationCap size={18} /> },
];


const NAV_IDS = new Set(NAV_ITEMS.map((item) => item.id));

/** Hash routes keep deep links working on static hosts such as GitHub Pages. */
export function sectionFromHash(hash: string): string {
  const candidate = hash.replace(/^#\/?/, '').split(/[/?#]/)[0];
  return NAV_IDS.has(candidate) ? candidate : 'home';
}

export function hashForSection(id: string): string {
  return `#/${NAV_IDS.has(id) ? id : 'home'}`;
}
