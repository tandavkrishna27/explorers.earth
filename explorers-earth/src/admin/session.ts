import { createContext, useContext } from 'react';
import type { Session } from './api';

export const SessionContext = createContext<{ session: Session; lock: () => void } | null>(null);
export function canSeed(session: Session) {
  return session.environment === 'test' && session.capabilities.includes('seeding');
}

export const seedPilotPath = '/seeding/pilot';
export function canUseSeedPilot(session: Session) {
  return session.environment === 'production' && session.capabilities.includes('seedPilot');
}
export function useAdmin() {
  const auth = useContext(SessionContext);
  if (!auth) throw new Error('Admin session required');
  return auth;
}
