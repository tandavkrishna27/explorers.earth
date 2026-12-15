import {describe,it,expect,vi,beforeEach} from 'vitest';
import {renderHook,waitFor,act} from '@testing-library/react';
import {publicProfileGatewayClient} from '../../../PublicHome/api/publicProfileGatewayClient';
import {usePublicMovieGenre} from '../usePublicMovieGenre';
vi.mock('../../../PublicHome/api/publicProfileGatewayClient',()=>({publicProfileGatewayClient:{movieGenrePage:vi.fn()}}));
describe('opaque Movie genre continuation',()=>{
 beforeEach(()=>vi.clearAllMocks());
 it("preserves a signed movie genre cursor only after an unchanged timer response", async () => {
  const { createPublicProfileGatewayClient } = await vi.importActual<typeof import('../../../PublicHome/api/publicProfileGatewayClient')>('../../../PublicHome/api/publicProfileGatewayClient');
  const reply = (start: number, nextCursor: string | null, digest: string) => Response.json({
    genre: { documentId: "g", slug: "action", genre_name: "Action" },
    recommended_movies: Array.from({ length: 12 }, (_, n) => ({ documentId: "r" + (start + n) })), nextCursor
  }, { headers: { "X-Explorers-Revision": digest.repeat(64) } });
  const transport = vi.fn().mockResolvedValueOnce(reply(0, "first", "a")).mockResolvedValueOnce(reply(12, "second", "a"))
    .mockResolvedValueOnce(reply(0, "first", "a")).mockResolvedValueOnce(reply(24, null, "a")).mockResolvedValueOnce(reply(100, null, "b"));
  vi.mocked(publicProfileGatewayClient.movieGenrePage).mockImplementation(createPublicProfileGatewayClient("https://gateway.example", transport).movieGenrePage);
  vi.useFakeTimers();
  try {
    const { result } = renderHook(() => usePublicMovieGenre("reader", "action"));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    await act(() => result.current.loadMore());
    const prior = result.current.data;
    expect(prior?.recommended_movies).toHaveLength(24);
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(transport).toHaveBeenCalledTimes(3);
    expect(result.current.data).toBe(prior);
    await act(() => result.current.loadMore());
    expect(transport.mock.calls[3][0]).toContain("cursor=second");
    expect(result.current.data?.recommended_movies).toHaveLength(36);
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(result.current.data?.recommended_movies).toHaveLength(12);
    expect(result.current.data?.recommended_movies[0]).toMatchObject({ documentId: "r100" });
  } finally { vi.useRealTimers(); }
 });
 it('uses returned authority only and stops on a full terminal page',async()=>{
  const rows=Array.from({length:12},(_,n)=>({documentId:'r'+n}));
  vi.mocked(publicProfileGatewayClient.movieGenrePage).mockResolvedValueOnce({genre:{documentId:'g',slug:'action',genre_name:'Action'},recommended_movies:rows,nextCursor:'opaque.authority'}).mockResolvedValueOnce({genre:{documentId:'g',slug:'action',genre_name:'Action'},recommended_movies:[{documentId:'second'}],nextCursor:null});
  const hook=renderHook(()=>usePublicMovieGenre('Reader','action'));
  await waitFor(()=>expect(hook.result.current.loading).toBe(false));expect(hook.result.current.hasMore).toBe(true);
  await act(()=>hook.result.current.loadMore());expect(publicProfileGatewayClient.movieGenrePage).toHaveBeenLastCalledWith('Reader','action',{limit:12,cursor:'opaque.authority'},expect.any(AbortSignal),false);expect(hook.result.current.hasMore).toBe(false);expect(hook.result.current.data?.recommended_movies).toHaveLength(13);hook.unmount();
 });
 it('does not invent another cursor for a full12 terminal response',async()=>{
  vi.mocked(publicProfileGatewayClient.movieGenrePage).mockResolvedValue({genre:{documentId:'g',slug:'action',genre_name:'Action'},recommended_movies:Array.from({length:12},(_,n)=>({documentId:'r'+n})),nextCursor:null});
  const hook=renderHook(()=>usePublicMovieGenre('Reader','action'));await waitFor(()=>expect(hook.result.current.loading).toBe(false));expect(hook.result.current.hasMore).toBe(false);await act(()=>hook.result.current.loadMore());expect(publicProfileGatewayClient.movieGenrePage).toHaveBeenCalledTimes(1);hook.unmount();
 });
});
