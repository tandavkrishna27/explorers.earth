import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { GetObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { expect, it, vi } from "vitest";
import { loadAdminImage, localAdminMedia, productionAdminMedia, type ImageMetadata } from "../../admin/records/media";

it("returns only the exact audited local bytes and rejects stale identity or changed storage", async () => {
  const root = await mkdtemp(join(tmpdir(),"admin-read-"));
  const owner = randomUUID(), media = randomUUID();
  const bytes = Buffer.from("89504e470d0a1a0a","hex");
  const expected: ImageMetadata = {
    type:"image/png",environment:"local",bytes:8,digest:createHash("sha256").update(bytes).digest("hex"),
  };
  try {
    await mkdir(join(root,"local",owner),{recursive:true});
    await writeFile(join(root,"local",owner,media),bytes);
    const storage = localAdminMedia(root);
    const image = await loadAdminImage(storage,owner,media,expected,async()=>expected);
    expect(image.data).toEqual(bytes);
    await expect(storage.get("local/../secret")).rejects.toThrow();
    await expect(loadAdminImage(storage,owner,media,expected,async()=>({...expected,type:"image/jpeg"})))
      .rejects.toMatchObject({status:404});
    await expect(loadAdminImage(storage,owner,media,expected,async()=>{throw Object.assign(new Error(),{status:403});}))
      .rejects.toMatchObject({status:403});
    await writeFile(join(root,"local",owner,media),Buffer.from("new file"));
    await expect(loadAdminImage(storage,owner,media,expected,async()=>expected)).rejects.toMatchObject({status:404});
  } finally {
    await rm(root,{recursive:true,force:true});
  }
});

const config = {bucket:"private-media-example",region:"eu-west-1",accessKeyId:"A".repeat(20),secretAccessKey:"s".repeat(40)};
const account = randomUUID(), asset = randomUUID(), key = "prod/"+account+"/"+asset;
const image = Buffer.from("89504e470d0a1a0a","hex");
const metadata: ImageMetadata = {
  type:"image/png",environment:"prod",bytes:image.length,digest:createHash("sha256").update(image).digest("hex"),
};

it("sends only the authorized production GetObject and rechecks permission after reading",async()=>{
  const send = vi.fn(async (command:GetObjectCommand, options:{abortSignal:AbortSignal})=>{
    expect(command).toBeInstanceOf(GetObjectCommand);
    expect(command.input).toEqual({Bucket:config.bucket,Key:key});
    expect(options.abortSignal.aborted).toBe(false);
    return {ContentLength:image.length,Body:Readable.from([image.subarray(0,3),image.subarray(3)])};
  });
  const storage = productionAdminMedia(config,send);
  expect(Object.keys(storage).sort()).toEqual(["environment","get"]);
  expect((await loadAdminImage(storage,account,asset,metadata,async()=>metadata)).data).toEqual(image);
  await expect(loadAdminImage(storage,account,asset,metadata,async()=>({...metadata,digest:"00".repeat(32)})))
    .rejects.toMatchObject({status:404});
  await expect(loadAdminImage(storage,account,asset,metadata,async()=>{throw Object.assign(new Error(),{status:403});}))
    .rejects.toMatchObject({status:403});
  await expect(loadAdminImage(storage,account,asset,{...metadata,environment:"qa"},async()=>metadata))
    .rejects.toMatchObject({status:404});
  expect(send).toHaveBeenCalledTimes(3);
});

it("refuses invalid bucket, region, missing static credentials and any noncanonical object key", async()=>{
  const send=vi.fn(async()=>({}));
  for(const override of [{region:"https://other.invalid"},{bucket:"other/path"},{bucket:"arn:aws:s3:private"},
    {accessKeyId:""},{secretAccessKey:""}]){
    expect(()=>productionAdminMedia({...config,...override},send)).toThrow();
  }
  const storage=productionAdminMedia(config,send);
  for(const wrong of [key.replace("prod","qa"),"https://other.invalid/"+key,key+"/extra",key+"?test",key.toUpperCase(),
    "prod/../../file","prod/"+"-".repeat(36)+"/"+asset]){
    await expect(storage.get(wrong)).rejects.toMatchObject({status:404});
  }
  expect(send).not.toHaveBeenCalled();
});

it("refuses missing, oversized and inconsistent lengths and closes every response stream", async()=>{
  for(const ContentLength of [undefined,0,10_485_761,4,9]){
    const body=Readable.from([image]);
    const read=vi.spyOn(body,"read");
    const storage=productionAdminMedia(config,async()=>({ContentLength,Body:body}));
    await expect(storage.get(key)).rejects.toMatchObject({status:404});
    if(!ContentLength||ContentLength>10_485_760)expect(read).not.toHaveBeenCalled();
    expect(body.destroyed).toBe(true);
  }
});

it("aborts the entire request deadline, including a stalled body", async()=>{
  vi.useFakeTimers();
  try {
    for(const stall of ["headers","body"]){
      let signal!:AbortSignal;
      const body=new Readable({read(){}});
      const storage=productionAdminMedia(config,async(_command, options)=>{
        signal=options.abortSignal;
        if(stall==="headers")return new Promise<never>(()=>{});
        return {ContentLength:8,Body:body};
      });
      const rejected=expect(storage.get(key)).rejects.toMatchObject({status:404});
      await vi.advanceTimersByTimeAsync(3001);
      await rejected;
      expect(signal.aborted).toBe(true);
      if(stall==="body")expect(body.destroyed).toBe(true);
    }
  }finally{vi.useRealTimers();}
});

it("pins SDK credentials and endpoint despite ambient storage settings and conceals SDK errors", async()=>{
  vi.stubEnv("AWS_REGION","us-east-1");
  vi.stubEnv("AWS_ENDPOINT_URL_S3","https://other.invalid");
  vi.stubEnv("AWS_ACCESS_KEY_ID","ambient");
  vi.stubEnv("AWS_SECRET_ACCESS_KEY","ambient");
  const send=vi.spyOn(S3Client.prototype,"send").mockImplementation(()=>{throw new Error("private storage detail");});
  try {
    const storage=productionAdminMedia(config);
    await expect(storage.get(key)).rejects.toMatchObject({status:404,code:"media_not_found"});
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toBeInstanceOf(GetObjectCommand);
    const client=send.mock.contexts[0] as S3Client;
    expect(await client.config.credentials()).toMatchObject({accessKeyId:config.accessKeyId,secretAccessKey:config.secretAccessKey});
    expect(await client.config.region()).toBe(config.region);
    expect(await client.config.endpoint?.()).toMatchObject({protocol:"https:",hostname:"s3.eu-west-1.amazonaws.com"});
    expect(client.config.followRegionRedirects).toBe(false);
    client.destroy();
  } finally {
    send.mockRestore();
    vi.unstubAllEnvs();
  }
});
