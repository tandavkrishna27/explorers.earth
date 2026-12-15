import { useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import Modal from "../../components/ui/Modal";
import useAuthStore from "../../store/store";
import { CollectionAccess, type CollectionReview, type Outcome } from "./CollectionAccess";

// A legacy command may publish every place in the list. Only an explicit disabled
// response can select it. Missing policies and later conflicts must fail closed.
export function useCollectionReview(scope: string | undefined) {
  const { t } = useTranslation();
  const generation = useAuthStore(s => s.generation);
  const [pending, setPending] = useState<CollectionReview>();
  const active = useRef<CollectionReview | undefined>(undefined);
  useLayoutEffect(() => () => active.current?.finish("cancelled"), [generation, scope]);

  const review = (list: CollectionReview["list"], next: CollectionReview["next"]) => new Promise<Outcome>(resolve => {
    if (active.current || !useAuthStore.getState().accountId) return resolve("cancelled");
    const request: CollectionReview = { list, next, writing: { current: false }, finish(result) {
      if (active.current !== request) return;
      active.current = undefined;
      setPending(undefined);
      resolve(result);
    } };
    active.current = request;
    setPending(request);
  });

  return { review, dialog: pending && (
    <Modal isOpen ariaLabel={t("access.review", "Review visibility")} onClose={() => { if (!pending.writing.current) pending.finish("cancelled"); }}>
      <CollectionAccess list={pending.list} review={pending} />
    </Modal>
  ) };
}
