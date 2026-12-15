import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { explorersApiClient } from "../../../../lib/explorersApiClient";

const { authState, harness, updateAccount, toastError, toastSuccess } = vi.hoisted(() => ({
  authState: {
    generation: 0,
    accountId: "11111111-1111-4111-8111-111111111111",
    isAuthenticated: true,
    user: {
      id: "user-1",
      documentId: "user-doc",
      username: "tk2727",
    } as any,
  },
  harness: {
    profileFormProps: undefined as any,
    usernameModalProps: undefined as any,
  },
  updateAccount: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
}));

const account = {
  id: "11111111-1111-4111-8111-111111111111",
  handle: "tk2727",
  displayName: "TK Explorer",
  accountType: "Creator",
  onboardingStatus: "complete",
  status: "active",
  revision: 4,
  publicProfile: true,
  autoPinning: true,
  locale: "en",
  bioPlain: "Public bio",
  bioRich: null,
  additionalAddresses: [{
    address: "Stored billing address",
    streetName: "Stored Street",
    city: "Hyderabad",
    state: "Telangana",
    country: "India",
    postalCode: "500001",
  }, { address: "Second address", city: "New Delhi", country: "India", postalCode: "110001" }],
  primaryAddress: { address: "Hyderabad, India" },
  publicAddress: { title: "Studio", placeId: "place-1", places: null },
  profilePlaceDetails: null,
  categories: [],
  feedItems: [{ id: "22222222-2222-4222-8222-222222222222", mediaId: null,
    url: "https://example.invalid/feed", source: "google", type: "image", caption: null, details: {} }],
  mobileNumber: "+919999999999",
  mobileNumberVisible: true,
  socialLinks: [{ platform: "instagram", url: "https://instagram.com/tk", visible: true }],
  themeSettings: { preset: "minimal-light", recommendations: { layout: "grid" } },
  businessDetails: {},
};

vi.mock("../../../../lib/explorersApiClient", () => ({ explorersApiClient: { getMyProfile: vi.fn(), updateAccount } }));
vi.mock("../../../../store/useSetupStore", () => ({ default: (selector: any) => selector({ bindAccount: vi.fn() }) }));

vi.mock("../../../Profile/hooks/useReverseGeocoding", () => ({
  useReverseGeocoding: () => ({
    currentLocation: null,
    mappedAddress: {},
    handleGetCurrentLocation: vi.fn(),
  }),
}));

vi.mock("../../../Profile/components/ProfileForm", () => ({
  default: (props: any) => {
    harness.profileFormProps = props;
    return <div data-testid="profile-account-form" />;
  },
}));

vi.mock("../../../../components/ui/UsernameChangeConfirmationModal", () => ({
  default: (props: any) => {
    harness.usernameModalProps = props;
    return props.isOpen ? (
      <div>
        <button type="button" onClick={props.onConfirm}>
          Confirm username
        </button>
        <button type="button" onClick={props.onClose}>
          Cancel username
        </button>
      </div>
    ) : null;
  },
}));

