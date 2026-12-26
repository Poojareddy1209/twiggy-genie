import { AlertCircle, CheckCircle2, Info } from 'lucide-react';

export function Notice({ children, kind = 'info' }: { children: React.ReactNode; kind?: 'info' | 'error' | 'success' }) {
  const Icon = kind === 'error' ? AlertCircle : kind === 'success' ? CheckCircle2 : Info;
  const color = kind === 'error' ? 'notice-error' : kind === 'success' ? 'notice-success' : 'notice-info';
  return <div role={kind === 'error' ? 'alert' : 'status'} className={`notice ${color}`}><Icon size={18} aria-hidden="true"/><div>{children}</div></div>;
}
