import { createDecipheriv, randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { describe, expect, it, vi } from "vitest";
import type { AuthKeys } from "../../admin/auth/keys";
import { createAdminContext } from "../../admin/context";
import { createDecisions } from "../../admin/decisions";

const keys = {
  environment:"test", encryptionVersion:3, pinVersion:7,
  encryption:{3:"ab".repeat(32)}, pins:{7:"ef".repeat(32)},
} satisfies AuthKeys;
const target = {type:"account", id:randomUUID(), version:"14"};
const change = {type:"edit_profile", displayName:"River Club", bio:"Field notes"};
const input = {requestKey:randomUUID(), action:change.type, target, change, reasonCode:"support"};
const preview = {
  requestKey:input.requestKey, previewId:randomUUID(), expiresAt:"2026-12-15T08:05:00Z",
  confirmation:"river-club", summary:"Edit profile",
};
const commit = {...input, previewId:preview.previewId, confirmation:preview.confirmation};
const receipt = {
  requestKey:input.requestKey, receiptId:randomUUID(), state:"applied", target,
  outcome:"profile_updated", at:"2026-12-15T08:01:00Z",
};

function harness() {
  const stop = new AbortController();
  const query = vi.fn(async (_sql:string, args:unknown[]) => {
    const body = typeof args[8] === "string" ? JSON.parse(args[8]) : args[8];
    const row = args[7] === "preview" ? preview : receipt;
    return {rows:[{result:{...row,requestKey:body.requestKey}}] as {result:unknown}[]};
  });
  const pool = {query} as unknown as Pool;
  const identity = {
    grantId:randomUUID(), grantVersion:"2", sessionId:randomUUID(), sessionGeneration:"9",
    environment:"test", requestId:randomUUID(), tokenDigest:Buffer.alloc(32,7),
    now:new Date("2026-12-15T08:00:00Z"), verifiedAt:new Date("2026-12-15T07:59:00Z"), signal:stop.signal,
  };
  const ctx = createAdminContext(pool, identity);
  const api = createDecisions(pool, keys);
  function payload(index:number) {
    const value = query.mock.calls[index][1][8];
    return typeof value === "string" ? JSON.parse(value) : value;
  }
  return {query, pool, api, ctx, identity, stop, payload};
}

describe("R5 account review boundary", () => {
  it("uses only server session authority for preview, commit and receipt lookup", async () => {
    const {api,ctx,identity,query,payload} = harness();
    const {grantId,grantVersion,sessionId,sessionGeneration,tokenDigest,environment,requestId} = identity;
    for (const [method,path,operation,body,expected] of [
      ["POST","/actions/preview","preview",input,preview],
      ["POST","/actions/commit","commit",commit,receipt],
      ["GET","/actions/:requestKey","receipt",undefined,receipt],
    ] as const) {
      const endpoint = api.endpoints.find(e => e.method === method && e.path === path)!;
      await expect(endpoint.handler(ctx,body,{requestKey:input.requestKey})).resolves.toEqual(expected);
      const [sql,params] = query.mock.calls.at(-1)!;
      expect(sql).toContain("ops.admin_decision(");
      expect(params.slice(0,8)).toEqual([grantId,grantVersion,sessionId,sessionGeneration,tokenDigest,environment,requestId,operation]);
    }
    expect(payload(2)).toEqual({requestKey:input.requestKey});
  });

  it("freezes the normalized payload under the action row's recovery key and never passes a plain explanation", async () => {
    const {api,ctx,payload} = harness();
    const body = { ...input, requestKey:input.requestKey.toUpperCase(), explanation:"  customer note  ",
      change:{bio:" Field notes  ",displayName:"  River Club",type:"edit_profile"} };
    await api.preview(ctx, body);
    await api.preview(ctx, body);
    const first = payload(0), second = payload(1);
    expect(first).toMatchObject(input);
    expect(first.digest).toMatch(/^[a-f0-9]{64}$/);
    expect(first.actionId).not.toBe(input.requestKey);
    expect(second.actionId).not.toBe(first.actionId);
    expect(second.ciphertext).not.toBe(first.ciphertext);
    expect(second.digest).toBe(first.digest);
    const note = Buffer.from(first.noteCiphertext,"hex");
    const restricted = createDecipheriv("aes-256-gcm",Buffer.from(keys.encryption[3],"hex"),note.subarray(4,16));
    restricted.setAAD(Buffer.from("ops/v1:test:actions.explanation_ciphertext:"+first.actionId+":3"));
    restricted.setAuthTag(note.subarray(16,32));
    expect(Buffer.concat([restricted.update(note.subarray(32)),restricted.final()]).toString()).toBe("customer note");
    expect(JSON.stringify(first)).not.toMatch(/customer note|explanation/);

    const envelope = Buffer.from(first.ciphertext,"hex");
    expect(envelope.readUInt32BE()).toBe(keys.encryptionVersion);
    const decipher = createDecipheriv("aes-256-gcm",Buffer.from(keys.encryption[3],"hex"),envelope.subarray(4,16));
    decipher.setAAD(Buffer.from("ops/v1:test:actions.preview_ciphertext:"+first.actionId+":3"));
    decipher.setAuthTag(envelope.subarray(16,32));
    const frozen = Buffer.concat([decipher.update(envelope.subarray(32)),decipher.final()]);
    expect(JSON.parse(frozen.toString("utf8"))).toEqual({...input,explanation:"customer note"});

    await api.commit(ctx,{...commit,explanation:"customer note"});
    await api.commit(ctx,{...commit,explanation:"customer note",confirmation:" River-Club ",previewId:randomUUID()});
    expect(payload(2)).toEqual({...commit,digest:first.digest});
    expect(payload(3).confirmation).toBe(" River-Club ");
    expect(payload(3).digest).toBe(first.digest);
  });

  it("changes the keyed digest with the reason, explanation, target, version, request, operation, value or key", async () => {
    const {api,ctx,pool,payload,query} = harness();
    for (const patch of [{}, {reasonCode:"correction"}, {explanation:"a note"}, {target:{...target,id:randomUUID()}},
      {target:{...target,version:"15"}}, {requestKey:randomUUID()}, {action:"verify",change:{type:"verify"}},
      {change:{...change,bio:null}}]) await api.preview(ctx,{...input,...patch});
    await createDecisions(pool,{...keys,pins:{7:"cc".repeat(32)}}).preview(ctx,input);
    const digests = query.mock.calls.map((_,i) => payload(i).digest);
    expect(new Set(digests).size).toBe(digests.length);
  });

  it.each([
    {type:"change_type",accountType:"Personal"}, {type:"change_type",accountType:"Creator"},
    {type:"change_type",accountType:"Business"}, {type:"verify"}, {type:"revoke_verification"},
    {type:"edit_profile",displayName:"a".repeat(200),bio:"b".repeat(5000)},
  ])("admits the supported change $type (#$#)", async change => {
    const {api,ctx,payload} = harness();
    await api.preview(ctx,{...input,action:change.type,change,explanation:"x".repeat(500)});
    expect(payload(0).change).toEqual(change);
  });

  it("uses creator username rules and lowercases accepted handles", async () => {
    const {api,ctx,payload} = harness();
    const action = "change_handle";
    await api.preview(ctx,{...input,action,change:{type:action,handle:"  UAT-Owner-A "}});
    expect(payload(0).change).toEqual({type:action,handle:"uat-owner-a"});
    for (const handle of ["about","super-admin","admin20","my-ass-1","1abc","ab--c","a".repeat(31),"x_2","/abc"]) {
      await expect(api.preview(ctx,{...input,action,change:{type:action,handle}})).rejects.toMatchObject({status:422});
    }
  });

  it("rejects mismatches, hidden authority fields and unapproved operations before any SQL", async () => {
    const {api,ctx,query} = harness();
    for (const fields of [
      {requestKey:"id"}, {target:{...target,type:"profile"}}, {target:{...target,id:"not-a-uuid"}},
      {target:{...target,version:"0"}}, {target:{...target,version:"9223372036854775808"}},
      {target:{...target,version:14}}, {target:{...target,actor:"founder"}}, {action:"verify"},
      {action:"change_type",change:{type:"change_type",accountType:"Staff"}},
      {change:{...change,handle:"surprise"}}, {change:{...change,displayName:" "}},
      {change:{...change,displayName:"x".repeat(201)}}, {change:{...change,bio:"x".repeat(5001)}},
      {change:{...change,bio:"a\u0000b"}}, {change:{...change,bio:"\ud800"}},
      {reasonCode:"other"}, {explanation:"  "}, {explanation:"x".repeat(501)}, {grantId:randomUUID()},
      {ticket:{id:randomUUID(),version:1}}, {digest:"a".repeat(64)}, {actionId:randomUUID()},
      {ciphertext:"ab".repeat(64)}, {confirmation:"river-club"}, {previewId:randomUUID()},
      ...["connect","disconnect","replace_login","hide","restore","deactivate_account","schedule_account_deletion"]
        .map(action => ({action, change:{type:action}})),
    ]) {
      await expect(api.preview(ctx,{...input,...fields})).rejects.toMatchObject({status:422,code:"invalid_input"});
    }
    for (const fields of [{previewId:"invalid"}, {confirmation:""}, {confirmation:undefined}, {action:"verify"}]) {
      await expect(api.commit(ctx,{...commit,...fields})).rejects.toMatchObject({status:422});
    }
    await expect(api.receipt(ctx,"bad-key")).rejects.toMatchObject({status:422});
    expect(query).not.toHaveBeenCalled();
  });

  it.each([
    ["not_found",404], ["stale_record",409], ["invalid_input",422], ["verification_required",403],
    ["conflict",409], ["expired",409],
  ] as const)("preserves a safe %s response", async (error,status) => {
    const {api,ctx,query} = harness();
    query.mockResolvedValueOnce({rows:[{result:{error}}]});
    await expect(api.commit(ctx,commit)).rejects.toMatchObject({status,code:error});
  });

  it("withholds malformed results, untrusted errors and mismatched receipt identities", async () => {
    const {api,ctx,query} = harness();
    for (const result of [null, {}, {error:"private data"}, {...receipt,requestKey:randomUUID()},
      {...receipt,explanation:"private data"}, {...receipt,target:{...target,id:randomUUID()}}]) {
      query.mockResolvedValueOnce({rows:[{result}]});
      await expect(api.commit(ctx,commit)).rejects.toMatchObject({status:503,code:"decisions_unavailable"});
    }
    query.mockRejectedValueOnce(new Error("private database details"));
    await expect(api.preview(ctx,input)).rejects.toMatchObject({status:503,message:"decisions_unavailable"});
    query.mockRejectedValueOnce({code:"28000"});
    await expect(api.receipt(ctx,input.requestKey)).rejects.toMatchObject({status:401});
  });

  it("requires the correct environment and live request at both ends of the SQL operation", async () => {
    const {api,ctx,identity,pool,stop,query} = harness();
    const foreign = createAdminContext(pool,{...identity,environment:"production"});
    await expect(api.preview(foreign,input)).rejects.toMatchObject({status:403});
    expect(query).not.toHaveBeenCalled();
    query.mockImplementationOnce(async () => { stop.abort(); return {rows:[{result:receipt}]}; });
    await expect(api.commit(ctx,commit)).rejects.toMatchObject({status:503});
    await expect(api.receipt(ctx,input.requestKey)).rejects.toMatchObject({status:403});
    expect(query).toHaveBeenCalledTimes(1);
  });
});

describe("S6 moderation boundary", () => {
  const accountId = target.id, holdId = randomUUID();
  const hide = {...input,action:"hide",reasonCode:"moderation",target:{...target,type:"list",id:randomUUID()},
    change:{type:"hide",accountId,notice:"under_review"}};
  const restore = {...hide,action:"restore",change:{type:"restore",accountId,holdId,holdVersion:"2"}};
  const proof = {previewId:preview.previewId,confirmation:preview.confirmation};
  const review = {requestKey:randomUUID(),version:"2",reasonCode:"moderation"};
  const renewed = {id:holdId,version:"3",reviewDueAt:"2026-12-22T08:00:00Z"};
  const actionId = receipt.receiptId;
  const verification = {actionId,verified:false,guestVisible:true};

  it("pins ticket context to the sealed decision and refuses version changes",async()=>{
    const {pool,ctx,payload} = harness();
    const api=createDecisions(pool,keys,true);
    const ticket={id:randomUUID(),version:1};
    await api.preview(ctx,{...hide,ticket});
    await api.preview(ctx,{...hide,ticket:{...ticket,version:2}});
    expect(payload(0).ticket).toEqual(ticket);
    expect(payload(0).digest).not.toEqual(payload(1).digest);
  });

  it("keeps moderation out of account-only sessions and rejects production keys", async () => {
    const {api,pool,ctx,query} = harness();
    expect(() => createDecisions(pool,{...keys,environment:"production"},true)).toThrow();
    for (const input of [hide,restore]) {
      await expect(api.preview(ctx,input)).rejects.toMatchObject({status:422});
      await expect(api.commit(ctx,{...input,...proof})).rejects.toMatchObject({status:422});
    }
    expect(query).not.toHaveBeenCalled();
    query.mockResolvedValueOnce({rows:[{result:{...receipt,target:hide.target}}]});
    await expect(api.receipt(ctx,hide.requestKey)).rejects.toThrow();
    expect(query.mock.calls[0][1][7]).toBe("receipt");
  });

  it.each(["profile","list","guide","recommendation"])("seals and reconciles a %s restriction by exact owner and version", async type => {
    const {pool,ctx,query,payload} = harness();
    const api = createDecisions(pool,keys,true);
    const target = {...hide.target,type,id:type==="profile"?accountId:hide.target.id};
    for (const operation of [hide,restore]) {
      const body = {...operation,target,requestKey:randomUUID()};
      const result = {...receipt,target,requestKey:body.requestKey,outcome:body.action};
      const index = query.mock.calls.length;
      await api.preview(ctx,body);
      const planned = payload(index);
      expect(planned).toMatchObject(body);
      expect(planned.ciphertext).toMatch(/^[a-f0-9]+$/);
      query.mockResolvedValueOnce({rows:[{result}]});
      await expect(api.commit(ctx,{...body,...proof})).resolves.toEqual(result);
      expect(payload(index+1)).toEqual({...body,...proof,digest:planned.digest});
      query.mockResolvedValueOnce({rows:[{result}]});
      await expect(api.receipt(ctx,body.requestKey)).resolves.toEqual(result);
      expect(query.mock.calls[index+2][1][7]).toBe("receipt_all");
    }
  });

  it("rejects all unscoped, mismatched and user-defined notices before touching the database", async () => {
    const {pool,ctx,query} = harness();
    const api = createDecisions(pool,keys,true);
    for (const input of [
      {...hide,target}, {...hide,target:{...hide.target,type:"profile"}}, {...hide,action:"edit_profile"},
      {...hide,reasonCode:"support"}, {...hide,ticket:{id:randomUUID(),version:0}},
      {...hide,change:{...hide.change,accountId:"invalid"}}, {...hide,change:{...hide.change,notice:"other"}},
      {...hide,change:{...hide.change,holdId}}, {...restore,change:{...restore.change,notice:"under_review"}},
      {...restore,change:{...restore.change,holdId:undefined}}, {...restore,change:{...restore.change,holdVersion:"0"}},
    ]) {
      await expect(api.preview(ctx,input)).rejects.toMatchObject({status:422});
      await expect(api.commit(ctx,{...input,...proof})).rejects.toMatchObject({status:422});
    }
    expect(query).not.toHaveBeenCalled();
  });

  it("never accepts a different target kind on commit even if its id and version match", async () => {
    const {pool,ctx,query} = harness();
    const api = createDecisions(pool,keys,true);
    query.mockResolvedValueOnce({rows:[{result:{...receipt,target:{...hide.target,type:"guide"}}}]});
    await expect(api.commit(ctx,{...hide,...proof})).rejects.toMatchObject({status:503});
  });

  it("passes only the selected action to verification and the selected hold and retry key to review", async () => {
    const {pool,ctx,query,payload} = harness();
    const endpoints = createDecisions(pool,keys,true).endpoints;
    const verify = endpoints.find(e=>e.path==="/moderation/verify")!.handler;
    const renew = endpoints.find(e=>e.path==="/holds/:id/review")!.handler;
    for(const body of [{actionId:"bad"}, {actionId,verified:true}, {actionId,accountId}])
      await expect(verify(ctx,body,{})).rejects.toMatchObject({status:422});
    for(const patch of [{id:holdId}, {reasonCode:"support"}, {requestKey:"bad"}, {version:"9223372036854775808"},
      {reviewDueAt:renewed.reviewDueAt}])
      await expect(renew(ctx,{...review,...patch},{id:holdId})).rejects.toMatchObject({status:422});
    await expect(renew(ctx,review,{id:"invalid"})).rejects.toMatchObject({status:422});
    expect(query).not.toHaveBeenCalled();
    query.mockResolvedValueOnce({rows:[{result:verification}]});
    await expect(verify(ctx,{actionId},{})).resolves.toEqual(verification);
    expect(query.mock.calls[0][1][7]).toBe("verify_visibility");
    expect(payload(0)).toEqual({actionId});
    query.mockResolvedValueOnce({rows:[{result:renewed}]});
    await expect(renew(ctx,review,{id:holdId})).resolves.toEqual(renewed);
    expect(query.mock.calls[1][1][7]).toBe("review_hold");
    expect(payload(1)).toEqual({id:holdId,...review});
    query.mockResolvedValueOnce({rows:[{result:{...verification,actionId:randomUUID()}}]});
    await expect(verify(ctx,{actionId},{})).rejects.toMatchObject({status:503});
    query.mockResolvedValueOnce({rows:[{result:{...renewed,id:randomUUID()}}]});
    await expect(renew(ctx,review,{id:holdId})).rejects.toMatchObject({status:503});
  });
});
