import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import type { LifecycleObservation } from "../../tunes/shared/explorersLifecycleObservation";

const statusPath = "/api/explorers/v1/recovery/status";
const completePath = "/api/explorers/v1/recovery/complete";
const signInPath = "/api/auth/sign-in/social";
const accountId = "44444444-4444-4444-8444-444444444444";
const operationId = "55555555-5555-4555-8555-555555555555";
const revision = 3;
const pending: LifecycleObservation = { outcome: "pending", accountId, revision, status: "suspended", operationId, kind: "deactivate" };
const terminal: LifecycleObservation = { outcome: "terminal", accountId, revision, status: "deleted", operationId };

async function mockRecovery(context: BrowserContext, recovery: LifecycleObservation, completionStatus?: 200 | 409) {
  const calls = { status: 0, completion: [] as unknown[], recoveryStart: 0, legacy: 0 };
  await context.route("**/api/auth/get-session", route => route.fulfill({ json: null }));
  await context.route(`**${statusPath}`, async route => {
    expect(route.request().method()).toBe("GET");
    calls.status++;
    await route.fulfill({ json: { recovery } });
  });
  await context.route(`**${completePath}`, async route => {
    expect(route.request().method()).toBe("POST");
    calls.completion.push(route.request().postDataJSON());
    await route.fulfill(completionStatus === 200
      ? { status: 200, json: { lifecycle: { accountId, revision: revision + 1, status: "active" } } }
      : { status: 409, json: { error: { code: "CONFLICT", message: "Account changed", requestId: operationId } } });
  });
  await context.route("**/api/explorers/v1/recovery/start", async route => {
    calls.recoveryStart++;
    await route.abort();
  });
  await context.route("**/api/user/reactivate*", async route => {
    calls.legacy++;
    await route.abort();
  });
  return calls;
}

async function openConfirmation(page: Page) {
  const status = page.waitForResponse(response => new URL(response.url()).pathname === statusPath);
  await page.goto("/reactivate-confirm");
  expect((await status).status()).toBe(200);
}

async function confirmRecovery(page: Page) {
  const completion = page.waitForResponse(response => new URL(response.url()).pathname === completePath);
  await page.getByRole("button", { name: "Reactivate account", exact: true }).click();
  return (await completion).status();
}

test("reactivation replacement conflict is rendered as retry-safe failure", async ({ context, page }) => {
  const calls = await mockRecovery(context, pending, 409);
  await openConfirmation(page);
  expect(await confirmRecovery(page)).toBe(409);
  await expect(page.getByRole("alert")).toHaveText("Recovery could not finish. The proof may have expired or already been used.");
  await expect(page.getByRole("heading", { name: "Account reactivated" })).toHaveCount(0);
  await page.getByRole("button", { name: "Try Google recovery again", exact: true }).click();
  await expect(page).toHaveURL(/\/reactivate$/);
  await expect(page.getByRole("button", { name: "Continue with Google", exact: true })).toBeVisible();
  expect(calls).toEqual({ status: 1, completion: [{ expectedRevision: revision }], recoveryStart: 0, legacy: 0 });
});

test("a permanently deleted account cannot submit or retry reactivation", async ({ context, page }) => {
  const calls = await mockRecovery(context, terminal);
  await openConfirmation(page);
  await expect(page.getByRole("heading", { name: "This account was deleted", exact: true })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveText("Deletion is permanent, so it cannot be recovered. You can start again with a new account.");
  await expect(page.getByRole("button", { name: /^(Reactivate account|Try Google recovery again|Sign in with Google)$/ })).toHaveCount(0);
  await expect(page).toHaveURL(/\/reactivate-confirm$/);
  expect(calls).toEqual({ status: 1, completion: [], recoveryStart: 0, legacy: 0 });
});

test("exact current reactivation tuple reaches the completion destination", async ({ context, page }) => {
  const calls = await mockRecovery(context, pending, 200);
  const signIns: unknown[] = [];
  const destination = "/__fixtures/google-sign-in";
  await context.route(`**${destination}`, route => route.fulfill({ body: "Local Google sign-in fixture" }));
  await context.route(`**${signInPath}`, async route => {
    expect(route.request().method()).toBe("POST");
    signIns.push(route.request().postDataJSON());
    await route.fulfill({ json: { url: destination } });
  });

  await openConfirmation(page);
  expect(await confirmRecovery(page)).toBe(200);
  await expect(page.getByRole("heading", { name: "Account reactivated", exact: true })).toBeVisible();
  await expect(page.getByText("Sign in with Google again to create a fresh session.")).toBeVisible();
  const signIn = page.waitForResponse(response => new URL(response.url()).pathname === signInPath);
  await page.getByRole("button", { name: "Sign in with Google", exact: true }).click();
  expect((await signIn).status()).toBe(200);
  await expect(page).toHaveURL(/\/__fixtures\/google-sign-in$/);
  expect(signIns).toEqual([{ provider: "google", callbackURL: "/google-auth/callback", errorCallbackURL: "/google-auth/callback" }]);
  expect(calls).toEqual({ status: 1, completion: [{ expectedRevision: revision }], recoveryStart: 0, legacy: 0 });
});
