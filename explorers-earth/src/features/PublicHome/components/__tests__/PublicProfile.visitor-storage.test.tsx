import { ApolloClient, ApolloLink, ApolloProvider, InMemoryCache } from "@apollo/client";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// ANL-01: the owner approved anonymous, cookie-less, storage-less counting on public pages.
// A visitor's page load (auth bootstrap, render, the anonymous view event) must leave
// localStorage, sessionStorage and cookies exactly as empty as it found them.

const { state } = vi.hoisted(() => ({ state: { account: null as Record<string, any> | null } }));

vi.mock("@apollo/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@apollo/client")>();
  return { ...actual, useQuery: () => ({ data: undefined, loading: false }) };
});

vi.mock("../../api/usePublicProfileShell", () => ({
  usePublicProfileShell: () => ({
    data: state.account,
    loading: false,
    error: null,
    refetch: vi.fn(),
  }),
}));



vi.mock("../../../../hooks/useQRActions", () => ({
  useQRActions: vi.fn(),
}));

vi.mock("../../../../hooks/useMediaViewer", () => ({
  convertToMediaItems: () => [],
  useMediaViewer: () => ({
    isOpen: false,
    currentIndex: 0,
    openViewer: vi.fn(),
    closeViewer: vi.fn(),
  }),
}));

vi.mock("../../../../components/SEO", () => ({
  default: (props: Record<string, any>) => {
    void props;
    return null;
  },
}));
vi.mock("../../../../components/ui/QRModal", () => ({ default: () => null }));
vi.mock("../../../../components/ui/MediaViewer", () => ({
  default: (props: Record<string, any>) => {
    return null;
  },
}));
vi.mock("../../../../components/ui/FeedLayout", () => ({
  default: () => <div data-testid="gallery-feed" />,
}));
vi.mock("../PublicProfileFooter", () => ({ default: () => null }));
vi.mock("../ProfileRecommendationsTab", () => ({
  default: (props: Record<string, any>) => {
    return (
      <div
        data-testid="recommendations-content"
        data-layout={props.presentation?.layout}
        data-preferred={props.preferredCategory || ""}
      />
    );
  },
}));


import PublicProfile from "../PublicProfile";
import { PublicProfileFixedHeader } from "../PublicProfileChromePrimitives";
const profile = <><PublicProfileFixedHeader showVisitor onTrackClick={() => {}} /><PublicProfile /></>;
import useAuthStore from "../../../../store/store";

const clearCookies = () => {
  for (const cookie of document.cookie.split(";")) {
    const name = cookie.split("=")[0]?.trim();
    if (name) document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`;
  }
};

describe("public profile visitor", () => {
  const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    clearCookies();
    vi.stubGlobal("fetch", fetchMock);
    // A handle only: the public shell carries no account id (SEC-03).
    state.account = { username: "alice", Account_Name: "Alice", Bio: "", Feed_Data: [],
      public_recommendations: "Yes", public_movie: "No", public_books: "No", public_games: "No",
      public_guides: "No", public_apps: "No", public_products: "No", public_people: "No",
      social_media: { theme_settings: {} } };
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); fetchMock.mockClear(); });

  it("writes no localStorage, sessionStorage or cookies on load", async () => {
    const localWrites = vi.spyOn(localStorage, "setItem"), sessionWrites = vi.spyOn(sessionStorage, "setItem");
    const auth = useAuthStore.getState();
    auth.verificationFailed(auth.beginVerification(), "signed-out");
    const router = createMemoryRouter([{ path: "/:username", element: profile }], { initialEntries: ["/alice"] });
    render(<RouterProvider router={router} />);
    expect(await screen.findByRole("tablist", { name: "Profile sections" })).toBeInTheDocument();
    // The anonymous view event went out, naming the creator by handle.
    const calls = fetchMock.mock.calls as unknown as [string, RequestInit][];
    await waitFor(() => expect(calls.some(([, init]) => !!init.body)).toBe(true));
    expect(calls).toContainEqual(["/api/explorers/v1/public/profiles/alice/claim-offer", expect.objectContaining({method:"GET",cache:"no-store"})]);
    const [, init] = calls.find(([, options]) => !!options.body)!;
    expect(JSON.parse(String(init.body))).toMatchObject({ basis: "anonymous-v1", accountId: "alice" });
    expect(localWrites).not.toHaveBeenCalled();
    expect(sessionWrites).not.toHaveBeenCalled();
    expect(localStorage.getItem("auth-storage")).toBeNull();
    expect(document.cookie).toBe("");
  });

  it("shows the visitor's own identity on another person's profile", async () => {
    useAuthStore.getState().login({ id: "sam", documentId: "acct", username: "sam", email: "sam@example.test", blocked: false, token: "t" });
    const client = new ApolloClient({ cache: new InMemoryCache(), link: ApolloLink.empty() });
    const router = createMemoryRouter([{ path: "/:username", element: profile }], { initialEntries: ["/alice"] });
    render(<ApolloProvider client={client}><RouterProvider router={router} /></ApolloProvider>);
    fireEvent.click(await screen.findByRole("button", { name: "Your account" }));
    expect(screen.getByTestId("public-profile-header-metadata")).toHaveTextContent("Alice");
    expect(screen.getByText("sam")).toBeVisible();
    expect(screen.getByRole("link", { name: "Dashboard" })).toHaveAttribute("href", "/home");
    expect(screen.getByRole("button", { name: "Sign out" })).toBeVisible();
    expect(screen.queryByRole("link", { name: /Saved|Timeline/ })).toBeNull();
  });

  it("keeps the QR route in this tab only and sends a fixed callback to Google", async () => {
    useAuthStore.getState().logout();
    const qr = "/alice?utm_source=qr_code_scan&utm_medium=qr_code";
    let payload: unknown;
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      if (url !== "/api/auth/sign-in/social") return new Response(null, { status: 204 });
      payload = JSON.parse(String(init.body));
      return new Promise<Response>(() => {});
    });
    const router = createMemoryRouter([{ path: "/:username", element: profile }], { initialEntries: [qr] });
    render(<RouterProvider router={router} />);
    fireEvent.click(await screen.findByRole("button", { name: "Sign in" }));
    expect(payload).toEqual({ provider: "google", callbackURL: "/google-auth/callback", errorCallbackURL: "/google-auth/callback" });
    expect(JSON.parse(sessionStorage.getItem("explorers-return-intent")!)).toMatchObject({ route: qr, action: "visit" });
    expect(localStorage.getItem("explorers-return-intent")).toBeNull();
  });

  it("persists the auth record only while signed in and removes it on sign-out", () => {
    useAuthStore.getState().login({ id: 1, documentId: "acct", username: "owner", email: "o@example.test", blocked: false, token: "t" } as never);
    expect(localStorage.getItem("auth-storage")).not.toBeNull();
    useAuthStore.getState().logout();
    expect(localStorage.getItem("auth-storage")).toBeNull();
  });
});
