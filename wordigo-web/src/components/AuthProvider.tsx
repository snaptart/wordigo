import type { ReactNode } from 'react';
import { AuthContext, useAuthState } from '../hooks/useAuth';

/** Makes the current player available to every page (see hooks/useAuth.ts). */
export default function AuthProvider({ children }: { children: ReactNode }) {
  const auth = useAuthState();
  return <AuthContext.Provider value={auth}>{children}</AuthContext.Provider>;
}
