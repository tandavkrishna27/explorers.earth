import {describe,expect,it} from "vitest";
import {editionFixture} from "./seedContentFixture";
import {renderSeedProfile} from "../../publicProfile/seededProfile";

const page={
  username:"ana-travel",unclaimed:true,source:"https://instagram.com/travel.ana",
  profile:{name:"Travel Ana",accountType:"creator" as const,bio:"Explore <together>",sources:[]},
  content:editionFixture(),publicationId:"internal-only",path:"/ana-travel",
};
describe("Seeded guest presentation",()=>{
  it("shows attributed lists, resolved guide stops, stable links and claim help without releasing internal metadata",()=>{
    const html=renderSeedProfile(page,"https://example.test");
    expect(html).toContain("Unclaimed · Added by Explorers");
    expect(html).toContain("Claim this profile");
    expect(html).toContain("Request correction or removal");
    expect(html).toContain('href="https://instagram.com/travel.ana"');
    expect(html).toContain('href="/ana-travel/places/my-places"');
    expect(html).toContain('href="/ana-travel/guides/weekend"');
    expect(html).toContain('href="https://example.test/ana-travel"');
    expect(html).toContain("Explore &lt;together&gt;");
    expect(html).not.toContain("internal-only");
    const guide=renderSeedProfile(page,"https://example.test","guides","weekend");
    expect(guide).toContain("Take the morning train.");
    expect(guide).toContain("Demo");
    expect(guide).toContain("River Club");
    expect(guide).not.toContain("My movies");
    expect(renderSeedProfile(page,"https://example.test","places","other")).toBeNull();
  });
  it("retains attribution, hides claim controls after handover and supports an empty profile",()=>{
    const html=renderSeedProfile({...page,unclaimed:false,content:{lists:[],guides:[]}},"https://example.test");
    expect(html).not.toContain("Claim this profile");
    expect(html).not.toContain("Unclaimed");
    expect(html).toContain("Travel Ana");
    expect(html).toContain("https://instagram.com/travel.ana");
    expect(html).toContain("Request correction or removal");
  });
});
