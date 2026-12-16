import {expect,it} from 'vitest';
import {audienceSchema,invitationRoleSchema,targetRefSchema} from '../../../shared/phase1/access';
import {readPhase1Flags,readPoolMax} from '../../config/phase1';
import {startCanonicalServer} from '../../auth/canonicalStartup';

it('invalid_rollout fails before acquiring production resources',async()=>{
  expect(Object.values(readPhase1Flags({})).every(value=>!value)).toBe(true);
  for (const name of ['WRITES','PUBLIC','AUTOMATIC_CLAIMS','INVITATIONS','DISPATCH','DISCOVERY','UNKNOWN']) {
    await expect(startCanonicalServer({['EXPLORERS_PHASE1_'+name]:'true'})).rejects.toThrow(/Phase 1/);
  }
  expect(()=>readPhase1Flags({EXPLORERS_PHASE1_WRITES:'yes'})).toThrow();
  expect(()=>readPhase1Flags({EXPLORERS_PHASE1_WRITES:'true',EXPLORERS_PHASE1_PUBLIC:'true'})).toThrow(/unavailable/);
  expect(()=>readPhase1Flags({EXPLORERS_PHASE1_DISCOVERY:'true'})).toThrow(/prerequisite/);
  expect(()=>readPhase1Flags({EXPLORERS_PHASE1_UNKNOWN:'false'})).toThrow(/Invalid/);
  expect(readPhase1Flags({EXPLORERS_PHASE1_WRITES:'false'}).writes).toBe(false);
});

const production = {
  EXPLORERS_DEPLOYMENT_TIER: 'production',
  EXPLORERS_DB_POOL_MAX: '10',
  EXPLORERS_MAINTENANCE_PAUSED: 'RUNNING',
  EXPLORERS_PHASE1_WRITES: 'false',
  EXPLORERS_PHASE1_PUBLIC: 'false',
  EXPLORERS_PHASE1_AUTOMATIC_CLAIMS: 'false',
  EXPLORERS_PHASE1_INVITATIONS: 'false',
  EXPLORERS_PHASE1_DISPATCH: 'false',
  EXPLORERS_PHASE1_DISCOVERY: 'false',
};

it('requires the complete disabled configuration before opening a production connection', async () => {
  expect(readPoolMax({})).toBe(10);
  for (const max of [2,9,10,49,50]) expect(readPoolMax({...production, EXPLORERS_DB_POOL_MAX:String(max)})).toBe(max);
  expect(Object.values(readPhase1Flags(production))).toEqual(Array(6).fill(false));
  for (const name of Object.keys(production).filter(key => key !== 'EXPLORERS_DEPLOYMENT_TIER')) {
    await expect(startCanonicalServer({...production, [name]:undefined})).rejects.toThrow(/Phase 1|EXPLORERS_DB_POOL_MAX|EXPLORERS_MAINTENANCE_PAUSED/);
  }
});

it.each(['',' 10','10 ','10.0','0x0A','2e1','1','51','-4'])('rejects malformed or unsafe pool limit %j', async value => {
  await expect(startCanonicalServer({...production,EXPLORERS_DB_POOL_MAX:value})).rejects.toThrow(/EXPLORERS_DB_POOL_MAX/);
});

it('limits access contracts to known roles and excludes proof fields',()=>{
  const ref={id:'30bcfce7-8fb4-40a4-b40d-94ae39012bf9',kind:'recommendation'};
  expect(targetRefSchema.parse(ref)).toEqual(ref);
  expect(targetRefSchema.safeParse({...ref,subjectDigest:'hidden'}).success).toBe(false);
  expect(invitationRoleSchema.safeParse('participant').success).toBe(true);
  expect(invitationRoleSchema.safeParse('owner').success).toBe(false);
  expect(audienceSchema.safeParse('friends').success).toBe(false);
});
