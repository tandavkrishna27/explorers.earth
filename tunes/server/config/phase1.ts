const capabilities = {
  WRITES:'writes', PUBLIC:'publicExposure', AUTOMATIC_CLAIMS:'automaticClaims',
  INVITATIONS:'invitations', DISPATCH:'dispatch', DISCOVERY:'discovery',
} as const;
const prefix='EXPLORERS_PHASE1_';
type Capability=typeof capabilities[keyof typeof capabilities];
export type Phase1Flags = Readonly<Record<Capability,boolean>>;

// Expansion only. No operation is admitted until its own policy, compatibility
// and rollback checks land. An environment value alone cannot authorize rollout.
export function readPhase1Flags(env: Record<string,string|undefined>): Phase1Flags {
  if (env.EXPLORERS_DEPLOYMENT_TIER === 'production' &&
      Object.keys(capabilities).some(key => env[prefix+key] === undefined)) {
    throw Error('Missing production Phase 1 capability setting');
  }
  const flags:Record<Capability,boolean>={
    writes:false, publicExposure:false, automaticClaims:false, invitations:false, dispatch:false, discovery:false,
  };
  for (const [name,value] of Object.entries(env)) {
    if (!name.startsWith(prefix)) continue;
    const key=name.slice(prefix.length);
    if (!Object.hasOwn(capabilities,key) || (value!=='true' && value!=='false')) {
      throw Error('Invalid Phase 1 capability setting');
    }
    flags[capabilities[key as keyof typeof capabilities]]=value==='true';
  }
  if ((flags.discovery && !flags.publicExposure) || (flags.invitations && !flags.dispatch)
    || ((flags.publicExposure || flags.automaticClaims || flags.invitations) && !flags.writes)) {
    throw Error('Missing Phase 1 prerequisite');
  }
  if (Object.values(flags).some(Boolean)) throw Error('Phase 1 rollout unavailable in this build');
  return Object.freeze(flags);
}

export function readPoolMax(env: Record<string,string|undefined>): number {
  const value = env.EXPLORERS_DB_POOL_MAX;
  if (value === undefined && env.EXPLORERS_DEPLOYMENT_TIER !== 'production') return 10;
  if (value === undefined || !/^([2-9]|[1-4][0-9]|50)$/.test(value)) {
    throw Error('EXPLORERS_DB_POOL_MAX must be an integer from 2 to 50');
  }
  return Number(value);
}
