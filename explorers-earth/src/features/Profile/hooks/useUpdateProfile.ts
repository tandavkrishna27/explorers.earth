import useAuthStore from "../../../store/store";
import { readSocialVisibility } from "../config/socialVisibility";
import type { KeyValuePair } from "../types/profileSave";
import { explorersApiClient } from "../../../lib/explorersApiClient";
import { toAccountUpdate, toProfileViewModel } from "../api/profileClient";

export interface Visibility {
  Instagram?: boolean;
  Youtube?: boolean;
  Whatsapp?: boolean;
  "Mobile Number"?: boolean;
  Website?: boolean;
  Facebook?: boolean;
  Linkedin?: boolean;
  Snapchat?: boolean;
  Tiktok?: boolean;
  Gmail?: boolean;
  X?: boolean;
  YoutubeMusic?: boolean;
  "Youtube Music"?: boolean;
  AppleMusic?: boolean;
  "Apple Music"?: boolean;
  Spotify?: boolean;
}

export type BooleanKeyValuePair = { [key in keyof Visibility]?: boolean };

const asRecord = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

const mergePlatform = (
  socialMedia: Record<string, unknown>,
  key: string,
  link: unknown,
  visibility: boolean,
) => ({
  ...asRecord(socialMedia[key]),
  link: typeof link === "string" ? link : "",
  visibility,
});

export function buildSocialMediaInput(
  values: KeyValuePair,
): Record<string, unknown> {
  const socialMedia = asRecord(values.social_media);
  const visibility = asRecord(values.visibility);
  const rawTheme = asRecord(socialMedia.theme_settings);
  const editedTheme = asRecord(values.theme_settings);
  const rawRecommendations = asRecord(rawTheme.recommendations);
  const editedRecommendations = asRecord(editedTheme.recommendations);
  const hasRecommendations =
    Object.keys(rawRecommendations).length > 0 ||
    Object.keys(editedRecommendations).length > 0;

  return {
    ...socialMedia,
    theme_settings: {
      ...rawTheme,
      ...editedTheme,
      ...(hasRecommendations
        ? {
            recommendations: {
              ...rawRecommendations,
              ...editedRecommendations,
            },
          }
        : {}),
    },
    instagram: mergePlatform(
      socialMedia,
      "instagram",
      values.instagramLink,
      readSocialVisibility(visibility, "Instagram"),
    ),
    youtube: mergePlatform(
      socialMedia,
      "youtube",
      values.youtubeLink,
      readSocialVisibility(visibility, "Youtube"),
    ),
    whatsapp: mergePlatform(
      socialMedia,
      "whatsapp",
      values.whatsappLink,
      readSocialVisibility(visibility, "Whatsapp"),
    ),
    website: mergePlatform(
      socialMedia,
      "website",
      values.websiteLink,
      readSocialVisibility(visibility, "Website"),
    ),
    facebook: mergePlatform(
      socialMedia,
      "facebook",
      values.facebookLink,
      readSocialVisibility(visibility, "Facebook"),
    ),
    linkedin: mergePlatform(
      socialMedia,
      "linkedin",
      values.linkedinLink,
      readSocialVisibility(visibility, "Linkedin"),
    ),
    snapchat: mergePlatform(
      socialMedia,
      "snapchat",
      values.snapchatLink,
      readSocialVisibility(visibility, "Snapchat"),
    ),
    tiktok: mergePlatform(
      socialMedia,
      "tiktok",
      values.tiktokLink,
      readSocialVisibility(visibility, "Tiktok"),
    ),
    email: mergePlatform(
      socialMedia,
      "email",
      values.gmailLink,
      readSocialVisibility(visibility, "Gmail"),
    ),
    X: mergePlatform(
      socialMedia,
      "X",
      values.XLink,
      readSocialVisibility(visibility, "X"),
    ),
    spotify: mergePlatform(
      socialMedia,
      "spotify",
      values.spotifyLink,
      readSocialVisibility(visibility, "Spotify"),
    ),
    youtubeMusic: mergePlatform(
      socialMedia,
      "youtubeMusic",
      values.youtubeMusicLink,
      readSocialVisibility(visibility, "YoutubeMusic"),
    ),
    appleMusic: mergePlatform(
      socialMedia,
      "appleMusic",
      values.appleMusicLink,
      readSocialVisibility(visibility, "AppleMusic"),
    ),
  };
}

/**
 * Ticket 3.4. Saving the profile.
 *
 * This held four paths: a canonical update, a Strapi createAccount for an owner with no
 * account yet, a Strapi updateAccount for a non-UUID id, and a Strapi write mirroring the
 * username onto usersPermissionsUser. Both callers - Profile and ProfileAccountSettings -
 * already read the account through useCanonicalAccount, so the id reaching this hook is
 * always a canonical UUID and the three Strapi paths were already unreachable.
 *
 * Workspace creation has a separate, explicit action. A profile save must already have
 * the snapshot of the workspace it is editing.
 *
 * The username write-back is kept, below, because it is load-bearing. Every public link
 * and QR code in the dashboard is built from the auth store's user.username, not from the
 * account query, so a rename that updates only the account leaves every one of those links
 * pointing at the old handle until the next full reload. Nothing else in the app writes
 * that field.
 */
export const useUpdateProfile = (
  documentId: string | undefined,
  refetch: () => unknown | Promise<unknown>,
  scope: "account" | "profile" = "profile",
) => {
  const { user, generation } = useAuthStore();
  const assertSession = () => {
    if (useAuthStore.getState().generation !== generation) throw new Error("Session changed");
  };

  const handleSubmit = async (values: KeyValuePair) => {
    if (!documentId || !/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(documentId))
      throw new Error("Profile form snapshot is unavailable");
    // The snapshot the form was built from has to be the account being written, at the
    // revision it was read at, or the update is a blind overwrite of someone else's edit.
    if (values.documentId !== documentId || !Number.isSafeInteger(values.revision) || values.revision < 1)
      throw new Error("Profile form snapshot is unavailable");

    const currentUsername = user?.username ?? "";
    const incomingUsername =
      typeof values.username === "string" ? values.username.trim() : "";
    const usernameChanged = Boolean(
      incomingUsername && incomingUsername !== currentUsername,
    );

    assertSession();
    // The settings form shares the profile's display model. Rebuilding hidden fields
    // from it would replace address and feed rows that the owner didn't edit.
    const fields = scope === "account"
      ? { username: values.username, accountType: values.accountType, audience: values.audience }
      : { ...values, social_media: buildSocialMediaInput(values) };
    const updated = await explorersApiClient.updateAccount(toAccountUpdate(fields, { revision: values.revision }));

    // After the account has accepted the handle, never before: a rejected save must not
    // leave the store advertising a username the account does not have.
    assertSession();
    if (usernameChanged) useAuthStore.getState().updateUsername(incomingUsername);

    await refetch();
    assertSession();
    return toProfileViewModel(updated);
  };

  return { handleSubmit };
};
