import { json, type RequestHandler } from "express";
import { requestIdFor } from "../http/requestId";

export type AuthoringRoute = { method: "POST" | "PATCH" | "PUT" | "DELETE"; path: string };

export const phase1Authoring: readonly AuthoringRoute[] = [
  {method:"POST",path:"/api/explorers/v1/targets/:id/change"},
  {method:"POST",path:"/api/explorers/v1/targets/:id/change-preview"},
  {method:"POST",path:"/api/explorers/v1/offerings/:id/runs"},
  {method:"PATCH",path:"/api/explorers/v1/runs/:id"},
  {method:"POST",path:"/api/explorers/v1/offerings"},
  {method:"PATCH",path:"/api/explorers/v1/offerings/:id"},
];
const uuid = /^[\da-f]{8}-[\da-f]{4}-[1-8][\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i;
function matches(template:string,path:string) {
  const actual=path.split("/"), parts=template.split("/");
  return actual.length===parts.length && parts.every((part,i)=>part===":id"?uuid.test(actual[i]):actual[i]===part);
}

/** Keep legacy content budgets. Each additional authoring route must opt in explicitly. */
export function contentBodyParser(authoring: readonly AuthoringRoute[] = []): RequestHandler {
  const standard = json({ limit: "64kb" }), content = json({ limit: 1024 * 1024 });
  return (req, res, next) => {
    const legacy = ["POST", "PATCH", "DELETE", "PUT"].includes(req.method)
      && /^\/api\/explorers\/v1\/(recommendations|collections)(?:\/|$)/.test(req.path);
    const large = legacy || (req.method==="POST"&&req.path==="/api/explorers/v1/guides") || authoring.some(route => route.method === req.method && matches(route.path,req.path));
    (large ? content : standard)(req, res, error => {
      if ((large || (req.method === "PATCH" && /^\/api\/explorers\/v1\/targets\/[^/]+\/access\/?$/i.test(req.path))) && error?.type === "entity.too.large") {
        const requestId = requestIdFor(req);
        res.set("Cache-Control", "no-store").set("X-Request-Id", requestId).status(413)
          .json({ error: { code: "RESOURCE_TOO_LARGE", message: "Content command exceeds the request byte bound", requestId } });
        return;
      }
      next(error);
    });
  };
}
