import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { loadAdminImage, localAdminMedia, type ImageMetadata } from "../../admin/records/media";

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
