import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAddRecommendation, placeFacts, recommendationContext } from "../useAddRecommendation";

// Ticket 5.1. The same state machine this file has always protected — a media failure
// never loses the recommendation, and a retry never creates a second one — now against the
// native owner commands. Two cases changed shape because the step they covered is gone:
// Strapi needed a numeric id lookup before media could be attached, and the native command
// addresses the recommendation by the id it returned, so media cannot reach a different
// one. What replaced those cases asserts exactly that.

vi.mock("axios", () => ({ default: { get: vi.fn(), post: vi.fn() } }));

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  createPlace: vi.fn(),
  createPerson: vi.fn(),
  updatePlace: vi.fn(),
  correctFacts: vi.fn(),
  upload: vi.fn(),
  refresh: vi.fn(),
  setSelectedCity: vi.fn(),
}));

vi.mock("react-router-dom", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-router-dom")>()),
  useNavigate: () => mocks.navigate,
}));

vi.mock("../../api/placesCommands", () => ({
  usePlacesCommands: () => ({
    createPlace: mocks.createPlace,
    createPerson: mocks.createPerson,
    updatePlace: mocks.updatePlace,
    correctFacts: mocks.correctFacts,
    upload: mocks.upload,
    refresh: mocks.refresh,
    retireDraftIntent: vi.fn(),
    loading: false,
  }),
}));

vi.mock("../usePlacesOwner", () => ({
  usePlacesOwner: () => ({
    data: { recommendationLists: [{ documentId: "list-1", List_Name: "Favorites", slug: "favorites", Visibility: true, account: { documentId: "acc" }, recommended_places: [] }] },
    loading: false,
    refetch: vi.fn(),
  }),
}));

vi.mock("../../../../store/store", () => ({
  default: () => ({ token: "token", user: { username: "alice" } }),
}));

