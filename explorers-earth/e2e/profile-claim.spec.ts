import { expect, test } from "@playwright/test";
import { denyHostedEgress } from "./setup/deny-hosted-egress";

const claimPath = "/claim/continue";
const claimApiPath = "/api/explorers/v1/claim";
const target = {
  displayName: "Field & Forest Studio",
  username: "field-and-forest",
  photoUrl: null,
  expectedInstagramHandle: "field.forest",
};

test.beforeEach(async ({ page }) => {
  await denyHostedEgress(page);
});

for (const viewport of [{ width: 320, height: 700 }, { width: 1440, height: 900 }]) {
  test(`fits claim actions and supports keyboard navigation at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.route(`**${claimApiPath}`, route => route.fulfill({
      json: {
        target: {
          ...target,
          displayName: "FieldAndForestTravelDocumentationForExplorers",
          expectedInstagramHandle: "field.and.forest.travel.guides",
        },
        state: { kind: "signedIn", connectedInstagramHandle: "field.and.forest.travel.other" },
      },
    }));

    await page.goto(claimPath);
    await expect(page.getByRole("heading", { level: 1, name: "Claim profile" })).toBeVisible();
    await expect(page.getByRole("status")).toContainText("doesn’t match");
    await page.keyboard.press("Tab");
    const connect = page.getByRole("button", { name: "Connect another Instagram account" });
    await expect(connect).toBeFocused();
    const bounds = await connect.boundingBox();
    expect(bounds?.height).toBeGreaterThanOrEqual(44);

    await page.keyboard.press("Tab");
    const help = page.getByRole("button", { name: "Request help" });
    await expect(help).toBeFocused();
    const width = await page.evaluate(() => ({
      viewport: document.documentElement.clientWidth,
      content: document.documentElement.scrollWidth,
    }));
    expect(width.content).toBe(width.viewport);
  });
}

test("opens the exact public claim route and resumes from fresh server state after provider redirects", async ({ page, baseURL }) => {
  let connectedInstagramHandle: string | null = null;
  let signedIn = false;
  let confirmations = 0;
  const unrelatedRequests: string[] = [];
  const googleUrl = "https://accounts.google.com/o/oauth2/v2/auth?state=fixture";
  const instagramUrl = "https://www.facebook.com/dialog/oauth?config_id=123&state=fixture";
  const returnToClaim = new URL(claimPath, baseURL).href;

  await page.route(/\/api\/(auth\/get-session|explorers\/v1\/me|public\/)/, route => {
    unrelatedRequests.push(new URL(route.request().url()).pathname);
    return route.fulfill({ status: 404 });
  });
  await page.route(`**${claimApiPath}`, route => route.fulfill({
    json: { target, state: signedIn ? { kind: "signedIn", connectedInstagramHandle } : { kind: "signedOut" } },
  }));
  await page.route("**/api/auth/sign-in/social", route => {
    expect(route.request().method()).toBe("POST");
    expect(route.request().postDataJSON()).toEqual({
      provider: "google",
      callbackURL: claimPath,
      errorCallbackURL: claimPath,
      newUserCallbackURL: claimPath,
    });
    return route.fulfill({ json: { url: googleUrl } });
  });
  await page.route(googleUrl, route => {
    signedIn = true;
    return route.fulfill({ status: 302, headers: { Location: returnToClaim } });
  });
  await page.route(`**${claimApiPath}/instagram`, route => {
    expect(route.request().method()).toBe("POST");
    return route.fulfill({ json: { authorizationUrl: instagramUrl } });
  });
  await page.route(instagramUrl, route => {
    connectedInstagramHandle = "FIELD.FOREST";
    return route.fulfill({ status: 302, headers: { Location: returnToClaim } });
  });
  await page.route(`**${claimApiPath}/confirm`, route => {
    expect(route.request().method()).toBe("POST");
    confirmations += 1;
    return route.fulfill({ status: 204 });
  });

  await page.goto(`${claimPath}?connectedInstagramHandle=field.forest&username=someone-else`);
  await expect(page.getByText("Explorers @field-and-forest")).toBeVisible();
  await expect(page.getByRole("button", { name: "Confirm claim" })).toHaveCount(0);
  await page.getByRole("button", { name: "Sign in or create an account" }).click();
  await page.getByRole("button", { name: "Connect Instagram", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Connected Instagram @FIELD.FOREST");
  expect(confirmations).toBe(0);
  await page.getByRole("button", { name: "Confirm claim" }).click();
  await expect(page.getByRole("status")).toHaveText("Profile claimed.");
  await expect(page.getByRole("link", { name: "View profile" })).toHaveAttribute("href", "/field-and-forest");
  expect(confirmations).toBe(1);
  expect(unrelatedRequests).toEqual([]);
});

test("offers support and no claim action when the backend is absent", async ({ page }) => {
  await page.route(`**${claimApiPath}`, route => route.fulfill({ status: 404 }));
  await page.goto(claimPath);

  await expect(page.getByRole("status")).toContainText("This profile claim is unavailable");
  await expect(page.getByRole("button")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Contact support" })).toHaveAttribute("href", "/contact");
});
