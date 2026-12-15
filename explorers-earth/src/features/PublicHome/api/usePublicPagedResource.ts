import { PublicAccountShellContext } from "./publicAccountShellContext";
import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { usePublicRevalidation } from "./usePublicRevalidation";
import { bindPublicPageRevision, type PublicPageRevision, PUBLIC_PROFILE_PAGE_SIZE, validatePublicPageSize, type PublicProfilePageSize } from "./publicProfilePagination";

export type PublicPagePayload = Record<string, unknown[]>;
export type PublicPageContinuation = {
  hasMore: boolean;
  loadingMore: boolean;
  loadMoreError: unknown | null;
  loadMore: () => Promise<void>;
};
export type PublicPagedState = PublicPageContinuation & {
  data: PublicPagePayload | undefined;
  loading: boolean;
  error: unknown | null;
  refetch: () => Promise<void>;
};
export type PublicPagedOptions = {
  pageSize?: PublicProfilePageSize;
  scope: string | undefined;
  enabled: boolean;
  readFirst: (signal: AbortSignal, bypassCache: boolean) => Promise<unknown>;
  /** Rebuild cursors and previews only after the new page has passed the revision check. */
  prepareFirst?: (page: unknown, signal: AbortSignal, bypassCache: boolean) => unknown | Promise<unknown>;
  readNext: (offset: number, signal: AbortSignal, bypassCache: boolean) => Promise<unknown>;
  readRows: (data: PublicPagePayload) => unknown[];
  readHasMore?: (data: PublicPagePayload) => boolean;
  merge: (previous: PublicPagePayload, next: PublicPagePayload) => PublicPagePayload;
  refreshVersion?: number;
  bypassFirst?: boolean;
  cursorTraversal?: boolean;
  /** Recheck on return and every minute while visible. The navigation menu uses shell counts instead. */
  revalidate?: boolean;
};
type Snapshot = Omit<PublicPagedState, "loadMore" | "refetch"> & { scope: string | undefined; partialError: Error | null };
type Request = { controller: AbortController; settle: () => void };
const empty = (scope: string | undefined, loading = false): Snapshot => ({
  scope, data: undefined, loading, error: null, partialError: null, hasMore: false, loadingMore: false, loadMoreError: null,
});
const localLimit = (error: unknown) => error instanceof Error && /^PUBLIC_PROFILE_(READ|PAGINATION)_LIMIT$/.test(error.message);

export function canContinuePublicTraversal(offset:number,cursorTraversal=false):boolean {return Number.isSafeInteger(offset)&&offset>=0&&(cursorTraversal||offset<=99999);}