vi.mock("../../../../store/useCityStore", () => ({
  useCityStore: () => ({
    selectedCity: { documentId: "list-1", List_Name: "Favorites", recommended_places: [] },
    setSelectedCity: mocks.setSelectedCity,
  }),
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock("sonner", () => {
  const toast = Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() });
  return { toast };
});

const created = { id: "created-place" };

const selectedMedia = [{
  photoBlob: new Blob(["image"], { type: "image/jpeg" }),
  fileName: "place.jpg",
  url: "blob:place",
  isThumbnail: false,
}];

const values = { title: "Saved place", address: "Address" };

// Creator-origin media reaches the hook through instagramMedia or the owner's own
// uploads; both are snapshotted with origin "creator". instagramMedia is a prop, so it
// drives that path without reaching into hook internals.
const creatorMedia = [{
  photoBlob: new Blob(["creator"], { type: "image/jpeg" }),
  fileName: "mine.jpg",
  url: "blob:mine",
}];

const defaultProps = (fetchedGoogleMedia: unknown[] = selectedMedia, instagramMedia: unknown[] = []) => ({
  places: null,
  listId: "list-1",
  type: "default",
  fetchedListId: undefined,
  fetchedGoogleMedia,
  instagramMedia,
  setPreviewUrl: vi.fn(),
  setIsLoading: vi.fn(),
  userInputRef: { current: null },
  isCustom: false,
  recommendationType: "place" as const,
});

const renderMediaHook = (fetchedGoogleMedia: unknown[] = selectedMedia, instagramMedia: unknown[] = []) =>
  renderHook(
    ({ media }) => useAddRecommendation(defaultProps(media, instagramMedia) as never),
    { initialProps: { media: fetchedGoogleMedia } },
  );

describe("useAddRecommendation selected-media persistence", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(window, "confirm").mockReturnValue(true);
    mocks.createPlace.mockResolvedValue(created);
    mocks.updatePlace.mockResolvedValue({ id: created.id });
    mocks.upload.mockResolvedValue({ id: "media-1" });
  });

  it("cancels a place replacement before uploading or patching", async () => {
    vi.mocked(window.confirm).mockReturnValueOnce(false);
    const observation = { resourceRevision: 4, detail: {category: "places", placePhotos: {photoMediaIds: []}} };
    const {result} = renderHook(() => useAddRecommendation({...defaultProps([]), type:"edit", placeId:"place-1", editObservation:observation} as never));
    await act(async () => { await result.current.handleUpdatePlaceDetails(values as never); });
    expect(window.confirm).toHaveBeenCalledTimes(1);
    expect(mocks.upload).not.toHaveBeenCalled();
    expect(mocks.updatePlace).not.toHaveBeenCalled();
    expect(mocks.correctFacts).not.toHaveBeenCalled();
    expect(mocks.navigate).not.toHaveBeenCalled();
  });

  it("UAT-010 retries a failed place correction without submitting the acknowledged edit a second time", async () => {
    const observation = { resourceRevision: 4, detail: {category: "places", placePhotos: {photoMediaIds: []}} };
    mocks.updatePlace.mockResolvedValueOnce({id:"place-1", revision:5});
    mocks.correctFacts.mockRejectedValueOnce(new Error("lost response"));
    const {result} = renderHook(() => useAddRecommendation({...defaultProps([]), type:"edit", placeId:"place-1", editObservation:observation} as never));
    await act(async () => {
      await expect(result.current.handleUpdatePlaceDetails(values as never)).rejects.toThrow("lost response");
    });
    expect(mocks.navigate).not.toHaveBeenCalled();
    await act(async () => { await result.current.handleUpdatePlaceDetails(values as never); });
    expect(mocks.updatePlace).toHaveBeenCalledTimes(1);
    expect(mocks.correctFacts).toHaveBeenCalledTimes(2);
    expect(mocks.correctFacts).toHaveBeenLastCalledWith("place-1", values.title, expect.anything(), 5, "list-1", true);
    expect(mocks.navigate).toHaveBeenCalledTimes(1);
  });

  // OWN-17 (WP5). Photos upload before the create and travel on it as photoMediaIds, so a
  // place with photos is one create and no attach PATCH. An upload failure therefore
  // stops before anything is created, and a retry uploads only what is still missing.
  const draftPhotos = (call = 0) => (mocks.createPlace.mock.calls[call][1] as { photoMediaIds: string[] }).photoMediaIds;

  it("uploads the selected photos, then creates the place with their ids", async () => {
    const order: string[] = [];
    mocks.upload.mockImplementation(async () => { order.push("upload"); return { id: "media-1" }; });
    mocks.createPlace.mockImplementation(async () => { order.push("create"); return created; });
    const { result } = renderMediaHook();

    await act(async () => {
      await result.current.handleSubmit(values as never);
    });

    expect(result.current.mediaStatus).toBe("saved");
    expect(order).toEqual(["upload", "create"]);
    // One typed, publicly projected photo path, written by the create itself.
    expect(draftPhotos()).toEqual(["media-1"]);
    expect(mocks.updatePlace).not.toHaveBeenCalled();
    // The create command refreshes the owner view itself; nothing else reloads it.
    expect(mocks.refresh).not.toHaveBeenCalled();
    expect(mocks.navigate).toHaveBeenCalledTimes(1);
    // The publish prompt lives on the Places page, so that is where the flow must return.
    expect(mocks.navigate).toHaveBeenCalledWith("/recommendations/places/list-1", {
      state: expect.objectContaining({ justAddedRecommendationToListId: expect.anything() }),
    });
  });

  it("uploads up to 3 photos at once, before the create, and sends their ids on create", async () => {
    let inFlight = 0, peak = 0, next = 0;
    mocks.upload.mockImplementation(async () => {
      const id = `media-${next++}`;
      inFlight++; peak = Math.max(peak, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 10));
      inFlight--;
      return { id };
    });
    const photos = Array.from({ length: 4 }, (_, index) => ({ photoBlob: new Blob([`p${index}`], { type: "image/jpeg" }), fileName: `p${index}.jpg`, isThumbnail: false }));
    const { result } = renderMediaHook(photos);

    await act(async () => {
      await result.current.handleSubmit(values as never);
    });

    expect(peak).toBe(3);
    expect(mocks.createPlace).toHaveBeenCalledTimes(1);
    expect(draftPhotos()).toEqual(["media-0", "media-1", "media-2", "media-3"]);
    expect(mocks.updatePlace).not.toHaveBeenCalled();
  });

  // PLC-02. Google photos are imported by the API before the form is submitted, so they
  // arrive as owned media ids: they go on the create as they are and are never uploaded again.
  it("sends already-imported Google photos by id without uploading them", async () => {
    const { result } = renderMediaHook([
      { mediaId: "imported-1", url: "/media/imported-1", isThumbnail: false },
      { mediaId: "imported-2", url: "/media/imported-2", isThumbnail: false },
    ]);

    await act(async () => {
      await result.current.handleSubmit(values as never);
    });

    expect(result.current.mediaStatus).toBe("saved");
    expect(mocks.upload).not.toHaveBeenCalled();
    expect(draftPhotos()).toEqual(["imported-1", "imported-2"]);
    expect(mocks.updatePlace).not.toHaveBeenCalled();
  });

  // Creator uploads used to go to mediaIds, which no public Places projection reads, so
  // the owner saw them and the public never could.
  it("sends a creator-origin upload as a place photo, not as generic media", async () => {
    const { result } = renderMediaHook([], creatorMedia);

    await act(async () => {
      await result.current.handleSubmit(values as never);
    });

    expect(mocks.upload).toHaveBeenCalledTimes(1);
    expect(draftPhotos()).toEqual(["media-1"]);
    expect(mocks.createPlace.mock.calls[0][1]).not.toHaveProperty("mediaIds");
  });

  it("records the id of the recommendation that was created", async () => {
    const { result } = renderMediaHook();
    await act(async () => {
      await result.current.handleSubmit(values as never);
    });
    expect(result.current.createdRecommendationDocumentId).toBe(created.id);
  });

  it("reports not-selected and completes without uploading or claiming an image", async () => {
    const { result } = renderMediaHook([]);

    await act(async () => {
      await result.current.handleSubmit(values as never);
    });

    expect(result.current.mediaStatus).toBe("not-selected");
    expect(mocks.createPlace).toHaveBeenCalledTimes(1);
    expect(draftPhotos()).toEqual([]);
    expect(mocks.upload).not.toHaveBeenCalled();
    expect(mocks.updatePlace).not.toHaveBeenCalled();
    expect(mocks.navigate).toHaveBeenCalledTimes(1);
  });

  it("stops before the create on an upload failure, then retries with the selected files kept", async () => {
    mocks.upload.mockRejectedValueOnce(new Error("upload failed"));
    const hook = renderMediaHook();

    await act(async () => {
      await hook.result.current.handleSubmit(values as never);
    });

    expect(hook.result.current.mediaStatus).toBe("upload-failed");
    expect(mocks.createPlace).not.toHaveBeenCalled();
    expect(hook.result.current.createdRecommendationDocumentId).toBeNull();
    expect(mocks.navigate).not.toHaveBeenCalled();

    // Even if the staged media disappears from props, the attempt keeps its own copy.
    hook.rerender({ media: [] });
    await act(async () => {
      await hook.result.current.retryMediaUpload();
    });

    expect(hook.result.current.mediaStatus).toBe("saved");
    expect(mocks.createPlace).toHaveBeenCalledTimes(1);
    expect(draftPhotos()).toEqual(["media-1"]);
    expect(mocks.upload).toHaveBeenCalledTimes(2);
    expect(mocks.navigate).toHaveBeenCalledTimes(1);
  });

  it("a failed upload stops before the create and keeps the uploaded ids for retry", async () => {
    const blobs = [
      { photoBlob: new Blob(["a"], { type: "image/jpeg" }), fileName: "a.jpg", isThumbnail: false },
      { photoBlob: new Blob(["b"], { type: "image/jpeg" }), fileName: "b.jpg", isThumbnail: false },
    ];
    mocks.upload.mockResolvedValueOnce({ id: "media-a" }).mockRejectedValueOnce(new Error("413"));
    const { result } = renderMediaHook(blobs);

    await act(async () => {
      await result.current.handleSubmit(values as never);
    });
    expect(result.current.mediaStatus).toBe("upload-failed");
    expect(mocks.upload).toHaveBeenCalledTimes(2);
    expect(mocks.createPlace).not.toHaveBeenCalled();

    mocks.upload.mockResolvedValue({ id: "media-b" });
    await act(async () => {
      await result.current.retryMediaUpload();
    });

    expect(result.current.mediaStatus).toBe("saved");
    // The first blob is not uploaded a second time.
    expect(mocks.upload).toHaveBeenCalledTimes(3);
    expect(mocks.createPlace).toHaveBeenCalledTimes(1);
    expect(mocks.createPlace).toHaveBeenCalledWith("list-1", expect.objectContaining({ photoMediaIds: ["media-a", "media-b"] }));
  });

  it("retries a failed create without uploading the photos again", async () => {
    mocks.createPlace.mockRejectedValueOnce(new Error("offline"));
    const { result } = renderMediaHook();

    await act(async () => {
      await result.current.handleSubmit(values as never);
    });
    expect(mocks.navigate).not.toHaveBeenCalled();

    await act(async () => {
      await result.current.handleSubmit(values as never);
    });

    expect(result.current.mediaStatus).toBe("saved");
    expect(mocks.upload).toHaveBeenCalledTimes(1);
    expect(mocks.createPlace).toHaveBeenCalledTimes(2);
    // The same draft both times, so the command's idempotency key is the same intent.
    expect(mocks.createPlace.mock.calls[1][1]).toEqual(mocks.createPlace.mock.calls[0][1]);
    expect(mocks.navigate).toHaveBeenCalledTimes(1);
  });

  it("continues after a media failure by creating the place without photos, once", async () => {
    mocks.upload.mockRejectedValueOnce(new Error("upload failed"));
    const { result } = renderMediaHook();

    await act(async () => {
      await result.current.handleSubmit(values as never);
    });
    await act(async () => {
      await result.current.continueWithoutImage();
    });

    expect(result.current.mediaStatus).toBe("upload-failed");
    expect(mocks.createPlace).toHaveBeenCalledTimes(1);
    expect(draftPhotos()).toEqual([]);
    expect(mocks.upload).toHaveBeenCalledTimes(1);
    expect(mocks.updatePlace).not.toHaveBeenCalled();
    expect(mocks.navigate).toHaveBeenCalledTimes(1);
  });

  it("ignores repeated submit clicks while a save is in flight and after it", async () => {
    const { result } = renderMediaHook();

    await act(async () => {
      await Promise.all([
        result.current.handleSubmit(values as never),
        result.current.handleSubmit(values as never),
      ]);
    });
    await act(async () => {
      await result.current.handleSubmit(values as never);
    });

    await waitFor(() => expect(result.current.mediaStatus).toBe("saved"));
    expect(mocks.upload).toHaveBeenCalledTimes(1);
    expect(mocks.createPlace).toHaveBeenCalledTimes(1);
    expect(mocks.navigate).toHaveBeenCalledTimes(1);
  });
});

