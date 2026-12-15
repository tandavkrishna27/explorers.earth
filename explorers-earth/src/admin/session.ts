import { createContext, useContext } from 'react';
import type { Session } from './api';

export const SessionContext = createContext<{ session: Session; lock: () => void } | null>(null);
export function useAdmin() {
  const auth = useContext(SessionContext);
  if (!auth) throw new Error('Admin session required');
  return auth;
}
