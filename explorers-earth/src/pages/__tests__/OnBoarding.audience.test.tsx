import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { canonicalAccountFixture } from "../../test/canonicalAccountFixture";
import { explorersApiClient } from "../../lib/explorersApiClient";
import useAuthStore from "../../store/store";
import OnBoarding from "../OnBoarding";

vi.mock("../../components/auth/GlobeCanvas", () => ({ default: () => null }));
vi.mock("../../hooks/useLogout", () => ({ useLogout: () => vi.fn() }));
vi.mock("../../components/ImageCropper", () => ({ default: () => null }));
vi.mock("../../lib/explorersApiClient", () => ({
  explorersApiClient: { getMyProfile: vi.fn(), updateAccount: vi.fn() },
}));

const account = canonicalAccountFixture({
  onboardingStatus: "incomplete", displayName: null, handle: null, mobileNumber: null, publicProfile: false,
});

function openSetup() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={["/onboarding"]}>
        <Routes>
          <Route path="/onboarding" element={<OnBoarding />} />
          <Route path="/home" element={<p>Home</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("publisher identity and audience", () => {
  beforeEach(() => {
    const generation = useAuthStore.getState().beginVerification();
    useAuthStore.getState().acceptVerified(generation, {
      ...account, userId: "viewer", username: "", email: "private@example.invalid",
      displayName: "Maya",
    });
    vi.mocked(explorersApiClient.getMyProfile).mockResolvedValue(account);
    vi.mocked(explorersApiClient.updateAccount).mockResolvedValue(canonicalAccountFixture({ handle: "maya-trails" }));
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url === "/api/auth/get-session") return Response.json({ user: { name: "Maya" } });
      return Response.json({ available: url.endsWith("/maya-trails/available") });
    }));
  });
  afterEach(() => {
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  it("offers a private default and lets the owner leave without submitting", async () => {
    openSetup();
    expect(await screen.findByRole("radio", { name: "Private" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "auth.onboarding.accountDetails.personal" })).toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(await screen.findByText("Home")).toBeInTheDocument();
    expect(explorersApiClient.updateAccount).not.toHaveBeenCalled();
  });

  it("publishes only with an available username and an explicit audience, without contact details or a photo", async () => {
    openSetup();
    fireEvent.click(await screen.findByRole("radio", { name: "Public" }));
    fireEvent.click(screen.getByRole("radio", { name: "auth.onboarding.accountDetails.business" }));
    const username = screen.getByLabelText("auth.onboarding.accountDetails.username");
    fireEvent.change(username, { target: { value: "taken-name" } });
    fireEvent.click(screen.getByRole("button", { name: "Publish profile" }));
    await waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/explorers/v1/public/handles/taken-name/available", expect.anything()));
    expect(explorersApiClient.updateAccount).not.toHaveBeenCalled();
    fireEvent.change(username, { target: { value: "maya-trails" } });
    fireEvent.click(screen.getByRole("button", { name: "Publish profile" }));
    expect(await screen.findByText("Home")).toBeInTheDocument();
    expect(explorersApiClient.updateAccount).toHaveBeenCalledWith({
      expectedRevision: 1, handle: "maya-trails", displayName: "Maya", accountType: "Business",
      onboardingStatus: "complete", publicProfile: true,
    });
  });
});