describe("the facts and the context a recommendation carries", () => {
  it("keeps zero coordinates and refuses to fabricate a pair from half a pair", () => {
    expect(placeFacts({ geoCoords: JSON.stringify({ lat: 0, lng: 0 }) })).toMatchObject({ latitude: 0, longitude: 0 });
    expect(placeFacts({ geoCoords: JSON.stringify({ lat: 12.97 }) })).toMatchObject({ latitude: null, longitude: null });
    expect(placeFacts({ geoCoords: "not json" })).toMatchObject({ latitude: null, longitude: null });
    // Google's maps object exposes coordinates as functions.
    expect(placeFacts({ places: { geometry: { location: { lat: () => 1.5, lng: () => 2.5 } } } as never })).toMatchObject({ latitude: 1.5, longitude: 2.5 });
    // A provider double beyond the stored precision is rounded, not refused.
    expect(placeFacts({ geoCoords: JSON.stringify({ lat: 12.97159871234, lng: 77.5945627 }) }).latitude).toBe(12.9715987);
  });

  it("leaves a creator's contact details private unless they already chose otherwise", () => {
    const fresh = recommendationContext({ contactName: "Priya", contactNumber: "+91 90000 00000" }, { recommendationType: "place", source: "self" });
    expect(fresh).toMatchObject({ contactName: "Priya", contactNumber: "+91 90000 00000", contactVisibility: "private" });
    // An edit carries the existing choice forward rather than re-defaulting it.
    const edited = recommendationContext({ contactName: "Priya" }, {
      recommendationType: "place", source: "self",
      existing: { ...fresh, contactVisibility: "public" },
    });
    expect(edited.contactVisibility).toBe("public");
  });

  it("takes contact visibility from the form control and defaults to private", () => {
    const base = { contactName: "Priya", contactNumber: "+91 90000 00000" };
    const options = { recommendationType: "place" as const, source: "self" as const };
    expect(recommendationContext({ ...base, contactVisibility: "public" }, options).contactVisibility).toBe("public");
    expect(recommendationContext({ ...base, contactVisibility: "private" }, { ...options, existing: { ...recommendationContext(base, options), contactVisibility: "public" } }).contactVisibility).toBe("private");
    expect(recommendationContext({ ...base, contactVisibility: "bogus" }, options).contactVisibility).toBe("private");
  });

  it("keeps person fields off a place and place links off a person", () => {
    const place = recommendationContext({ socialLink: "https://example.com/cafe", recommendation: "https://example.com/ravi", address: "Somewhere" }, { recommendationType: "place", source: "self" });
    expect(place).toMatchObject({ placeSocialUrl: "https://example.com/cafe", placeWebsiteUrl: null, personProfileUrl: null, personAddress: null });
    const person = recommendationContext({ socialLink: "https://example.com/site", recommendation: "https://example.com/ravi", address: "Indiranagar" }, { recommendationType: "person", source: "suggestion" });
    expect(person).toMatchObject({ placeSocialUrl: null, placeWebsiteUrl: "https://example.com/site", personProfileUrl: "https://example.com/ravi", personAddress: "Indiranagar", sourceOfRecommendation: "suggestion" });
  });

  it("treats blank form fields as absent rather than as empty strings", () => {
    const blank = recommendationContext({ contactName: "   ", contactNumber: "", socialLink: "" }, { recommendationType: "place", source: "self" });
    expect(blank).toMatchObject({ contactName: null, contactNumber: null, placeSocialUrl: null });
    expect(placeFacts({ address: "  " }).formattedAddress).toBeNull();
  });
});

