import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createInstance } from "i18next";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import english from "../../../../i18n/resources/en.json";
import { openInstagramAuthorization } from "../../api/instagramConnection";
import InstagramConnectionSettings from "../InstagramConnectionSettings";

vi.mock("../../api/instagramConnection", async (original) => ({
  ...await original<typeof import("../../api/instagramConnection")>(),
  openInstagramAuthorization: vi.fn(),
}));

const translations = createInstance();
const request = vi.fn<typeof fetch>();
const endpoint = "/api/explorers/v1/instagram/connection";
const authorizationUrl = "https://www.instagram.com/oauth/authorize?client_id=test&state=test";
const connected = { connection: { username: "example.studio", verifiedAt: "2026-12-14T12:00:00.000Z" } };
const disconnected = { connection: null };
const connectButton = () => screen.findByRole("button", { name: "Connect Instagram" });
const disconnectButton = () => screen.findByRole("button", { name: "Disconnect Instagram" });
const current = () => true;

function RouteProbe() {
  const { pathname, search, hash } = useLocation();
  return <span data-testid="route">{pathname}{search}{hash}</span>;
}

function renderSettings(route = "/settings", isCurrent = current) {
  return render(
    <MemoryRouter initialEntries={[route]}>
      <I18nextProvider i18n={translations}>
        <InstagramConnectionSettings userId="expected-user" isCurrent={isCurrent} visible />
        <RouteProbe />
      </I18nextProvider>
    </MemoryRouter>,
  );
}

beforeAll(async () => {
  await translations.init({ lng: "en", resources: { en: { translation: english } }, interpolation: { escapeValue: false } });
});

beforeEach(() => {
  request.mockReset();
  vi.mocked(openInstagramAuthorization).mockReset();
  vi.stubGlobal("fetch", request);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Instagram connected accounts", () => {
  it("hides the panel when the optional feature is unavailable", async () => {
    request.mockResolvedValue(new Response(null, { status: 404 }));
    renderSettings();
    await waitFor(() => expect(screen.queryByRole("region", { name: "Connected accounts" })).toBeNull());
    expect(request).toHaveBeenCalledExactlyOnceWith(endpoint, expect.objectContaining({ method: "GET", credentials: "include", cache: "no-store",
      headers: { "X-Explorers-Expected-User": "expected-user" } }));
  });

  it("exposes a status failure and retries without assuming the account is disconnected", async () => {
    request.mockResolvedValueOnce(Response.json({})).mockResolvedValueOnce(Response.json(disconnected));
    renderSettings();
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not check your Instagram connection.");
    expect(screen.queryByRole("button", { name: "Connect Instagram" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Retry Instagram status" }));
    expect(await connectButton()).toBeEnabled();
    expect(screen.getByRole("region", { name: "Connected accounts" })).toHaveFocus();
  });

  it("starts OAuth once with the signed-in session before opening the provider", async () => {
    let respond!: (response: Response) => void;
    request.mockResolvedValueOnce(Response.json(disconnected)).mockImplementationOnce(() => new Promise(resolve => { respond = resolve; }));
    renderSettings();
    const button = await connectButton();
    button.focus();
    await userEvent.keyboard("{Enter}{Enter}");
    expect(button).toHaveFocus();
    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(request).toHaveBeenCalledTimes(2);
    expect(request).toHaveBeenLastCalledWith(`${endpoint}/start`, expect.objectContaining({ method: "POST", credentials: "include", redirect: "error" }));
    await act(async () => respond(Response.json({ authorizationUrl })));
    expect(openInstagramAuthorization).toHaveBeenCalledExactlyOnceWith(authorizationUrl);
  });

  it.each([
    "http://www.instagram.com/oauth/authorize",
    "https://www.instagram.com.example.invalid/oauth/authorize",
    "https://name:password@www.instagram.com/oauth/authorize",
    "https://www.instagram.com/another/path",
  ])("does not navigate to an unexpected authorization URL (%s)", async (url) => {
    request.mockResolvedValueOnce(Response.json(disconnected)).mockResolvedValueOnce(Response.json({ authorizationUrl: url }));
    renderSettings();
    await userEvent.click(await connectButton());
    expect(await screen.findByText(/Could not open Instagram/)).toBeInTheDocument();
    expect(openInstagramAuthorization).not.toHaveBeenCalled();
    expect(await connectButton()).toHaveAttribute("aria-disabled", "false");
  });

  it("shows a verified handle and disconnects only after the server confirms the change", async () => {
    request.mockResolvedValueOnce(Response.json(connected))
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    renderSettings();
    expect(await screen.findByText("Verified as @example.studio")).toBeInTheDocument();
    expect(screen.getByText(/Verified on/)).toHaveTextContent("2026");
    expect(screen.getByText(/Profiles you’ve already claimed stay yours/)).toBeInTheDocument();
    const button = await disconnectButton();
    await userEvent.click(button);
    expect(await screen.findByText(/Could not disconnect Instagram/)).toBeInTheDocument();
    expect(screen.getByText("Verified as @example.studio")).toBeInTheDocument();
    await userEvent.click(button);
    expect(await screen.findByText("Instagram disconnected. Your existing claims are unchanged.")).toBeInTheDocument();
    expect(await connectButton()).toHaveFocus();
    expect(request).toHaveBeenLastCalledWith(endpoint, expect.objectContaining({ method: "DELETE", credentials: "include" }));
  });

  it.each([
    ["connected", connected, "Instagram connected."],
    ["connected", disconnected, "Could not confirm the Instagram connection. Try connecting again."],
    ["canceled", disconnected, "Instagram connection canceled."],
    ["unsupported", disconnected, "Instagram connections require a Creator or Business account."],
    ["error", disconnected, "Could not finish connecting Instagram. Try again."],
  ])("consumes the %s return result while retaining other location state", async (result, response, message) => {
    request.mockResolvedValueOnce(Response.json(response));
    renderSettings(`/settings?tab=account&instagram=${result}&view=compact#settings-panel-account`);
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.getByTestId("route")).toHaveTextContent("/settings?tab=account&view=compact#settings-panel-account");
    expect(screen.getByRole("region", { name: "Connected accounts" })).toHaveFocus();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("ignores an OAuth start that completes after the signed-in account changes", async () => {
    let respond!: (response: Response) => void;
    let active = true;
    request.mockResolvedValueOnce(Response.json(disconnected)).mockImplementationOnce(() => new Promise(resolve => { respond = resolve; }));
    renderSettings("/settings", () => active);
    fireEvent.click(await connectButton());
    active = false;
    await act(async () => respond(Response.json({ authorizationUrl })));
    expect(openInstagramAuthorization).not.toHaveBeenCalled();
  });
});