export function usePublicPagedResource(options: PublicPagedOptions): PublicPagedState {
  const shell = useContext(PublicAccountShellContext);
  const pageSize = options.pageSize ?? PUBLIC_PROFILE_PAGE_SIZE;
  options = { ...options, enabled: options.enabled && (!shell || shell.identity.status === "ready"), scope: options.scope ? `${options.scope}\u0000${pageSize}` : undefined };
  const callbacks = useRef(options);
  // Only committed renders can replace the visible scope's readers. A suspended
  // transition must not redirect actions on the still-visible previous profile.
  useLayoutEffect(() => { callbacks.current = options; });
  const [snapshot, setSnapshot] = useState(() => empty(options.scope, options.enabled && Boolean(options.scope)));
  const current = useRef(snapshot);
  const mounted = useRef(false);
  const generation = useRef(0);
  const request = useRef<Request>();
  const offset = useRef(0);
  const revision = useRef<PublicPageRevision>({});
  const bypassGeneration = useRef(false);

  const publish = useCallback((value: Snapshot) => {
    current.current = value;
    setSnapshot(value);
  }, []);
  const cancel = useCallback(() => {
    ++generation.current;
    request.current?.controller.abort();
    // A transport may ignore abort forever; callers still finish on teardown.
    request.current?.settle();
    request.current = undefined;
  }, []);

  const start = useCallback((first: boolean, bypass = false, silent = false): Promise<void> => {
    const config = callbacks.current;
    const scope = config.scope;
    if (!mounted.current || !config.enabled || !scope) return Promise.resolve();
    if (!first && (request.current || current.current.scope !== scope || !current.current.hasMore || !current.current.data)) return Promise.resolve();
    if (first && silent && request.current) return Promise.resolve();
    const priorDigest = revision.current.digest;
    if (first) {
      cancel();
      revision.current = {};
    }
    const token = generation.current;
    const requestedOffset = first ? 0 : offset.current;
    const previous = current.current.scope === scope ? current.current : empty(scope);
    if (!first && !canContinuePublicTraversal(requestedOffset,config.cursorTraversal)) {
      publish({ ...previous, loadMoreError: new Error("PUBLIC_PROFILE_PAGINATION_LIMIT") });
      return Promise.resolve();
    }

    const controller = new AbortController();
    bindPublicPageRevision(controller.signal, revision.current);
    let settle!: () => void;
    const settled = new Promise<void>((resolve) => { settle = resolve; });
    const pending = { controller, settle };
    request.current = pending;
    const isCurrent = () => mounted.current && !controller.signal.aborted && generation.current === token
      && callbacks.current.enabled && callbacks.current.scope === scope;
    const validate = (value: unknown) => {
      if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("PUBLIC_PROFILE_INVALID_RESPONSE");
      const data = value as PublicPagePayload;
      const rows = config.readRows(data);
      if (!Array.isArray(rows) || rows.length > validatePublicPageSize(config.pageSize ?? PUBLIC_PROFILE_PAGE_SIZE)) throw new Error("PUBLIC_PROFILE_INVALID_RESPONSE");
      return { data, rows };
    };

    // An uninterrupted display can stay visible during a background poll.
    // A return visit or invalidation always starts with an empty display.
    const keepVisible = silent && previous.data !== undefined;
    if (!first) publish({ ...previous, loadingMore: true, loadMoreError: null });
    else if (!keepVisible) publish(empty(scope, true));
    const bypassCache = first ? bypass : bypassGeneration.current || previous.loadMoreError !== null;
    void (async () => {
      let receivedPage = false;
      try {
        const requestedSize = validatePublicPageSize(config.pageSize ?? PUBLIC_PROFILE_PAGE_SIZE);
        let value = await (first ? config.readFirst(controller.signal, bypassCache) : config.readNext(requestedOffset, controller.signal, bypassCache));
        if (!isCurrent()) return;
        if (first) {
          // A server-confirmed unchanged traversal keeps the same rows, scroll
          // position, cursor map and byte budget. A missing digest proves nothing.
          if (keepVisible && priorDigest && revision.current.digest === priorDigest) {
            validate(value);
            return;
          }
          bypassGeneration.current = bypass;
          if (config.prepareFirst) {
            if (keepVisible) publish(empty(scope, true));
            value = await config.prepareFirst(value, controller.signal, bypassCache);
            if (!isCurrent()) return;
          }
        }
        receivedPage = true;
        const { data, rows } = validate(value);
        // Raw null slots are evidence of missing data even after merge filters them.
        // A continuation keeps that evidence; only a first-page replacement resets it.
        const partialError = (!first && previous.partialError) || (rows.includes(null) ? new Error("PUBLIC_PROFILE_PARTIAL_RESPONSE") : null);
        const merged = config.merge(first ? data : previous.data!, data);
        const nextOffset=requestedOffset+rows.length;
        if(!Number.isSafeInteger(nextOffset))throw Error('PUBLIC_PROFILE_PAGINATION_LIMIT');
        offset.current = nextOffset;
        publish({ ...empty(scope), data: merged, partialError, hasMore: config.readHasMore ? config.readHasMore(data) : rows.length === requestedSize });
      } catch (error: unknown) {
        if (!isCurrent()) return;
        if (!first && error instanceof Error && error.message==='PUBLIC_PROFILE_409') {
          publish(empty(scope));
          if(request.current===pending)request.current=undefined;
          void start(true,true);
        }
        // Local limits and malformed rows can report a continuation error. A failed gateway
        // request has no visibility decision, so abandon the whole traversal.
        else if (first || (!receivedPage && !localLimit(error)) || (error instanceof Error && error.message === "PUBLIC_PROFILE_404")) publish({ ...empty(scope), error });
        else publish({ ...previous, loadingMore: false, loadMoreError: error });
      } finally {
        if (request.current === pending) request.current = undefined;
        settle();
      }
    })();
    return settled;
  }, [cancel, publish]);

  const previousEffect = useRef<{ scope: string | undefined; refreshVersion: number | undefined }>();
  useEffect(() => {
    mounted.current = true;
    const previous = previousEffect.current;
    const refreshed = previous && previous.scope === options.scope && previous.refreshVersion !== options.refreshVersion;
    previousEffect.current = { scope: options.scope, refreshVersion: options.refreshVersion };
    if (options.enabled && options.scope) void start(true, Boolean(refreshed || callbacks.current.bypassFirst));
    else { cancel(); publish(empty(options.scope)); }
    return () => { mounted.current = false; cancel(); };
  }, [options.scope, options.enabled, options.refreshVersion, cancel, publish, start]);

  const loadMore = useCallback(() => start(false), [start]);
  usePublicRevalidation((trigger) => {
    const background = trigger === "interval";
    // The shell closes its child routes on resume and checks them in order.
    // Starting another page request before it resolves would immediately abort.
    if (!background && shell) return;
    if (trigger === "suspend") {
      cancel();
      publish(empty(callbacks.current.scope, true));
      return;
    }
    // Recheck page one even after scrolling. A foreground return always
    // cancels earlier work, including pages still in flight.
    void start(true, false, background);
  }, Boolean(options.revalidate !== false && options.enabled && options.scope));
  const refetch = useCallback(() => start(true, true), [start]);
  // Effects run after render: never expose another scope's data in that gap.
  // An idle snapshot (published while disabled) is not a settled read: once enabled it is
  // loading until the effect starts the request, or pages report "ready" too early (OWN-08).
  const idle = snapshot.data === undefined && !snapshot.error && !snapshot.partialError && !snapshot.loading;
  const visible = options.enabled && options.scope && snapshot.scope === options.scope && !idle
    ? snapshot : empty(options.scope, options.enabled && Boolean(options.scope));
  const { partialError, ...state } = visible;
  return { ...state, error: state.error ?? partialError, loadMore, refetch };
}