// P5-7. A place holds ten photos (0047's slot bound). The hook used to upload everything
// selected and then cut the attach to ten with slice(0, 10): the creator was told the save
// worked, the extras were uploaded and never attached, and the picker counted only the
// creator's own files under a toast that said "up to 4 files".
describe("useAddRecommendation ten-photo refusal", () => {
  // jsdom has no object URLs; the picker only needs a string to preview.
  if (!URL.createObjectURL) URL.createObjectURL = () => "blob:preview";
  const photos = (count: number) => Array.from({ length: count }, (_, index) => ({
    photoBlob: new Blob([`photo-${index}`], { type: "image/jpeg" }), fileName: `p${index}.jpg`, url: `blob:p${index}`, isThumbnail: false,
  }));
  const file = (name: string) => new File([name], name, { type: "image/jpeg" });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(window, "confirm").mockReturnValue(true);
    mocks.createPlace.mockResolvedValue(created);
    mocks.updatePlace.mockResolvedValue({ id: created.id });
    let next = 0;
    mocks.upload.mockImplementation(async () => ({ id: `media-${next++}` }));
  });

  it("refuses an eleven-photo place before creating or uploading anything", async () => {
    const { toast } = await import("sonner");
    const { result } = renderMediaHook(photos(11));
    await act(async () => { await result.current.handleSubmit(values as never); });
    expect(toast.error).toHaveBeenCalledWith("toast.error.placePhotoLimit");
    expect(mocks.createPlace).not.toHaveBeenCalled();
    expect(mocks.upload).not.toHaveBeenCalled();
  });

  it("attaches all ten photos when the place is exactly full", async () => {
    const { result } = renderMediaHook(photos(10));
    await act(async () => { await result.current.handleSubmit(values as never); });
    expect(mocks.upload).toHaveBeenCalledTimes(10);
    expect(mocks.createPlace.mock.calls[0][1]).toMatchObject({
      photoMediaIds: Array.from({ length: 10 }, (_, index) => `media-${index}`),
    });
  });

  it("counts provider photos against the picker's remaining slots", async () => {
    const { toast } = await import("sonner");
    const { result } = renderMediaHook(photos(9));
    await act(async () => { await result.current.addExternalMedia([file("a.jpg"), file("b.jpg")]); });
    expect(toast.error).toHaveBeenCalledWith("toast.error.placePhotoLimit");
    await act(async () => { await result.current.handleSubmit(values as never); });
    expect(mocks.upload).toHaveBeenCalledTimes(10);
  });

  it("counts an edit's existing photos against the picker, so the save keeps all ten", async () => {
    const { toast } = await import("sonner");
    const existing = Array.from({ length: 9 }, (_, index) => `existing-${index}`);
    const { result } = renderHook(() => useAddRecommendation({ ...defaultProps([]), type: "edit", placeId: "place-1",
      editObservation: { detail: { category: "places", placePhotos: { photoMediaIds: existing } } } } as never));
    // Nine already saved leaves one slot: the second file is refused visibly, not uploaded.
    await act(async () => { await result.current.addExternalMedia([file("a.jpg"), file("b.jpg")]); });
    await act(async () => { await result.current.handleUpdatePlaceDetails(values as never); });
    expect(mocks.updatePlace).toHaveBeenCalledWith("place-1", expect.objectContaining({
      placePhotos: { photoMediaIds: [...existing, "media-0"] },
    }), expect.anything());
    expect(mocks.upload).toHaveBeenCalledTimes(1);
    expect(toast.error).toHaveBeenCalledWith("toast.error.placePhotoLimit");
  });

  it("refuses videos, other types and oversized files with a message each, before anything is saved", async () => {
    const { toast } = await import("sonner");
    const { result } = renderMediaHook([]);
    const video = new File(["v"], "clip.mp4", { type: "video/mp4" });
    const text = new File(["t"], "notes.txt", { type: "text/plain" });
    const big = new File(["b"], "big.png", { type: "image/png" });
    Object.defineProperty(big, "size", { value: 6 * 1024 * 1024 });
    await act(async () => { await result.current.addExternalMedia([video, text, big, file("ok.jpg")]); });
    expect(toast.error).toHaveBeenCalledWith("toast.error.imageTypeUnsupported");
    expect(toast.error).toHaveBeenCalledTimes(3);
    expect(toast.error).toHaveBeenCalledWith("toast.error.imageTooLarge");
    await act(async () => { await result.current.handleSubmit(values as never); });
    expect(mocks.upload).toHaveBeenCalledTimes(1);
  });

  // Place photos could only be appended: the saved gallery order could not be changed, and
  // neither could the order of photos chosen in the form.
  it("saves existing photos in the order the owner arranged them", async () => {
    const observation = { detail: { category: "places", placePhotos: { photoMediaIds: ["p-a", "p-b", "p-c"] } } };
    const { result } = renderHook(() => useAddRecommendation({ ...defaultProps([]), type: "edit", placeId: "place-1", editObservation: observation } as never));
    expect(result.current.savedPhotoIds).toEqual(["p-a", "p-b", "p-c"]);
    act(() => { result.current.setSavedPhotoIds(["p-c", "p-a", "p-b"]); });
    expect(result.current.savedPhotoIds).toEqual(["p-c", "p-a", "p-b"]);
    await act(async () => { await result.current.handleUpdatePlaceDetails(values as never); });
    expect(mocks.updatePlace).toHaveBeenCalledWith("place-1", expect.objectContaining({
      placePhotos: { photoMediaIds: ["p-c", "p-a", "p-b"] },
    }), expect.anything());
  });

  it("does not replay a stale save after the saved photos are rearranged", async () => {
    const observation = { detail: { category: "places", placePhotos: { photoMediaIds: ["p-a", "p-b"] } } };
    mocks.updatePlace.mockRejectedValueOnce(new Error("offline"));
    const { result } = renderHook(() => useAddRecommendation({ ...defaultProps([]), type: "edit", placeId: "place-1", editObservation: observation } as never));
    await act(async () => { await result.current.handleUpdatePlaceDetails(values as never).catch(() => {}); });
    act(() => { result.current.setSavedPhotoIds(["p-b", "p-a"]); });
    await act(async () => { await result.current.handleUpdatePlaceDetails(values as never); });
    expect(mocks.updatePlace).toHaveBeenLastCalledWith("place-1", expect.objectContaining({ placePhotos: { photoMediaIds: ["p-b", "p-a"] } }), expect.anything());
  });

  it("uploads photos chosen in the form in the order the owner arranged them", async () => {
    const observation = { detail: { category: "places", placePhotos: { photoMediaIds: ["old"] } } };
    const setPreviewUrl = vi.fn();
    const { result } = renderHook(() => useAddRecommendation({ ...defaultProps([]), setPreviewUrl, type: "edit", placeId: "place-1", editObservation: observation } as never));
    const sized = (name: string, size: number) => new File(["x".repeat(size)], name, { type: "image/jpeg" });
    const [a, b, c] = [sized("a.jpg", 1), sized("b.jpg", 2), sized("c.jpg", 3)];
    await act(async () => { await result.current.addExternalMedia([a, b, c]); });
    act(() => { result.current.reorderUserMedia([c, a, b]); });
    await act(async () => { await result.current.handleUpdatePlaceDetails(values as never); });
    expect(mocks.upload.mock.calls.map(call => (call[0] as File).size)).toEqual([3, 1, 2]);
    expect(mocks.upload).toHaveBeenCalledTimes(3);
    expect(mocks.updatePlace).toHaveBeenCalledWith("place-1", expect.objectContaining({ placePhotos: { photoMediaIds: ["old", "media-0", "media-1", "media-2"] } }), expect.anything());
    // the preview list is reordered with the same file order
    const sorter = setPreviewUrl.mock.calls.map(call => call[0]).filter((arg: unknown) => typeof arg === "function").at(-1) as (prev: Array<{ file: File }>) => Array<{ file: File }>;
    expect(sorter([{ file: a }, { file: b }, { file: c }]).map(item => item.file.name)).toEqual(["c.jpg", "a.jpg", "b.jpg"]);
  });
});