vi.mock("../../../../store/store", () => ({
  default: Object.assign((selector?: (state: typeof authState) => unknown) => selector ? selector(authState) : authState,
    { getState: () => authState }),
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock("sonner", () => ({
  toast: { success: toastSuccess, error: toastError },
}));

vi.mock("../../../../components/EarthLoader", () => ({
  EarthLoader: () => <div>Loading</div>,
}));

import ProfileAccountSettings from "../ProfileAccountSettings";

const renderAccountSettings = (section: "account" | "billing" = "account", cached?: typeof account) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  if (cached) client.setQueryData(["explorers-account", authState.user?.id ?? "cookie-session", authState.generation], cached);
  return render(<QueryClientProvider client={client}><ProfileAccountSettings section={section} /></QueryClientProvider>);
};

const visibleFieldNames = () =>
  harness.profileFormProps.formFields.flatMap((section: any) =>
    section.formFields.map((field: any) => field.name),
  );

describe("ProfileAccountSettings", () => {
  beforeEach(() => {
    harness.profileFormProps = undefined;
    harness.usernameModalProps = undefined;
    updateAccount.mockReset();
    updateAccount.mockResolvedValue({ ...account, revision: 5 });
    toastError.mockReset();
    toastSuccess.mockReset();
    vi.mocked(explorersApiClient.getMyProfile).mockReset();
    vi.mocked(explorersApiClient.getMyProfile).mockResolvedValue(account as never);
    authState.user = {
      id: "user-1",
      documentId: "user-doc",
      username: "tk2727",
    };
  });

  it("does not mount the account form until a canonical account and handle are available", () => {
    authState.user = null;
    vi.mocked(explorersApiClient.getMyProfile).mockImplementation(() => new Promise(() => undefined));

    renderAccountSettings();

    expect(screen.getByText("Loading")).toBeInTheDocument();
    expect(harness.profileFormProps).toBeUndefined();
  });

  it("uses the canonical handle with a complete cache snapshot while the network is pending", () => {
    vi.mocked(explorersApiClient.getMyProfile).mockImplementation(() => new Promise(() => undefined));

    renderAccountSettings("account", account);

    expect(screen.getByTestId("profile-account-form")).toBeInTheDocument();
    expect(harness.profileFormProps.initialValues.username).toBe("tk2727");
  });

  it("edits account type and audience without replacing the owner's two addresses or Google feed item", async () => {
    updateAccount.mockResolvedValue({ ...account, accountType: "Business", publicProfile: false, revision: 5 });
    renderAccountSettings();
    await screen.findByTestId("profile-account-form");

    expect(screen.getByTestId("profile-account-form")).toBeInTheDocument();
    expect(visibleFieldNames()).toEqual(["username", "accountType", "audience"]);

    await act(async () => {
      const result = await harness.profileFormProps.onSubmit({
        ...harness.profileFormProps.initialValues, accountType: "business", audience: "private",
      });
      expect(result).toEqual({ status: "saved", committedRevision: 5 });
    });

    expect(updateAccount.mock.calls).toEqual([[
      { expectedRevision: 4, handle: "tk2727", accountType: "Business", publicProfile: false },
    ]]);
    expect(toastSuccess).toHaveBeenCalledTimes(1);
  });

  it("targets the sole canonical completed account and carries its revision", async () => {
    renderAccountSettings();
    await screen.findByTestId("profile-account-form");

    expect(harness.profileFormProps.initialValues.accountName).toBe("TK Explorer");
    expect(harness.profileFormProps.initialValues.revision).toBe(4);
    expect(harness.profileFormProps.initialValues.documentId).toBe(account.id);
    await act(async () => {
      await harness.profileFormProps.onSubmit(
        harness.profileFormProps.initialValues,
      );
    });
    expect(updateAccount).toHaveBeenCalledWith({
      expectedRevision: 4, handle: "tk2727", accountType: "Creator", publicProfile: true,
    });
  });

  it("uses every detailed address field in Settings Billing", async () => {
    renderAccountSettings("billing", account);

    expect(visibleFieldNames()).toEqual([
      "address",
      "streetName",
      "state",
      "city",
      "country",
      "postalCode",
    ]);

    const setFieldValue = vi.fn();
    await act(async () => harness.profileFormProps.setPlaces(
      {
        formatted_address: "Detected address",
        address_components: [
          { long_name: "Detected City", short_name: "DC", types: ["locality"] },
          { long_name: "500099", short_name: "500099", types: ["postal_code"] },
        ],
        types: [],
        name: "Detected address",
      },
      setFieldValue,
    ));

    expect(setFieldValue).toHaveBeenCalledWith(
      "address",
      "Detected address",
    );
    expect(setFieldValue).toHaveBeenCalledWith("city", "Detected City");
    expect(setFieldValue).toHaveBeenCalledWith("postalCode", "500099");
  });

  it("waits for confirmation before changing a username and supports cancel", async () => {
    renderAccountSettings("account", account);

    let result: any;
    await act(async () => {
      result = await harness.profileFormProps.onSubmit({
        ...harness.profileFormProps.initialValues,
        username: "tk2727-new",
      });
    });

    expect(result.status).toBe("deferred");
    expect(updateAccount).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel username" }));
    await expect(result.completion).resolves.toBe("cancelled");
    expect(updateAccount).not.toHaveBeenCalled();
  });
});
