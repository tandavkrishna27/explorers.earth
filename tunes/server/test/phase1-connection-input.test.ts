import {it,expect} from 'vitest';
import {connectionEdits} from '../../shared/phase1/connections';
const targetId='74ba9b39-a710-4da0-9812-14e97af89825';
it('accepts one destination per reference, with no implicit authorship',()=>{
  const create={kind:'book',title:'Dune'};
  expect(connectionEdits.parse({links:[{create},{targetId}],dishes:[{label:'Tea'}]}).links).toHaveLength(2);
  for(const link of [{},{create,targetId},{create,collectionId:targetId},{create,authorId:targetId},{targetId,note:'a\x00b'}]){
    expect(connectionEdits.safeParse({links:[link]}).success).toBe(false);
  }
  expect(connectionEdits.safeParse({dishes:[{label:' '}]}).success).toBe(false);
  expect(connectionEdits.safeParse({links:Array(101).fill({targetId})}).success).toBe(false);
});
