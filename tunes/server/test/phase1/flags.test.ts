import {expect,it} from 'vitest';
import {audienceSchema,invitationRoleSchema,targetRefSchema} from '../../../shared/phase1/access';
import {readPhase1Flags} from '../../config/phase1';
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

it('keeps proof fields and future roles out of current access contracts',()=>{
  const ref={id:'30bcfce7-8fb4-40a4-b40d-94ae39012bf9',kind:'recommendation'};
  expect(targetRefSchema.parse(ref)).toEqual(ref);
  expect(targetRefSchema.safeParse({...ref,subjectDigest:'hidden'}).success).toBe(false);
  expect(invitationRoleSchema.safeParse('participant').success).toBe(false);
  expect(audienceSchema.safeParse('friends').success).toBe(false);
});
