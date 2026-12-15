import type { Pool } from 'pg';
import { expect, it } from 'vitest';
import { applyPersonSuppression, PersonSuppressionError } from '../../services/personSuppression';

const person='10000000-0000-4000-8000-000000000001';
const author=(n:number)=>'20000000-0000-4000-8000-'+String(n).padStart(12,'0');
const timestamp=new Date('2026-12-15T00:00:00Z');

// A pending recommendation can commit after the account scan, including
// one whose account sorts before previously locked accounts.
function fixture({suppressed=false,races=0}={}) {
  const steps:string[]=[];
  const authors=[author(races+1)];
  const db={
    release(){steps.push('release');},
    async query(sql:string,params?:unknown[]) {
      const statement=sql.replace(/\s+/g,' ').trim();
      if(statement.startsWith('BEGIN')) {
        steps.push(statement);
      } else if (statement.includes('SELECT p.suppressed_at')) {
        steps.push('current');
        return {rows:[{suppressed_at:suppressed?timestamp:null}]};
      } else if (statement.includes('FROM public.creator_accounts')) {
        expect(statement).toContain('public.recommendations');
        expect(statement).toContain('r.entity_id=$1');
        expect(statement).toContain('r.account_id=a.id');
        expect(statement).toMatch(/ORDER BY a\.id FOR UPDATE OF a$/);
        expect(params).toEqual([person]);
        steps.push('accounts:'+authors.length);
        return {rows:authors.map(id=>({id}))};
      } else if (statement.includes('FROM public.entities')) {
        expect(statement).toMatch(/WHERE id=\$1 FOR UPDATE$/);
        expect(params).toEqual([person]);
        steps.push('entity');
        if(races>0) { authors.unshift(author(races)); races--; }
      } else if (statement.includes('FROM public.recommendations')) {
        expect(statement).toContain('entity_id=$1');
        expect(statement).toContain('NOT (account_id=ANY($2::uuid[]))');
        expect(params?.[0]).toBe(person);
        steps.push('rescan');
        const locked=new Set(params?.[1] as string[]);
        return {rows:authors.some(id=>!locked.has(id))?[{}]:[]};
      } else if(statement.startsWith('UPDATE person_entity_details')) {
        steps.push('write');
        return {rows:[{suppressed_at:suppressed?null:timestamp}]};
      } else if(statement.startsWith('INSERT INTO person_suppression_actions')) {
        steps.push('audit');
        return {rows:[{id:'audit-id'}]};
      } else if(statement.startsWith('ROLLBACK TO')) {
        steps.push('retry');
      } else if(!statement.startsWith('SAVEPOINT')) {
        steps.push(statement);
      }
      return {rows:[]};
    },
  };
  const pool={connect:async()=>db} as unknown as Pool;
  const run=(action:'suppress'|'restore')=>applyPersonSuppression(pool,{entityId:person,operator:'Ops',reason:'request',action});
  return {run,steps};
}

it.each(['suppress','restore'] as const)('serializes %s with analytics before changing person visibility',async action=>{
  const {run,steps}=fixture({suppressed:action==='restore'});
  await expect(run(action)).resolves.toMatchObject({changed:true,auditId:'audit-id'});
  expect(steps).toEqual(['BEGIN ISOLATION LEVEL READ COMMITTED','current','accounts:1','entity','rescan','write','audit','COMMIT','release']);
});

it('releases account and entity locks before retrying the complete author set in order',async()=>{
  const {run,steps}=fixture({races:1});
  await expect(run('suppress')).resolves.toMatchObject({changed:true});
  expect(steps.slice(2)).toEqual(['accounts:1','entity','rescan','retry','accounts:2','entity','rescan','write','audit','COMMIT','release']);
});

it('rolls back without a visibility or audit change if the author set keeps growing',async()=>{
  const {run,steps}=fixture({suppressed:true,races:5});
  await expect(run('restore')).rejects.toBeInstanceOf(PersonSuppressionError);
  expect(steps.slice(-2)).toEqual(['ROLLBACK','release']);
  expect(steps).not.toContain('write');
  expect(steps).not.toContain('audit');
});

it('avoids broad account locks on an idempotent retry',async()=>{
  const {run,steps}=fixture({suppressed:true});
  await expect(run('suppress')).resolves.toMatchObject({changed:false,auditId:null});
  expect(steps.slice(1)).toEqual(['current','COMMIT','release']);
});
