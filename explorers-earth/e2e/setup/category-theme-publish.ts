import { expect, type BrowserContext } from '@playwright/test';
import { accountDtoSchema, updateAccountRequestSchema, type UpdateAccountInput } from '../../../tunes/shared/explorersContract';
import { canonicalCategoryAccount, hasFixtureOwnerSession, type FixtureState } from './category-navigation';

export const publishPresets = {
  'cinematic-dark': { page: '#090D16', text: '#FFFFFF', accent: '#10B981' },
  glassmorphism: { page: '#0F172A', text: '#FFFFFF', accent: '#38BDF8' },
  'sunset-glow': { page: '#1A0B2E', text: '#FFFFFF', accent: '#EC4899' },
  'minimal-light': { page: '#F8FAFC', text: '#0F172A', accent: '#0F172A' },
  'emerald-nature': { page: '#064E3B', text: '#FFFFFF', accent: '#059669' },
  'neon-cyber': { page: '#030712', text: '#FFFFFF', accent: '#F43F5E' },
} as const;

export const accountPath = '/api/explorers/v1/account';
export const ownerRead = 'GET /api/explorers/v1/me';
const emptyLinkPlatforms = [
  'instagram', 'youtube', 'whatsapp', 'website', 'facebook', 'linkedin', 'snapchat',
  'tiktok', 'email', 'X', 'spotify', 'youtubeMusic', 'appleMusic',
] as const;

export function publishAccount(state: FixtureState) {
  const { customTextColor, accentColor, ...theme } = state.account.social_media.theme_settings;
  return accountDtoSchema.parse({
    ...canonicalCategoryAccount(state),
    bioPlain: state.account.Bio || null,
    bioRich: state.account.Bio ? { blocks: [{ text: state.account.Bio }] } : null,
    primaryAddress: state.account.Primary_Address,
    additionalAddresses: state.account.Addresss?.address ? [state.account.Addresss] : [],
    socialLinks: [{ platform: 'instagram', url: 'https://example.test/fixture', visible: true }],
    themeSettings: { ...theme, ...(customTextColor ? { customTextColor } : {}), ...(accentColor ? { accentColor } : {}) },
  });
}

export async function installCategoryThemePublishIntercept(context: BrowserContext, state: FixtureState, origin: string, preset: keyof typeof publishPresets) {
  const violations: string[] = [];
  const updates: UpdateAccountInput[] = [];
  const original = publishAccount(state);
  const themeSettings = { ...original.themeSettings, preset, accentColor: publishPresets[preset].accent };
  const expectedProfile = {
    handle: original.handle,
    displayName: original.displayName,
    accountType: original.accountType,
    bioPlain: original.bioPlain,
    bioRich: original.bioRich,
    mobileNumber: original.mobileNumber,
    mobileNumberVisible: original.mobileNumberVisible,
    primaryAddress: original.primaryAddress,
    additionalAddresses: original.additionalAddresses,
    socialLinks: emptyLinkPlatforms.map(platform => original.socialLinks.find(link => link.platform === platform)
      ?? { platform, url: '', visible: false }),
    feedItems: original.feedItems,
  };

  // The publish fixture adds strict checks on top of the shared, deny-by-default route guard.
  await context.route(url => url.origin === origin && url.pathname === '/api/explorers/v1/me' && !url.search, async route => {
    const request = route.request();
    if (request.method() !== 'GET' || !await hasFixtureOwnerSession(request)) return route.fallback();
    state.reads.push({ name: ownerRead, variables: {}, owner: true });
    await route.fulfill({ json: { account: publishAccount(state) } });
  });
  await context.route(url => url.pathname === accountPath, async route => {
    const request = route.request();
    const url = new URL(request.url());
    const corsHeaders = { 'access-control-allow-origin': origin, 'access-control-allow-methods': 'PATCH', 'access-control-allow-headers': 'content-type' };
    if (url.origin !== origin && request.method() === 'OPTIONS') {
      return route.fulfill({ status: 204, headers: corsHeaders });
    }
    const reject = async (reason: string, status = 409) => {
      violations.push(reason);
      await route.fulfill({
        status, headers: url.origin !== origin ? corsHeaders : undefined,
        json: { error: { code: status === 401 ? 'UNAUTHENTICATED' : 'CONFLICT', message: 'Contained publish violation', requestId: 'category-theme-publish' } },
      });
    };
    if (url.origin !== origin) return reject('origin');
    if (url.search) return reject('target');
    if (request.method() !== 'PATCH') return reject('method');
    if (!await hasFixtureOwnerSession(request)) return reject('owner session', 401);
    try {
      const result = updateAccountRequestSchema.safeParse(request.postDataJSON());
      if (!result.success) return reject('payload schema');
      const { expectedRevision, themeSettings: proposedTheme, ...profile } = result.data;
      if (expectedRevision !== state.canonicalAccountRevision) return reject('revision');
      if (updates.length > 0) return reject('duplicate publish');
      expect(proposedTheme, 'only the requested preset and accent may change').toEqual(themeSettings);
      expect(profile, 'the existing account fields must round-trip unchanged').toEqual(expectedProfile);
      Object.assign(state.account.social_media.theme_settings, { preset, accentColor: publishPresets[preset].accent });
      state.canonicalAccountRevision++;
      updates.push(result.data);
      state.writes.push({ name: 'PATCH /api/explorers/v1/account', variables: result.data, owner: true });
      await route.fulfill({ json: { account: publishAccount(state) } });
    } catch {
      return reject('profile or theme changed outside the requested publication');
    }
  });
  return { violations, updates };
}
