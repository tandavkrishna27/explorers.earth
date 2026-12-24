import {expect,it} from "vitest";
import {saveInput, removeInput, copyEdit} from "../../shared/phase1/saved";
const id="ad18cab4-0fa7-4ac3-8d91-eab6f2d84e95";
it("requires explicit deletion scope and never trusts a forged login",()=>{
  for(const value of [{},{confirm:false},{confirm:true,recommendationId:id},{collectionId:id}])
    expect(removeInput.safeParse(value).success).toBe(false);
  expect(removeInput.safeParse({confirm:true}).success).toBe(true);
  expect(removeInput.safeParse({recommendationId:id,collectionId:id}).success).toBe(true);
  for(const value of [{userId:id},{kind:"saved"},{kind:"collection",dishId:id},{dishId:id}])
    expect(saveInput.safeParse(value).success).toBe(false);
  expect(saveInput.safeParse({kind:"recommendation",collectionId:id,dishId:id}).success).toBe(true);
  expect(copyEdit.safeParse({revision:1,order:[id,id]}).success).toBe(false);
  expect(copyEdit.safeParse({revision:1,entryId:id,remove:true,note:"ignored"}).success).toBe(false);
});

it("allows the public Guide scope only for a direct collection bookmark",()=>{
  expect(saveInput.safeParse({kind:"collection",scope:"public-guide"}).success).toBe(true);
  for(const input of [{},{kind:"target"},{kind:"saved",note:"x"},{kind:"collection",note:null},{kind:"collection",collectionId:id}]){
    expect(saveInput.safeParse({...input,scope:"public-guide"}).success).toBe(false);
  }
  expect(saveInput.safeParse({kind:"collection",note:"generic"}).success).toBe(true);
});
