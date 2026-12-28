import { act, renderHook, waitFor } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { PublicAccountShellContext, suppressPublicAnalytics } from '../../features/PublicHome/api/publicAccountShellContext';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import useAuthStore from '../../store/store';
import * as analyticsClient from '../explorersAnalyticsClient';
import useTrackAnalytics, {
  createAnalyticsOptions,
  getAccountIdFromUsername,
  resetAnonymousAnalyticsMemory,
} from '../analyticsService';

vi.mock('../explorersAnalyticsClient', () => ({
  ANALYTICS_CONSENT_CHANGED_EVENT: 'explorers:analytics-consent-changed',
  createAnalyticsEventId: vi.fn(() => 'event-fixed-123'),
  hasAnalyticsConsent: vi.fn(() => true),
  postExplorersAnalyticsEvent: vi.fn(() => Promise.resolve()),
}));

describe('analyticsService', () => {
  const postEvent = vi.mocked(analyticsClient.postExplorersAnalyticsEvent);
  const hasConsent = vi.mocked(analyticsClient.hasAnalyticsConsent);
  const createEventId = vi.mocked(analyticsClient.createAnalyticsEventId);

  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-08-24T10:00:00.000Z'));
    vi.clearAllMocks();
    hasConsent.mockReturnValue(true);
    postEvent.mockResolvedValue(undefined);
    createEventId.mockReturnValue('event-fixed-123');
    sessionStorage.clear();
    localStorage.clear();
    resetAnonymousAnalyticsMemory();
    window.history.replaceState(
      {},
      '',
      '/tk2727?utm_source=twitter&utm_medium=social&utm_campaign=launch&utm_term=travel&utm_content=hero',
    );
    useAuthStore.setState({ isAuthenticated: false, user: null, token: null });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('getAccountIdFromUsername', () => {
    it('returns the username as account ID', async () => {
      await expect(getAccountIdFromUsername('testuser')).resolves.toBe('testuser');
    });
  });

  describe('createAnalyticsOptions', () => {
    it('creates profile options correctly', () => {
      expect(createAnalyticsOptions.profile('doc123', 'john')).toEqual({
        accountId: 'doc123',
        pageName: 'public-profile',
        pageUsername: 'john',
        autoTrackView: true,
      });
    });

    it('creates home options correctly', () => {
      expect(createAnalyticsOptions.home('doc123', 'john', 'loc123', 'rec123', 'Paris')).toEqual({
        accountId: 'doc123',
        locationId: 'loc123',
        recommendationId: 'rec123',
        pageName: 'public-home',
        pageUsername: 'john',
        autoTrackView: true,
        cityName: 'Paris',
      });
    });

    it('creates media options with list and recommendation IDs', () => {
      const options = createAnalyticsOptions.movies('doc123', 'john', 'list1', 'movie1');
      expect(options).toMatchObject({
        pageName: 'public-movies',
        locationId: 'list1',
        recommendationId: 'movie1',
      });
    });

    it('creates analytics options for apps, products, and people', () => {
      expect(createAnalyticsOptions.apps('doc123', 'john')).toMatchObject({
        pageName: 'public-apps',
        accountId: 'doc123',
      });
      expect(createAnalyticsOptions.products('doc123', 'john')).toMatchObject({
        pageName: 'public-products',
        accountId: 'doc123',
      });
      expect(createAnalyticsOptions.people('doc123', 'john')).toMatchObject({
        pageName: 'public-people',
        accountId: 'doc123',
      });
    });
  });

  describe('useTrackAnalytics', () => {
    it('waits for the current shell before sending an event across a public navigation', async () => {
      const state = (usernameKey: string, data?: Record<string, unknown>) => ({
        identity: { usernameKey, status: data ? 'ready' as const : 'loading' as const },
        shell: { data, loading: !data, error: null, refetch: async () => undefined },
      });
      let context = state('owner');
      const wrapper = ({ children }: { children?: ReactNode }) =>
        createElement(PublicAccountShellContext.Provider, { value: context }, children);
      const { rerender, result } = renderHook(
        ({ username }) => useTrackAnalytics({ accountId: username, pageName: 'public-books', pageUsername: username }),
        { wrapper, initialProps: { username: 'owner' } },
      );

      await act(async () => { await result.current.trackEvent({ type: 'click' }); });
      expect(postEvent).not.toHaveBeenCalled();
      context = state('owner', { username: 'owner', [suppressPublicAnalytics]: true });
      rerender({ username: 'owner' });
      expect(postEvent).not.toHaveBeenCalled();

      context = state('other');
      rerender({ username: 'other' });
      await act(async () => { await result.current.trackEvent({ type: 'click' }); });
      expect(postEvent).not.toHaveBeenCalled();

      context = state('other', { username: 'other' });
      rerender({ username: 'other' });
      await waitFor(() => expect(postEvent).toHaveBeenCalledTimes(1));
      expect(postEvent.mock.calls[0][0]).toMatchObject({ accountId: 'other', event: { type: 'view' } });
    });

    it('waits for usable data before a view or click and tracks a successful empty surface',async()=>{
      const hook=renderHook(({ready})=>useTrackAnalytics({accountId:'acc1',pageName:'public-books',ready}),{initialProps:{ready:false}});
      await act(async()=>{hook.result.current.trackClick('book-card',{id:'book-1'});});expect(postEvent).not.toHaveBeenCalled();
      hook.rerender({ready:true});await waitFor(()=>expect(postEvent).toHaveBeenCalledTimes(1));
    });
    it('freezes retry metadata timestamp and attribution despite caller and clock changes',async()=>{
      postEvent.mockRejectedValueOnce(new Error('lost acknowledgement')).mockResolvedValueOnce(undefined);
      const hook=renderHook(()=>useTrackAnalytics({accountId:'acc1',pageName:'public-books',autoTrackView:false}));
      const metadata={id:'book-1',listId:'list-1',title:'original'};
      await act(async()=>{await hook.result.current.trackEvent({type:'click',element:'book-card',metadata});});
      const original=JSON.stringify(postEvent.mock.calls[0][0]);metadata.title='changed';vi.setSystemTime(new Date('2026-08-25T10:00:00Z'));
      await act(async()=>{await hook.result.current.trackEvent({type:'click',element:'book-card',metadata});});
      expect(JSON.stringify(postEvent.mock.calls[1][0])).toBe(original);
    });
    it('auto-tracks an anonymous view without asking for consent', async () => {
      hasConsent.mockReturnValue(false);
      renderHook(() =>
        useTrackAnalytics({
          accountId: 'acc1',
          pageName: 'public-profile',
          autoTrackView: true,
        }),
      );

      await waitFor(() => expect(postEvent).toHaveBeenCalledTimes(1));
      expect(postEvent.mock.calls[0][0]).toMatchObject({
        basis: 'anonymous-v1',
        eventId: 'event-fixed-123',
        accountId: 'acc1',
        event: {
          type: 'view',
          page: 'public-profile',
          canonicalPath: '/tk2727',
        },
      });
    });

    it('reads and writes no cookie and no browser storage, with or without consent', async () => {
      hasConsent.mockReturnValue(false);
      // The auth store persists itself; analytics must add nothing of its own.
      localStorage.clear();
      const reads = vi.spyOn(Storage.prototype, 'getItem');
      const writes = vi.spyOn(Storage.prototype, 'setItem');
      const cookie = vi.spyOn(document, 'cookie', 'set');
      try {
        const { result } = renderHook(() =>
          useTrackAnalytics({ accountId: 'acc1', pageName: 'public-profile', autoTrackView: true }),
        );
        await waitFor(() => expect(postEvent).toHaveBeenCalledTimes(1));
        await act(async () => result.current.trackClick('profile-link', { id: 'rec-1' }));
        await waitFor(() => expect(postEvent).toHaveBeenCalledTimes(2));
        expect(reads).not.toHaveBeenCalled();
        expect(writes).not.toHaveBeenCalled();
        expect(cookie).not.toHaveBeenCalled();
        expect(sessionStorage.length).toBe(0);
        expect(localStorage.length).toBe(0);
      } finally {
        reads.mockRestore();
        writes.mockRestore();
        cookie.mockRestore();
      }
      const body = JSON.stringify(postEvent.mock.calls[0][0]);
      expect(body).not.toMatch(/visitor|session|cookie|consent/i);
    });

    it('keeps the first campaign touch across in-app navigation without storing it', async () => {
      const first = renderHook(() =>
        useTrackAnalytics({ accountId: 'acc1', pageName: 'public-profile', autoTrackView: true }),
      );
      await waitFor(() => expect(postEvent).toHaveBeenCalledTimes(1));
      first.unmount();
      window.history.replaceState({}, '', '/tk2727/movies');
      renderHook(() => useTrackAnalytics({ accountId: 'acc1', pageName: 'public-movies', autoTrackView: true }));
      await waitFor(() => expect(postEvent).toHaveBeenCalledTimes(2));
      expect(postEvent.mock.calls[1][0].event.utmParams).toMatchObject({ utm_source: 'twitter' });
      expect(sessionStorage.length).toBe(0);
    });

    it('counts a view once per page load, even when the page component remounts', async () => {
      const first = renderHook(() =>
        useTrackAnalytics({ accountId: 'acc1', pageName: 'public-profile', autoTrackView: true }),
      );
      await waitFor(() => expect(postEvent).toHaveBeenCalledTimes(1));
      first.unmount();
      renderHook(() => useTrackAnalytics({ accountId: 'acc1', pageName: 'public-profile', autoTrackView: true }));
      await act(async () => Promise.resolve());
      expect(postEvent).toHaveBeenCalledTimes(1);
    });

    it('tracks distinct public routes independently within one browser session', async () => {
      window.history.replaceState({}, '', '/tk2727/people');
      const first = renderHook(() =>
        useTrackAnalytics({
          accountId: 'acc1',
          pageName: 'public-people',
          autoTrackView: true,
        }),
      );
      await waitFor(() => expect(postEvent).toHaveBeenCalledTimes(1));

      window.history.replaceState({}, '', '/tk2727/people/sector/builders');
      first.rerender();

      await waitFor(() => expect(postEvent).toHaveBeenCalledTimes(2));
      expect(postEvent.mock.calls.map(([body]) => body.event.canonicalPath)).toEqual([
        '/tk2727/people',
        '/tk2727/people/sector/builders',
      ]);
    });

    it('does not let an in-flight source route suppress a same-component destination view', async () => {
      let resolveSource!: () => void;
      postEvent
        .mockImplementationOnce(
          () => new Promise<void>((resolve) => {
            resolveSource = resolve;
          }),
        )
        .mockResolvedValueOnce(undefined);

      window.history.replaceState({}, '', '/tk2727/people/sector/builders');
      const hook = renderHook(() =>
        useTrackAnalytics({
          accountId: 'acc1',
          pageName: 'public-people',
          autoTrackView: true,
        }),
      );
      await waitFor(() => expect(postEvent).toHaveBeenCalledTimes(1));

      window.history.replaceState({}, '', '/tk2727/people/sector/designers');
      hook.rerender();
      await waitFor(() => expect(postEvent).toHaveBeenCalledTimes(2));

      expect(postEvent.mock.calls.map(([body]) => body.event.canonicalPath)).toEqual([
        '/tk2727/people/sector/builders',
        '/tk2727/people/sector/designers',
      ]);
      await act(async () => resolveSource());
    });

    it('keeps a failed automatic view retryable until the write commits', async () => {
      createEventId
        .mockReturnValueOnce('event-original-123')
        .mockReturnValueOnce('event-should-not-be-used');
      postEvent.mockRejectedValueOnce(new Error('Local Tunes unavailable'));
      const { result } = renderHook(() =>
        useTrackAnalytics({
          accountId: 'acc1',
          pageName: 'public-profile',
          autoTrackView: true,
        }),
      );

      await waitFor(() =>
        expect(result.current.error).toBe('Local Tunes unavailable'),
      );
      expect(postEvent).toHaveBeenCalledTimes(1);

      postEvent.mockResolvedValueOnce(undefined);
      vi.setSystemTime(new Date('2026-08-24T11:00:00.000Z'));
      await act(async () => result.current.trackView());

      await waitFor(() => expect(postEvent).toHaveBeenCalledTimes(2));
      expect(postEvent.mock.calls.map(([body]) => body.eventId)).toEqual([
        'event-original-123',
        'event-original-123',
      ]);
      expect(createEventId).toHaveBeenCalledTimes(1);
      expect(postEvent.mock.calls[1][0]).toEqual(postEvent.mock.calls[0][0]);
      await act(async () => result.current.trackView());
      expect(postEvent).toHaveBeenCalledTimes(2);
    });

    it('skips tracking when an authenticated user visits their own page', async () => {
      useAuthStore.setState({
        isAuthenticated: true,
        token: 'private-token',
        user: {
          id: '1',
          documentId: 'acc1',
          username: 'john',
          email: 'john@example.com',
          blocked: false,
        },
      });

      renderHook(() =>
        useTrackAnalytics({
          accountId: 'acc1',
          pageName: 'public-profile',
          pageUsername: 'john',
          autoTrackView: true,
        }),
      );

      await Promise.resolve();
      expect(postEvent).not.toHaveBeenCalled();
    });

    it('deduplicates rapid clicks on the same element', async () => {
      const { result } = renderHook(() =>
        useTrackAnalytics({ accountId: 'acc1', pageName: 'custom-page', autoTrackView: false }),
      );

      await act(async () => {
        result.current.trackClick('button-1');
        result.current.trackClick('button-1');
      });

      await waitFor(() => expect(postEvent).toHaveBeenCalledTimes(1));
    });

    it('tracks different recommendation cards independently', async () => {
      const { result } = renderHook(() =>
        useTrackAnalytics({ accountId: 'acc1', pageName: 'public-home', autoTrackView: false }),
      );

      await act(async () => {
        result.current.trackClick('place-card-1', { placeId: 'place-1' });
        result.current.trackClick('place-card-2', { placeId: 'place-2' });
      });

      await waitFor(() => expect(postEvent).toHaveBeenCalledTimes(2));
      expect(postEvent.mock.calls.map(([body]) => body.recommendationId)).toEqual([
        'place-1',
        'place-2',
      ]);
    });

    it('maps every category card ID and list ID into canonical analytics fields', async () => {
      const { result } = renderHook(() =>
        useTrackAnalytics({ accountId: 'acc1', pageName: 'public-books', autoTrackView: false }),
      );

      await act(async () => {
        result.current.trackClick('book-card', {
          id: 'book-1',
          listId: 'reading-list-1',
          title: 'Clean Code',
        });
      });

      await waitFor(() => expect(postEvent).toHaveBeenCalledTimes(1));
      expect(postEvent.mock.calls[0][0]).toMatchObject({
        locationId: 'reading-list-1',
        recommendationId: 'book-1',
      });
    });

    it('keeps non-Strapi profile feed IDs out of canonical target fields', async () => {
      const { result } = renderHook(() =>
        useTrackAnalytics({ accountId: 'acc1', pageName: 'public-profile', autoTrackView: false }),
      );

      await act(async () => {
        result.current.trackClick('feed-item', {
          id: 'feed-json-entry-1',
          title: 'A photo from the feed',
        });
      });

      await waitFor(() => expect(postEvent).toHaveBeenCalledTimes(1));
      expect(postEvent.mock.calls[0][0]).toMatchObject({
        locationId: null,
        recommendationId: null,
      });
      expect(postEvent.mock.calls[0][0].event.metadata).toMatchObject({
        id: 'feed-json-entry-1',
      });
    });

    it('sends all five UTM fields but never a raw IP or full query URL', async () => {
      const { result } = renderHook(() =>
        useTrackAnalytics({ accountId: 'acc1', pageName: 'public-profile', autoTrackView: false }),
      );

      await act(async () => result.current.trackView());
      await waitFor(() => expect(postEvent).toHaveBeenCalledTimes(1));

      const body = postEvent.mock.calls[0][0];
      expect(body.event.utmParams).toEqual({
        utm_source: 'twitter',
        utm_medium: 'social',
        utm_campaign: 'launch',
        utm_term: 'travel',
        utm_content: 'hero',
      });
      expect(body.event.canonicalPath).toBe('/tk2727');
      expect(JSON.stringify(body)).not.toContain('ipAddress');
      expect(JSON.stringify(body)).not.toContain('192.168');
      expect(JSON.stringify(body)).not.toContain('?utm_');
    });

    it('sends only bounded allowlisted metadata and drops PII, tokens, URLs, and unknown keys', async () => {
      const { result } = renderHook(() =>
        useTrackAnalytics({ accountId: 'acc1', pageName: 'public-profile', autoTrackView: false }),
      );

      await act(async () =>
        result.current.trackClick('share-button', {
          context: 'profile-header',
          token: 'private-token',
          authorization: 'Bearer secret',
          email: 'visitor@example.com',
          url: 'https://explorers.earth/tk2727?secret=yes',
          unknownFutureKey: 'not-yet-approved',
        }),
      );
      await waitFor(() => expect(postEvent).toHaveBeenCalledTimes(1));

      expect(postEvent.mock.calls[0][0].event.metadata).toEqual({
        context: 'profile-header',
        originalElement: 'share-button',
      });
    });

    it('preserves bounded list and sector share metadata while stripping unsafe keys', async () => {
      window.history.replaceState({}, '', '/tk2727/people/sector/film');
      const { result } = renderHook(() =>
        useTrackAnalytics({ accountId: 'acc1', pageName: 'public-people', autoTrackView: false }),
      );

      await act(async () =>
        result.current.trackClick('share-button', {
          context: 'people-sector-header',
          listId: 'list-1',
          listName: 'Film makers',
          sector: 'film',
          token: 'private-token',
          authorization: 'Bearer secret',
          email: 'visitor@example.com',
          url: 'https://explorers.earth/tk2727/people/sector/film?access=secret',
          unknownFutureKey: 'not-approved',
        }),
      );
      await waitFor(() => expect(postEvent).toHaveBeenCalledTimes(1));

      expect(postEvent.mock.calls[0][0].event.metadata).toEqual({
        context: 'people-sector-header',
        listId: 'list-1',
        listName: 'Film makers',
        sector: 'film',
        originalElement: 'share-button',
      });
    });

    it('preserves every bounded public-header route key while dropping unknown and private values', async () => {
      window.history.replaceState({}, '', '/tk2727/guides/weekend-in-goa');
      const { result } = renderHook(() =>
        useTrackAnalytics({ accountId: 'acc1', pageName: 'public-guides', autoTrackView: false }),
      );

      await act(async () =>
        result.current.trackClick('share-button', {
          context: 'guide-detail-header',
          city: 'Goa',
          genre: 'documentary',
          subject: 'design',
          guideId: 'guide-1',
          guideName: `Weekend guide ${'x'.repeat(600)}`,
          token: 'private-token',
          url: 'https://explorers.earth/tk2727/guides/weekend-in-goa?access=secret',
          unknownFutureKey: 'not-approved',
        }),
      );
      await waitFor(() => expect(postEvent).toHaveBeenCalledTimes(1));

      expect(postEvent.mock.calls[0][0].event.metadata).toEqual({
        context: 'guide-detail-header',
        city: 'Goa',
        genre: 'documentary',
        subject: 'design',
        guideId: 'guide-1',
        guideName: `Weekend guide ${'x'.repeat(498)}`,
        originalElement: 'share-button',
      });
      expect(postEvent.mock.calls[0][0].recommendationId).toBe('guide-1');
      expect(JSON.stringify(postEvent.mock.calls[0][0])).not.toContain('private-token');
      expect(JSON.stringify(postEvent.mock.calls[0][0])).not.toContain('not-approved');
    });

    it('exposes a write failure and does not mark the event as sent', async () => {
      postEvent.mockRejectedValueOnce(new Error('Local Tunes unavailable'));
      const { result } = renderHook(() =>
        useTrackAnalytics({ accountId: 'acc1', pageName: 'custom-page', autoTrackView: false }),
      );

      await act(async () => result.current.trackInteraction('scroll'));

      await waitFor(() => expect(result.current.error).toBe('Local Tunes unavailable'));
      postEvent.mockResolvedValueOnce(undefined);
      await act(async () => result.current.trackInteraction('scroll'));
      await waitFor(() => expect(postEvent).toHaveBeenCalledTimes(2));
    });
  });
});
