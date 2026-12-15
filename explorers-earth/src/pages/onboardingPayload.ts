import type { RevisionInput, UpdateAccountInput } from "../../../tunes/shared/explorersContract";

export type OnboardingFormData = {
  username: string; accountName: string; accountType?: unknown; bio?: string; mobile_number?: string;
  audience?: "private" | "public";
  primaryAddress?: string; address?: string; city?: string; country?: string; state?: string;
  streetName?: string; postalCode?: string;
};

/** Skipping optional details must not clear an unfinished owner's stored contact information. */
export function buildOnboardingAccountUpdate(
  form: OnboardingFormData,
  expectedRevision: number,
  media: { profileImageId?: string; backgroundImageId?: string },
): UpdateAccountInput & RevisionInput {
  const type = String(form.accountType).toLowerCase();
  return {
    expectedRevision,
    handle: form.username.trim().toLowerCase(),
    displayName: form.accountName.trim(),
    accountType: type === "business" ? "Business" : type === "creator" ? "Creator" : "Personal",
    publicProfile: form.audience === "public",
    ...(form.bio?.trim() ? { bioPlain: form.bio.trim() } : {}),
    ...(form.mobile_number?.trim() ? { mobileNumber: form.mobile_number.trim() } : {}),
    ...(form.primaryAddress ? { primaryAddress: { address: form.primaryAddress } } : {}),
    ...([form.address, form.city, form.country, form.state, form.streetName, form.postalCode].some(Boolean) ? { additionalAddresses: [{
      address: form.address || "", city: form.city || "", country: form.country || "",
      state: form.state || "", streetName: form.streetName || "", postalCode: (form.postalCode || "").trim(),
    }] } : {}),
    ...(media.profileImageId ? { profileImageId: media.profileImageId } : {}),
    ...(media.backgroundImageId ? { backgroundImageId: media.backgroundImageId } : {}),
    onboardingStatus: "complete",
  };
}
