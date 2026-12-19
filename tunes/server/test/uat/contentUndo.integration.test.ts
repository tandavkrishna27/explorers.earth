import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import request from "supertest";
import { createCanonicalApp } from "../../auth/canonicalApp";
import { resolveExplorersAuthConfig } from "../../auth/betterAuth";
import { ExplorersRecommendationRepository } from "../../repositories/explorersRecommendationRepository";
import { workspaceDatabase } from "../admin/workspaceDatabase";
import { launchPilot } from "./pilotHost";
import { adminApi } from "../../admin/auth/attempts";
import { guideEmptySectionBlocks } from "../../../shared/explorersGuideContract";

const built = existsSync(resolve("../explorers-earth/dist/super-admin/index.html"));

describe.skipIf(!built)("Founder content undo in the built dashboard", () => {
  const state = workspaceDatabase();
  it.each(["list","guide"] as const)("edits, archives and undoes a %s while refusing stale or unsafe restores", async type => {
    const fixture=state();
    const {db}=fixture;
    const account=fixture.fixture.linked;
    const item=randomUUID(),media=randomUUID(),linkedList=randomUUID();
    const category=type==="guide"?"guides":"books";
    const slug="undo-test-"+type;
    await db.query("INSERT INTO public.account_presentation(account_id) VALUES($1)",[account]);
    await db.query("INSERT INTO public.account_category_settings(account_id,category,is_public,display_order) VALUES($1,$2,true,0)",[account,category]);
    await db.query(`INSERT INTO public.collections(id,account_id,category,title,description,slug,display_order,visibility,publication_state)
      VALUES($1,$2,$3,'Original title','Original description',$4,0,'public','published')`,[item,account,category,slug]);
    if(type==="guide") {
      await db.query(`INSERT INTO public.guide_collection_details(collection_id,account_id,guide_type,tips_notes)
        VALUES($1,$2,'itinerary',$3::jsonb)`,[item,account,{text:'Retained guide tips'}]);
      await db.query(`INSERT INTO public.guide_sections(collection_id,account_id,display_order,block_version,title,blocks)
        VALUES($1,$2,0,$3,'Original itinerary stop',$4::jsonb)`,
        [item,account,guideEmptySectionBlocks.version,guideEmptySectionBlocks]);
      await db.query(`INSERT INTO public.collections(id,account_id,category,title,slug,display_order)
        VALUES($1,$2,'books','Guide companion','guide-companion',0)`,[linkedList,account]);
      await db.query(`INSERT INTO public.collection_list_links
        (account_id,host_collection_id,host_category,linked_collection_id,linked_category,display_order)
        VALUES($1,$2,'guides',$3,'books',0)`,[account,item,linkedList]);
    }
    await db.query(`INSERT INTO public.media_assets(id,account_id,purpose,status,mime_type,byte_size,ready_at,content_sha256)
      VALUES($1,$2,'collection','ready','image/png',10,now(),sha256('undo fixture'))`,[media,account]);
    await db.query(`INSERT INTO public.media_objects(media_id,variant,storage_environment,object_key,mime_type,byte_size,content_sha256)
      VALUES($1,'original','local','local/'||$1::uuid::text,'image/png',10,sha256('undo fixture'))`,[media]);
    await db.query("INSERT INTO public.collection_media(collection_id,account_id,slot,media_id) VALUES($1,$2,'cover',$3)",[item,account,media]);
    const pilot=await launchPilot(fixture,false,true,undefined,false,false,true);
    try {
      const opened=pilot.context.waitForEvent("page");
      await pilot.guide.getByRole("link",{name:"Open dashboard",exact:true}).click();
      const page=await opened;
      page.setDefaultTimeout(8000);
      const itemUrl=pilot.origin+"/super-admin/accounts/"+account+"/content/"+type+"/"+item;
      await page.goto(itemUrl);
      await page.getByRole("button",{name:"Continue with Google",exact:true}).click();
      await page.getByRole("button",{name:"Test founder",exact:true}).click();
      await page.getByRole("navigation",{name:"Workspace",exact:true}).waitFor();
      await page.goto(itemUrl);
      const controls=page.getByRole("region",{name:"Content actions",exact:true});
      const button=(name:string)=>controls.getByRole("button",{name,exact:true});
      const row=async()=> (await db.query<{
        title:string; description:string; archived_at:Date|null; visibility:string; publication_state:string;
      }>("SELECT title,description,archived_at,visibility,publication_state FROM public.collections WHERE id=$1",[item])).rows[0];
      async function prepare(name:string,title?:string,description?:string) {
        await button(name).click();
        if (title!==undefined) await controls.getByLabel("Title",{exact:true}).fill(title);
        if (description!==undefined) await controls.getByLabel("Description",{exact:true}).fill(description);
        await button("Preview change").click();
        await controls.getByLabel("Confirmation",{exact:true}).fill("river-club");
      }
      async function apply(status:number) {
        const response=page.waitForResponse(r=>new URL(r.url()).pathname===adminApi+"/content/history/commit");
        await button("Apply change").click();
        const http=await response;
        expect(http.status(),await http.text()).toBe(status);
        return http;
      }

      await prepare("Edit "+type,"Revised title","Revised description");
      const first=await apply(200);
      await controls.getByText("Content updated.",{exact:true}).waitFor();
      expect(await row()).toMatchObject({title:"Revised title",description:"Revised description"});
      // A duplicate request reconciles the original result instead of applying twice.
      const request=first.request();
      const headers=await request.allHeaders();
      const replay=await page.evaluate(async({path,body,proof})=>{
        const response=await fetch(path,{method:"POST",headers:proof,body:JSON.stringify(body)});
        return {status:response.status,body:await response.json()};
      },{path:adminApi+"/content/history/commit",body:request.postDataJSON(),proof:{
        "Content-Type":"application/json","X-Admin-Session":headers["x-admin-session"],
        "X-Admin-Generation":headers["x-admin-generation"],"X-Admin-CSRF":headers["x-admin-csrf"],
      }});
      expect(replay.status).toBe(200);
      expect(replay.body).toEqual(await first.json());
      expect((await db.query("SELECT count(*)::int AS total FROM ops.content_revisions WHERE target_id=$1",[item])).rows[0].total).toBe(1);

      await prepare("Undo last change");
      await apply(200);
      await controls.getByText("Change undone.",{exact:true}).waitFor();
      expect(await row()).toMatchObject({title:"Original title",description:"Original description",archived_at:null});

      await prepare("Edit "+type,"Should stay pending");
      await db.query("UPDATE public.collections SET title='Creator updated',revision=revision+1 WHERE id=$1",[item]);
      await apply(409);
      await controls.getByRole("alert").waitFor();
      expect(await row()).toMatchObject({title:"Creator updated",archived_at:null});
      await button("Load current version").click();

      await prepare("Archive "+type);
      await apply(200);
      await controls.getByText("Content archived.",{exact:true}).waitFor();
      expect((await row()).archived_at).not.toBeNull();

      await page.getByRole("link",{name:"Audit",exact:true}).click();
      await page.locator("main summary").filter({hasText:"Archive content · Applied"}).click();
      await page.getByRole("button",{name:"Find content actions",exact:true}).click();
      await page.getByRole("link",{name:"Open content actions",exact:true}).click();
      await controls.getByText("Content is archived.",{exact:true}).waitFor();
      await prepare("Undo last change");
      const blocker=randomUUID();
      await db.query(`INSERT INTO public.collections(id,account_id,category,title,slug,display_order)
        VALUES($1,$2,$3,'Reused URL',$4,1)`,[blocker,account,category,slug]);
      await apply(409);
      await controls.getByRole("alert").waitFor();
      expect((await row()).archived_at).not.toBeNull();
      await db.query("DELETE FROM public.collections WHERE id=$1",[blocker]);

      await prepare("Undo last change");
      await db.query("UPDATE public.media_objects SET deleted_at=clock_timestamp() WHERE media_id=$1",[media]);
      await apply(409);
      expect((await row()).archived_at).not.toBeNull();
      await db.query("UPDATE public.media_objects SET deleted_at=NULL WHERE media_id=$1",[media]);
      await prepare("Undo last change");
      await apply(200);
      await controls.getByText("Change undone.",{exact:true}).waitFor();
      expect(await row()).toMatchObject({title:"Creator updated",archived_at:null,visibility:"public",publication_state:"published"});
      await prepare("Unpublish "+type);
      const unpublished=await apply(200);
      await controls.getByText("Content unpublished.",{exact:true}).waitFor();
      expect(await row()).toMatchObject({publication_state:"draft",visibility:"public",archived_at:null});
      const publicationRequest=unpublished.request();
      const publicationHeaders=await publicationRequest.allHeaders();
      const proof={
        "Content-Type":"application/json","X-Admin-Session":publicationHeaders["x-admin-session"],
        "X-Admin-Generation":publicationHeaders["x-admin-generation"],"X-Admin-CSRF":publicationHeaders["x-admin-csrf"],
      };
      async function publicDestination(version:string){
        return page.evaluate(async ({path,proof,target})=>{
          const response=await fetch(path,{method:"POST",headers:proof,body:JSON.stringify(target)});
          return {status:response.status,body:await response.json()};
        },{path:adminApi+"/public-view",proof,target:{id:item,type,version}});
      }
      expect(await publicDestination((await unpublished.json()).version)).toMatchObject({
        status:200,body:{guestVisible:false,url:null,qrUrl:null},
      });
      await prepare("Publish "+type);
      const published=await apply(200);
      await controls.getByText("Content published.",{exact:true}).waitFor();
      const destination=await publicDestination((await published.json()).version);
      expect(destination).toMatchObject({status:200,body:{guestVisible:true,url:expect.any(String),qrUrl:expect.any(String)}});
      expect(new URL(destination.body.qrUrl).searchParams.get("utm_source")).toBe("qr_code_scan");

      await prepare("Unpublish "+type);
      await apply(200);
      await prepare("Undo last change");
      await apply(200);
      expect(await row()).toMatchObject({publication_state:"published",visibility:"public",archived_at:null});

      if(type==="guide") {
        expect((await db.query("SELECT guide_type,tips_notes FROM public.guide_collection_details WHERE collection_id=$1",
          [item])).rows).toEqual([{guide_type:"itinerary",tips_notes:{text:"Retained guide tips"}}]);
        expect((await db.query("SELECT title FROM public.guide_sections WHERE collection_id=$1",[item])).rows)
          .toEqual([{title:"Original itinerary stop"}]);
        expect((await db.query("SELECT linked_collection_id FROM public.collection_list_links WHERE host_collection_id=$1",[item])).rows)
          .toEqual([{linked_collection_id:linkedList}]);
        await prepare("Archive guide");
        await apply(200);
        await prepare("Undo last change");
        await db.query("UPDATE public.collections SET title='Companion edited',revision=revision+1 WHERE id=$1",[linkedList]);
        await apply(409);
        expect((await row()).archived_at).not.toBeNull();
        expect((await db.query("SELECT title FROM public.collections WHERE id=$1",[linkedList])).rows)
          .toEqual([{title:"Companion edited"}]);
      }
      expect(pilot.externalRequests()).toBe(0);
    } finally {
      await pilot.close();
    }
  },120_000);

  it("edits and undoes one shared Games rating through the dashboard and both public list routes", async () => {
    const fixture = state();
    const {db,guest} = fixture;
    const accountId = fixture.fixture.linked;
    await db.query("INSERT INTO public.account_presentation(account_id) VALUES($1)",[accountId]);
    await db.query(`INSERT INTO public.account_category_settings(account_id,category,is_public,display_order)
      VALUES($1,'games',true,0)`,[accountId]);
    const repo = new ExplorersRecommendationRepository(guest);
    const entity = await repo.resolveGameEntity(accountId,{details:{title:"Shared river game"}},randomUUID());
    const createList = (title: string, slug: string) => repo.createCollection(accountId,{
      category:"games",title,slug,visibility:"public",publicationState:"published",
    },randomUUID());
    const first = await createList("River games","river-games");
    const second = await createList("Weekend games","weekend-games");
    const game = await repo.createRecommendation(accountId,{
      category:"games",entityId:entity.id,collectionId:first.id,expectedCollectionRevision:first.revision,
      userRating:4,publicationState:"published",
    },randomUUID());
    const shared = await repo.writeGameMembership(accountId,second.id,game.id,{
      expectedCollectionRevision:second.revision,expectedRecommendationRevision:game.revision,
    },randomUUID(),true);
    const target = {accountId,id:game.id,type:"recommendation"};
    const initialVersion = String(shared.recommendation.revision);

    const publicApp = request(createCanonicalApp(guest,resolveExplorersAuthConfig({
      EXPLORERS_PUBLIC_ORIGIN:"http://127.0.0.1:51643",EXPLORERS_AUTH_SECRET:"games-rating-browser-fixture-".repeat(3),
      GOOGLE_CLIENT_ID:"fixture-only",GOOGLE_CLIENT_SECRET:"fixture-only",
    })).app);
    const readParents = async () => (await db.query<{id:string;revision:string;display_order:number}>(
      `SELECT c.id,c.revision::text,ci.display_order FROM public.collection_items ci
       JOIN public.guest_collections c ON (c.account_id,c.id)=(ci.account_id,ci.collection_id)
       WHERE ci.account_id=$1 AND ci.recommendation_id=$2 ORDER BY c.id`,[accountId,game.id],
    )).rows;
    const expectedParents = await readParents();
    expect(expectedParents.map(parent=>parent.id)).toEqual([first.id,second.id].sort());
    async function verifyPublicRating(rating: number) {
      expect(await readParents()).toEqual(expectedParents);
      for (const slug of [first.slug,second.slug]) {
        const publicDetail = await publicApp.get(
          "/api/explorers/v1/public/profiles/river-club/collections/games/"+slug+"/recommendations/"+game.id,
        );
        expect(publicDetail.status,publicDetail.text).toBe(200);
        expect(publicDetail.body.recommendation).toMatchObject({id:game.id,userRating:rating});
        const listPage = await publicApp.get("/api/explorers/v1/profiles/river-club/recommendations/games/"+slug);
        expect(listPage.status,listPage.text).toBe(200);
        expect(listPage.body.gameLists[0].recommendations).toEqual(
          expect.arrayContaining([expect.objectContaining({id:game.id,userRating:rating})]),
        );
      }
    }
    await verifyPublicRating(4);

    const pilot = await launchPilot(fixture,false,true,undefined,false,false,true);
    try {
      const opened = pilot.context.waitForEvent("page");
      await pilot.guide.getByRole("link",{name:"Open dashboard",exact:true}).click();
      const page = await opened;
      page.setDefaultTimeout(8000);
      const itemUrl = pilot.origin+"/super-admin/accounts/"+accountId+"/content/recommendation/"+game.id;
      await page.goto(itemUrl);
      await page.getByRole("button",{name:"Continue with Google",exact:true}).click();
      await page.getByRole("button",{name:"Test founder",exact:true}).click();
      await page.getByRole("navigation",{name:"Workspace",exact:true}).waitFor();
      await page.goto(itemUrl);
      const controls = page.getByRole("region",{name:"Content actions",exact:true});
      const button = (name: string) => controls.getByRole("button",{name,exact:true});
      async function confirmAction(version: string, change: object, review?: () => Promise<void>) {
        const proposed = page.waitForResponse(response=>new URL(response.url()).pathname===adminApi+"/content/history/preview");
        await button("Preview change").click();
        const previewResponse = await proposed;
        expect(previewResponse.status(),await previewResponse.text()).toBe(200);
        const {confirmation,previewId,requestKey,rating} = await previewResponse.json();
        const previewInput = previewResponse.request().postDataJSON();
        expect(previewInput).toMatchObject({...target,version,requestKey,change});
        await review?.();
        expect(await button("Apply change").isDisabled()).toBe(true);
        await controls.getByLabel("Confirmation",{exact:true}).fill(confirmation);
        const committed = page.waitForResponse(response=>new URL(response.url()).pathname===adminApi+"/content/history/commit");
        await button("Apply change").click();
        const receiptResponse = await committed;
        expect(receiptResponse.status(),await receiptResponse.text()).toBe(200);
        expect(receiptResponse.request().postDataJSON()).toEqual({...previewInput,previewId,confirmation});
        const receipt = await receiptResponse.json();
        expect(receipt).toMatchObject({requestKey,state:"applied",archived:false});
        expect(BigInt(receipt.version)).toBeGreaterThan(BigInt(version));
        return {receipt,rating};
      }

      await controls.getByText("Current rating",{exact:false}).filter({hasText:"4 out of 10"}).waitFor();
      expect(await button("Archive recommendation").count()).toBe(0);
      expect(await button("Publish recommendation").count()).toBe(0);
      await button("Edit rating").click();
      await controls.getByRole("combobox",{name:"Rating",exact:true}).selectOption("9");
      const edited = await confirmAction(initialVersion,{type:"edit_rating",rating:9},async()=>{
        await controls.getByText("Previous rating",{exact:false}).filter({hasText:"4 out of 10"}).waitFor();
        await controls.getByText("New rating",{exact:false}).filter({hasText:"9 out of 10"}).waitFor();
      });
      expect(edited.rating).toBe(4);
      await controls.getByText("Rating updated.",{exact:true}).waitFor();
      await controls.getByText("Current rating",{exact:false}).filter({hasText:"9 out of 10"}).waitFor();
      await verifyPublicRating(9);

      await button("Undo last change").click();
      await confirmAction(edited.receipt.version,{type:"undo",revisionId:edited.receipt.revisionId});
      await controls.getByText("Change undone.",{exact:true}).waitFor();
      await controls.getByText("Current rating",{exact:false}).filter({hasText:"4 out of 10"}).waitFor();
      await verifyPublicRating(4);
      expect(pilot.externalRequests()).toBe(0);
    } finally {
      await pilot.close();
    }
  },120_000);
  it("creates private list and guide drafts and undoes a creation from its exact actions", async()=>{
    const fixture=state();
    const {db}=fixture;
    const account=fixture.fixture.linked;
    const pilot=await launchPilot(fixture,false,true,undefined,false,false,true);
    try{
      const page=await pilot.context.newPage();
      page.setDefaultTimeout(8000);
      const accountContent=pilot.origin+"/super-admin/accounts/"+account+"/content";
      await page.goto(accountContent);
      await page.getByRole("button",{name:"Continue with Google",exact:true}).click();
      await page.getByRole("button",{name:"Test founder",exact:true}).click();
      await page.getByRole("navigation",{name:"Workspace",exact:true}).waitFor();
      for(const [category,kind] of [["books","list"],["guides","guide"]] as const){
        await page.goto(accountContent);
        await page.getByRole("button",{name:"Create list or guide",exact:true}).click();
        const form=page.getByRole("region",{name:"Create list or guide",exact:true});
        const slug="founder-private-"+kind;
        await form.getByRole("combobox",{name:"Category",exact:true}).selectOption(category);
        await form.getByLabel("Title",{exact:true}).fill("Founder private "+kind);
        await form.getByLabel("URL slug",{exact:true}).fill(slug);
        await form.getByRole("button",{name:"Preview private draft",exact:true}).click();
        await form.getByLabel("Confirmation",{exact:true}).fill("river-club");
        await form.getByRole("button",{name:"Create private draft",exact:true}).click();
        await form.getByText("Private "+kind+" draft created.",{exact:true}).waitFor();
        const {rows:[draft]}=await db.query("SELECT id,visibility,publication_state FROM public.collections WHERE account_id=$1 AND slug=$2",[account,slug]);
        expect(draft).toMatchObject({visibility:"private",publication_state:"draft"});
        expect((await db.query("SELECT 1 FROM public.guest_collections WHERE id=$1",[draft.id])).rowCount).toBe(0);
        await form.getByRole("link",{name:"Open draft actions",exact:true}).click();
        expect(new URL(page.url()).pathname).toBe("/super-admin/accounts/"+account+"/content/"+kind+"/"+draft.id);
        const actions=page.getByRole("region",{name:"Content actions",exact:true});
        await actions.getByRole("button",{name:"Undo draft creation",exact:true}).click();
        await actions.getByRole("button",{name:"Preview change",exact:true}).click();
        await actions.getByLabel("Confirmation",{exact:true}).fill("river-club");
        await actions.getByRole("button",{name:"Apply change",exact:true}).click();
        await actions.getByText("Draft archived.",{exact:true}).waitFor();
        expect((await db.query("SELECT archived_at IS NOT NULL AS archived FROM public.collections WHERE id=$1",[draft.id])).rows[0])
          .toEqual({archived:true});
      }
    }finally{await pilot.close();}
  },60_000);

  it("populates, publishes, withdraws and restores a new list and guide through their guest destinations", async () => {
    const fixture = state();
    const { db, guest } = fixture;
    const account = fixture.fixture.linked;
    await db.query("INSERT INTO public.account_presentation(account_id) VALUES($1)", [account]);
    await db.query("INSERT INTO public.account_category_settings(account_id,category,is_public,display_order) VALUES($1,'games',true,0),($1,'guides',true,1)", [account]);
    const repo = new ExplorersRecommendationRepository(guest);
    const entity = await repo.resolveGameEntity(account, { details: { title: "River puzzle" } }, randomUUID());
    const parent = await repo.createCollection(account, { category: "games", title: "Original games",
      slug: "original-games", visibility: "public", publicationState: "published" }, randomUUID());
    await repo.createRecommendation(account, { category: "games", entityId: entity.id, collectionId: parent.id,
      expectedCollectionRevision: parent.revision, userRating: 4, publicationState: "published" }, randomUUID());
    const publicApp = request(createCanonicalApp(guest, resolveExplorersAuthConfig({
      EXPLORERS_PUBLIC_ORIGIN: "http://127.0.0.1:51646",
      EXPLORERS_AUTH_SECRET: "publication-browser-fixture-".repeat(3),
      GOOGLE_CLIENT_ID: "fixture-only", GOOGLE_CLIENT_SECRET: "fixture-only",
    })).app);
    const pilot = await launchPilot(fixture, false, true, undefined, false, false, true);
    try {
      const page = await pilot.context.newPage();
      page.setDefaultTimeout(8_000);
      const accountContent = pilot.origin + "/super-admin/accounts/" + account + "/content";
      await page.goto(accountContent);
      await page.getByRole("button", { name: "Continue with Google", exact: true }).click();
      await page.getByRole("button", { name: "Test founder", exact: true }).click();
      await page.getByRole("navigation", { name: "Workspace", exact: true }).waitFor();
      for (const [category, kind, width] of [["games", "list", 390], ["guides", "guide", 1400]] as const) {
        await page.setViewportSize({ width, height: 890 });
        await page.goto(accountContent);
        await page.getByRole("button", { name: "Create list or guide", exact: true }).click();
        const form = page.getByRole("region", { name: "Create list or guide", exact: true });
        const slug = "founder-public-" + kind;
        const title = "Founder public " + kind;
        const entry = kind === "list" ? "River puzzle" : "Riverside stop";
        await form.getByRole("combobox", { name: "Category", exact: true }).selectOption(category);
        await form.getByLabel("Title", { exact: true }).fill(title);
        await form.getByLabel("URL slug", { exact: true }).fill(slug);
        await form.getByRole("button", { name: "Preview private draft", exact: true }).click();
        await form.getByLabel("Confirmation", { exact: true }).fill("river-club");
        await form.getByRole("button", { name: "Create private draft", exact: true }).click();
        await form.getByRole("link", { name: "Open draft actions", exact: true }).click();
        const item = new URL(page.url()).pathname.split("/").at(-1);
        const controls = page.getByRole("region", { name: "Content actions", exact: true });
        const button = (name: string) => controls.getByRole("button", { name, exact: true });
        const categoryPath = "/api/explorers/v1/profiles/river-club/recommendations/" + category;
        async function guestVisibility(expected: boolean) {
          const detail = await publicApp.get(categoryPath + "/" + slug);
          expect(detail.status).toBe(expected ? 200 : 404);
          if (expected) expect(detail.text).toContain(entry);
          const catalogue = await publicApp.get(categoryPath).expect(200);
          expect(catalogue.text.includes(slug)).toBe(expected);
        }
        async function confirmChange(message: string) {
          await button("Preview change").click();
          await controls.getByLabel("Confirmation", { exact: true }).fill("river-club");
          const applied = page.waitForResponse(response => new URL(response.url()).pathname === adminApi + "/content/history/commit");
          await button("Apply change").click();
          const response = await applied;
          expect(response.status(), await response.text()).toBe(200);
          await controls.getByText(message, { exact: true }).waitFor();
          return response;
        }
        await guestVisibility(false);
        await button(kind === "list" ? "Add recommendation" : "Add guide section").click();
        if (kind === "list") {
          await controls.getByRole("combobox", { name: "Recommendation" }).selectOption({ label: entry });
        } else {
          await controls.getByLabel("Section title", { exact: true }).fill(entry);
          await controls.getByLabel("Section description", { exact: true }).fill("Start at the bridge.");
        }
        await confirmChange("Content added to the private draft.");
        await guestVisibility(false);
        await button("Publish " + kind).click();
        const published = await confirmChange("Content published.");
        await guestVisibility(true);
        const { version } = await published.json();
        const headers = await published.request().allHeaders();
        const destination = await page.evaluate(async ({ path, proof, target }) => {
          const response = await fetch(path, { method: "POST", headers: proof, body: JSON.stringify(target) });
          return { status: response.status, body: await response.json() };
        }, { path: adminApi + "/public-view", target: { id: item, type: kind, version }, proof: {
          "Content-Type": "application/json", "X-Admin-Session": headers["x-admin-session"],
          "X-Admin-Generation": headers["x-admin-generation"], "X-Admin-CSRF": headers["x-admin-csrf"],
        } });
        expect(destination).toMatchObject({ status: 200, body: { guestVisible: true, url: expect.any(String), qrUrl: expect.any(String) } });
        expect(new URL(destination.body.url).pathname).toContain(slug);
        const qr = new URL(destination.body.qrUrl);
        expect(qr.pathname).toBe(new URL(destination.body.url).pathname);
        expect(qr.searchParams.get("utm_source")).toBe("qr_code_scan");
        await button("Unpublish " + kind).click();
        await confirmChange("Content unpublished.");
        await guestVisibility(false);
        await button("Undo last change").click();
        await confirmChange("Change undone.");
        await guestVisibility(true);
      }
      expect(pilot.externalRequests()).toBe(0);
    } finally {
      await pilot.close();
    }
  }, 90_000);

});
