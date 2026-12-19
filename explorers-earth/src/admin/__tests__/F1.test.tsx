import { createRoutesFromElements, matchRoutes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { handleViolationsOnSave, isReservedHandle } from '../../../../tunes/shared/explorersReservedHandles';
import { withHandle } from '../../features/PublicHome/components/PublicHandleRedirect';
import PublicRoutes from '../../routes/PublicRoutes';
import { buildListPublicUrl, buildQrUrl } from '../../utils/listShareUrls';

const routes = createRoutesFromElements(PublicRoutes);

describe('F01: keep existing destinations while reserving the route', () => {
  it('reserves the exact normalized name for new selections', () => {
    expect(isReservedHandle('SUPER-ADMIN')).toBe(true);
    expect(isReservedHandle('super-admin-walks')).toBe(false);
    expect(handleViolationsOnSave('river-club', ' Super-Admin ')).toEqual(['reserved']);
    expect(handleViolationsOnSave(null, 'super-admin')).toEqual(['reserved']);
  });

  it('allows the existing holder to save other fields and to move away', () => {
    expect(handleViolationsOnSave('super-admin', ' SUPER-ADMIN ')).toEqual([]);
    expect(handleViolationsOnSave('super-admin', 'super-admin-walks')).toEqual([]);
  });

  it.each(['super-admin', 'super-admin-walks'])('keeps profile, category and QR links for %s', (username) => {
    const profile = matchRoutes(routes, `/${username}`) ?? [];
    expect(profile[profile.length - 1]).toMatchObject({ params: { username }, route: { index: true } });
    const category = matchRoutes(routes, `/${username}/places`) ?? [];
    expect(category[category.length - 2]?.route.path).toBe('places');
    expect(category[category.length - 1]).toMatchObject({ params: { username }, route: { index: true } });

    const qr = new URL(buildQrUrl(buildListPublicUrl(username, 'places', 'super-admin')));
    expect(qr.pathname).toBe(`/${username}/places/super-admin`);
    expect(qr.searchParams.get('utm_medium')).toBe('qr_code');
    const detail = matchRoutes(routes, qr) ?? [];
    expect(detail[detail.length - 1]?.params).toMatchObject({ username, placeSlug: 'super-admin' });
    expect(withHandle(qr.pathname, 'river-club')).toBe('/river-club/places/super-admin');
  });
});
