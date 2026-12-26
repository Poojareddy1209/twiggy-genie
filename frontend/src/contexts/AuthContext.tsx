import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { ProfileDraft } from '../types';

interface AuthValue { token: string | null; profile: ProfileDraft | null; setSession: (token: string, profile: ProfileDraft) => void; signOut: () => void }
const AuthContext = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState(() => sessionStorage.getItem('twiggy.token'));
  const [profile, setProfile] = useState<ProfileDraft | null>(() => {
    try { const raw = sessionStorage.getItem('twiggy.profile'); return raw ? JSON.parse(raw) as ProfileDraft : null; } catch { return null; }
  });
  const signOut = () => { sessionStorage.removeItem('twiggy.token'); sessionStorage.removeItem('twiggy.profile'); setToken(null); setProfile(null); };
  const setSession = (nextToken: string, nextProfile: ProfileDraft) => {
    sessionStorage.setItem('twiggy.token', nextToken);
    sessionStorage.setItem('twiggy.profile', JSON.stringify(nextProfile));
    setToken(nextToken); setProfile(nextProfile);
  };
  useEffect(() => {
    const expire = () => signOut();
    window.addEventListener('twiggy:unauthorized', expire);
    return () => window.removeEventListener('twiggy:unauthorized', expire);
  }, []);
  const value = useMemo(() => ({ token, profile, setSession, signOut }), [token, profile]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() { const context = useContext(AuthContext); if (!context) throw new Error('useAuth must be inside AuthProvider'); return context; }
