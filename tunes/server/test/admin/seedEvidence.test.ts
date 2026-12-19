import {expect,it} from "vitest";
import {isPublicSeedUrl} from "../../../shared/admin/seedEvidence";

it("accepts an attributable public post",()=>{
  expect(isPublicSeedUrl("https://www.instagram.com/p/example/")).toBe(true);
});
it.each(["http://example.org","https://u@example.com","https://localhost/x","https://127.1/a",
  "https://[::1]/","https://0x7f000001","https://10.1.1.1/x","https://db.internal",
  "https://app.local./","https://intranet","https://example.org:999/x","https://example.org/?access_token=abcd",
  "https://example.org/#token=abc","https://example.org/\\a","https:///example.org",
  "https://a.b.example.org/?X-Amz-Signature=secret"])("rejects unsuitable source %s",url=>{
    expect(isPublicSeedUrl(url)).toBe(false);
  });

it.each(["?apiKey=private","?accessToken=private","?sessionid=private","#/route?token=private"])("rejects credential %s",query=>{
  expect(isPublicSeedUrl("https://example.org/post"+query)).toBe(false);
});
