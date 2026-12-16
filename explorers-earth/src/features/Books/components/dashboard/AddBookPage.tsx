import { useConnections } from "../../../shared/list/ConnectedRecommendations";
import ReorderableMediaStrip from '../../../../components/reorder/ReorderableMediaStrip';
import ReorderableFileStrip from '../../../../components/reorder/ReorderableFileStrip';
import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { suggestTermFromLabels, useCuratedCatalog } from "../../../../lib/curatedTaxonomy";
import ProviderRatingChip from "../../../../components/ProviderRatingChip";
import StarRating from "../../../../components/StarRating";
import TaxonomyCombobox from "../../../../components/TaxonomyCombobox";
import AddItemPage from "../../../shared/addItem/AddItemPage";
import ItemSearch, { type ItemSearchResult } from "../../../shared/addItem/ItemSearch";
import PickedItemCard from "../../../shared/addItem/PickedItemCard";
import { friendlyErrorMessage, urlFieldError } from "../../../../utils/friendlyError";
import { Link, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { explorersApiClient, type RecommendationObservation, type CollectionObservation } from "../../../../lib/explorersApiClient";
import { useBooksOwnerContent } from "../../api/useBooksOwnerContent";
import { booksCommandKey } from "../../api/booksClient";
import { bookContextFromLinks } from "../../api/booksViewModel";
import {createRecommendationObjectSchema} from "../../../../../../tunes/shared/explorersContract";
import type { BookCandidate } from "../../../../../../tunes/shared/explorersBookContract";
import {
  Search, Star, Upload, X, Loader2, Check,
  BookOpen, ExternalLink, Plus,
} from "lucide-react";
import { toast } from "sonner";
import useAuthStore from "../../../../store/store";

import { deduplicateBooks } from "../../utils/bookHelpers";
import type { RecommendedBook, BuyLink, BookFormSelection } from "../../types";
import TiptapEditor from "../../../Favorites/components/TiptapEditor";
import {formatAuthors} from "../../utils/bookHelpers";
import { useOriginBack } from "../../../../lib/navigation/useOriginBack";
import { listPath } from "../../../../lib/navigation/categoryRoutes";


// Inline Google Books Search Component
// ─────────────────────────────────────────────────────────────
interface InlineSearchProps {
  onSelect: (item: BookCandidate) => void;
}

export const InlineSearch = ({ onSelect }: InlineSearchProps) => {
  const generation=useAuthStore(state=>state.generation);
  const authority=useRef<{controller:AbortController;sequence:number;query:string;generation:number}>();
  const searchSequence=useRef(0);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<BookCandidate[]>([]);
  const [loading, setLoading] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [error,setError]=useState<string>();
  const [cursor,setCursor]=useState<string|null>(null);

  useEffect(() => {
    const controller=new AbortController();const current={controller,sequence:++searchSequence.current,query,generation};authority.current=current;setResults([]);setCursor(null);setError(undefined);
    const active=()=>authority.current===current&&!controller.signal.aborted&&useAuthStore.getState().generation===generation;
    if(!query.trim()){setLoading(false);return()=>controller.abort();}
    setLoading(true);timerRef.current=setTimeout(async()=>{try{const page=await explorersApiClient.searchBookCandidates({query,limit:12},controller.signal);if(active()){setResults(page.items);setCursor(page.nextCursor);}}catch(e){if(active())setError(friendlyErrorMessage(e, 'Book search failed'));}finally{if(active())setLoading(false);}},350);
    return()=>{controller.abort();if(timerRef.current)clearTimeout(timerRef.current);};
  },[query,generation]);
  const loadMore=async()=>{
    const current=authority.current;if(!current||!cursor||loading||current.controller.signal.aborted)return;
    const active=()=>authority.current===current&&!current.controller.signal.aborted&&useAuthStore.getState().generation===current.generation;
    setLoading(true);setError(undefined);
    try{const page=await explorersApiClient.searchBookCandidates({query:current.query,limit:12,cursor},current.controller.signal);if(active()){setResults(old=>[...old,...page.items]);setCursor(page.nextCursor);}}catch(e){if(active())setError(friendlyErrorMessage(e, 'Book search failed'));}finally{if(active())setLoading(false);}
  };
  return (
    <div className="space-y-4">
      <div className="relative">
        <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-white/30" />
        <input
          autoFocus
          type="text"
          value={query}
          onChange={(e) => {authority.current?.controller.abort();setQuery(e.target.value);}}
          placeholder="Search by title, author, or ISBN..."
          className="w-full bg-white/5 border border-white/10 rounded-xl pl-9 pr-4 py-3 text-sm text-white placeholder:text-white/30 focus:outline-none focus:border-amber-400/50 transition-colors"
        />
        {loading && (
          <Loader2 size={14} className="absolute right-3 top-1/2 -translate-y-1/2 text-white/30 animate-spin" />
        )}
      </div>

      {results.length > 0 && (
        <div className="space-y-1 max-h-96 overflow-y-auto pr-1">
          {results.map((item) => {
            const vi = {title:item.title,authors:item.preview.authors,averageRating:item.preview.providerRating};
            const thumb = item.preview.coverUrl;
            const authors = formatAuthors(vi.authors);
            const year = item.preview.yearText;
            return (
              <button
                key={item.externalId}
                onClick={() => onSelect(item)}
                className="flex items-center gap-3 w-full text-left p-2.5 rounded-xl hover:bg-white/6 transition-colors border border-transparent hover:border-white/10"
              >
                <div className="w-10 h-14 flex-shrink-0 rounded-lg overflow-hidden bg-white/5">
                  {thumb ? (
                    <img src={thumb} alt="" className="w-full h-full object-cover" />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center">
                      <BookOpen size={14} className="text-white/20" />
                    </div>
                  )}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-white truncate">{vi.title}</p>
                  <p className="text-xs text-white/50 truncate">{authors}</p>
                  {year && <p className="text-[11px] text-white/30">{year}</p>}
                </div>
                {vi.averageRating && (
                  <span className="text-xs text-amber-400 flex-shrink-0 flex items-center gap-0.5">
                    <Star size={10} fill="currentColor" /> {vi.averageRating}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}

      {error && <div role="alert">{error} <button onClick={() => setQuery(query + " ")}>Retry</button></div>}
      {cursor && <button disabled={loading} onClick={loadMore}>Load more books</button>}
      {!loading && !error && query.trim() && results.length === 0 && (
        <p className="text-sm text-white/30 text-center py-4">No results found for "{query}"</p>
      )}
    </div>
  );
};

// ─────────────────────────────────────────────────────────────
// Main AddBookPage
// ─────────────────────────────────────────────────────────────
const AddBookPage = () => {
  const { listId, bookId } = useParams<{ listId: string; bookId?: string }>();
  const connections = useConnections(listId ?? "", bookId);
  const { t } = useTranslation();
  const back = useOriginBack({ to: listPath("books", listId!), label: t("dashboard.wp1.back.list") });
  const backText = back.source === "state" && back.label ? t("dashboard.wp1.back.to", { name: back.label }) : t("dashboard.wp1.back.list");
  const generation = useAuthStore(state=>state.generation);
  const isEdit = Boolean(bookId);

  // Form state
  const [selectedBook, setSelectedBook] = useState<BookFormSelection | null>(null);
  const [note, setNote] = useState<any>("");
  const [userRating, setUserRating] = useState<number | null>(null);
  const [isPinned, setIsPinned] = useState(false);
  const [buyLinks, setBuyLinks] = useState<BuyLink[]>([]);
  const [newLinkName, setNewLinkName] = useState("");
  const [newLinkUrl, setNewLinkUrl] = useState("");
  const [newSnapshots, setNewSnapshots] = useState<File[]>([]);
  const [existingSnapshots, setExistingSnapshots] = useState<{ id: string; url: string }[]>([]);
  const [saving, setSaving] = useState(false);
  const [uploadingCover, setUploadingCover] = useState(false);

  const [entityId,setEntityId]=useState<string>();
  // A manual book has no Google Books cover to copy, so the cover import is skipped.
  const [manualOpen,setManualOpen]=useState(false);
  const [isManualBook,setIsManualBook]=useState(false);
  const editedObservation=useRef<RecommendationObservation>();
  const initialized=useRef<string>();
  const operationAbort=useRef(new AbortController());
  const createdRecommendation=useRef<string>();
  const pendingCreate=useRef<{parent:CollectionObservation;input:Parameters<typeof explorersApiClient.createMyRecommendation>[1];key:string}>();
  const uploadedFiles=useRef(new Map<File,{id:string;url:string}>());
  const selectionSequence=useRef(0);
  // Curated Category: shown and sent only when the Books catalog is configured. On edit it is sent only
  // after the owner changes it, so an untouched save never rewrites the stored assignment.
  const catalog=useCuratedCatalog("books"),configured=!catalog.loading&&!catalog.error&&!catalog.unconfigured&&catalog.terms.length>0;
  const taxonomyTerms=useMemo(()=>catalog.terms.map((term,position)=>({id:term.id,parentId:null,position,label:term.label})),[catalog.terms]);
  const [categoryId,setCategoryId]=useState<string|null>(null),[categoryTouched,setCategoryTouched]=useState(false);
  const [query,setQuery]=useState(""),hits=useRef(new Map<string,BookCandidate>());
  const searchBooks=useCallback(async(text:string,signal:AbortSignal):Promise<ItemSearchResult[]>=>{
    const page=await explorersApiClient.searchBookCandidates({query:text,limit:12},signal);
    hits.current=new Map(page.items.map(item=>[item.externalId,item]));
    return page.items.map(item=>({id:item.externalId,title:item.title,subtitle:[formatAuthors(item.preview.authors),item.preview.yearText].filter(Boolean).join(" · "),imageUrl:item.preview.coverUrl}));
  },[]);
  const [snapshotPreviews,setSnapshotPreviews]=useState<string[]>([]);
  useEffect(()=>{const urls=newSnapshots.map(file=>URL.createObjectURL(file));setSnapshotPreviews(urls);return()=>urls.forEach(url=>URL.revokeObjectURL(url));},[newSnapshots]);
  useEffect(()=>{operationAbort.current=new AbortController();setSelectedBook(null);setEntityId(undefined);setManualOpen(false);setIsManualBook(false);setNote("");setUserRating(null);setIsPinned(false);setBuyLinks([]);setNewSnapshots([]);setExistingSnapshots([]);setSaving(false);setCategoryId(null);setCategoryTouched(false);setQuery("");initialized.current=undefined;editedObservation.current=undefined;createdRecommendation.current=undefined;pendingCreate.current=undefined;uploadedFiles.current.clear();return()=>{operationAbort.current.abort();selectionSequence.current++;};},[generation,listId,bookId]);

  // Load existing book list (for display_order)
  const { data:listData,content,error:loadError } = useBooksOwnerContent(listId);
  const existingBooks: RecommendedBook[] = deduplicateBooks(listData?.bookLists?.[0]?.recommended_books);

  // Edit URL for a book that is not in this list (missing, deleted or someone else's): the owner
  // content has loaded for the current account but holds no such book (SEC-X03).
  const bookNotFound = isEdit && !loadError && content?.observation.generation === generation
    && Boolean(listData) && !existingBooks.some((b) => b.documentId === bookId);

  // Load book for edit mode
  useEffect(() => {
    if (isEdit && bookId && content?.observation.generation===generation && existingBooks.length > 0 && initialized.current!==bookId) {
      const book = existingBooks.find((b) => b.documentId === bookId);
      if (book) {
        editedObservation.current=content?.details.get(bookId);initialized.current=bookId;setEntityId(book.entity_id);
        setCategoryId(editedObservation.current?.detail.curatedTerm?.term?.id??null);setCategoryTouched(false);
        setSelectedBook({
          volume_id: book.volume_id,
          title: book.title,
          subtitle: book.subtitle ?? null,
          authors: book.authors ?? [],
          year: book.year ?? "",
          cover_url: book.cover_url ?? "",
          cover_url_large: book.cover_url_large ?? "",
          subjects: book.subjects ?? [],
          publisher: book.publisher ?? null,
          page_count: book.page_count ?? null,
          google_rating: book.google_rating ?? null,
          description: book.description ?? null,
          isbn_13: book.isbn_13 ?? "",
          preview_link: book.preview_link ?? null,
          google_books_buy_link: null,
        });
        setNote(book.user_recommendation_note ?? "");
        setUserRating(book.user_rating ?? null);
        setIsPinned(book.is_pinned ?? false);
        setBuyLinks(book.buy_links ?? []);
        setExistingSnapshots(book.Media.map(media=>({id:media.documentId!,url:media.url})));
      }
    }
  }, [isEdit, bookId, existingBooks.length,content]);

  const handleSelectBook = useCallback(async(item:BookCandidate) => {
    const selection=++selectionSequence.current;
    try {
      const entity=await explorersApiClient.resolveBookEntity({kind:"provider",category:"books",provider:item.provider,externalKind:item.externalKind,externalId:item.externalId},booksCommandKey(),operationAbort.current.signal);
      if(selection!==selectionSequence.current||useAuthStore.getState().generation!==generation)return;
      const f=item.preview;setEntityId(entity.id);
      setSelectedBook({volume_id:item.externalId,title:item.title,subtitle:f.subtitle,authors:f.authors,year:f.yearText??"",cover_url:f.coverUrl??"",cover_url_large:f.coverLargeUrl??"",subjects:f.subjects,publisher:f.publisher,page_count:f.pageCount,google_rating:f.providerRating,description:f.description,isbn_13:f.isbn13??"",preview_link:f.previewLink,google_books_buy_link:item.buyLinkSuggestion});
      setBuyLinks(item.buyLinkSuggestion?[{name:"Google Books",url:item.buyLinkSuggestion,logo:"google-books"}]:[]);
      // Pre-selection only, from the provider's subjects; the owner can change it.
      setCategoryId(suggestTermFromLabels(catalog.terms,f.subjects));
    }catch(e){toast.error(friendlyErrorMessage(e, "Could not select Book"));}
  },[generation,catalog.terms]);
  const handleManualBook = useCallback(async(draft:ManualBookDraft) => {
    const selection=++selectionSequence.current;
    const title=draft.title.trim(),authors=draft.authors.split(",").map(a=>a.trim()).filter(Boolean);
    const pages=Number.parseInt(draft.pages,10);
    const details={title,...(authors.length?{authors}:{}),...(draft.year.trim()?{yearText:draft.year.trim()}:{}),
      ...(draft.publisher.trim()?{publisher:draft.publisher.trim()}:{}),...(Number.isSafeInteger(pages)&&pages>0?{pageCount:pages}:{}),
      ...(draft.description.trim()?{description:draft.description.trim()}:{})};
    try {
      const entity=await explorersApiClient.resolveBookEntity({kind:"manual",category:"books",details},booksCommandKey(),operationAbort.current.signal);
      if(selection!==selectionSequence.current||useAuthStore.getState().generation!==generation)return;
      setEntityId(entity.id);setIsManualBook(true);setManualOpen(false);setBuyLinks([]);
      setSelectedBook({volume_id:"",title,subtitle:null,authors,year:details.yearText??"",cover_url:"",cover_url_large:"",subjects:[],publisher:details.publisher??null,page_count:details.pageCount??null,google_rating:null,description:details.description??null,isbn_13:"",preview_link:null,google_books_buy_link:null});
    }catch(e){toast.error(friendlyErrorMessage(e, "Could not add this Book"));}
  },[generation]);
  const newLinkError = urlFieldError(newLinkUrl);
  const handleAddBuyLink = () => {
    if (!newLinkUrl.trim() || newLinkError) return;
    setBuyLinks((prev) => [
      ...prev,
      { name: newLinkName.trim() || "Link", url: newLinkUrl.trim() },
    ]);
    setNewLinkName("");
    setNewLinkUrl("");
  };

  const handleSave = async () => {
    if(!selectedBook||!listId||!entityId||saving)return;setSaving(true);const signal=operationAbort.current.signal;
    try{
      const snapshots=[...existingSnapshots];
      for(const file of newSnapshots){let uploaded=uploadedFiles.current.get(file);if(!uploaded){const media=await explorersApiClient.createMedia(file,"recommendation",signal);signal.throwIfAborted();if(useAuthStore.getState().generation!==generation)return;uploaded={id:media.id,url:`/api/explorers/v1/media/${media.id}/content`};uploadedFiles.current.set(file,uploaded);}snapshots.push(uploaded);}
      signal.throwIfAborted();
      const patch={...connections.patch,note:note?{version:1 as const,format:"quill-html" as const,html:String(note)}:null,userRating,bookContext:bookContextFromLinks(buyLinks),mediaIds:snapshots.map(media=>media.id),...(configured&&(!isEdit||categoryTouched)?{curatedTermId:categoryId}:{})};
      const retryCreated=!isEdit&&Boolean(createdRecommendation.current||pendingCreate.current);
      let recommendationId=bookId??createdRecommendation.current;
      if(isEdit&&bookId){if(!editedObservation.current)throw new Error("Refresh before editing this Book");await explorersApiClient.updateMyRecommendation(editedObservation.current,patch,booksCommandKey(),signal);editedObservation.current=await explorersApiClient.getMyEditableRecommendation(bookId,signal);}
      else if(!recommendationId){if(!pendingCreate.current){const parent=await explorersApiClient.getMyEditableCollection(listId,signal);const input={...patch,entityId,publicationState:"published" as const};if(!createRecommendationObjectSchema.omit({collectionId:true,expectedCollectionRevision:true,category:true}).strict().safeParse(input).success)throw new Error("Invalid content command");pendingCreate.current={parent,input,key:booksCommandKey()};}const command=pendingCreate.current;const saved=await explorersApiClient.createMyRecommendation(command.parent,command.input,command.key,signal);recommendationId=saved.id;createdRecommendation.current=saved.id;pendingCreate.current=undefined;if(!isManualBook){setUploadingCover(true);try{const observed=await explorersApiClient.getMyEditableRecommendation(saved.id,signal);const imported=await explorersApiClient.importBookCovers(observed,booksCommandKey(),signal);if(Object.values(imported.slots).some(slot=>slot.status==="fallback"))toast.info("Some covers use the original Book image.");}catch(e){toast.info("Cover copying was unavailable; the original Book image is retained.");}finally{setUploadingCover(false);}}}
      if(!recommendationId||useAuthStore.getState().generation!==generation)return;
      if(retryCreated){const observed=editedObservation.current??await explorersApiClient.getMyEditableRecommendation(recommendationId,signal);await explorersApiClient.updateMyRecommendation(observed,patch,booksCommandKey(),signal);editedObservation.current=await explorersApiClient.getMyEditableRecommendation(recommendationId,signal);}
      else if(!isEdit)editedObservation.current=await explorersApiClient.getMyEditableRecommendation(recommendationId,signal);
      const observed=await explorersApiClient.getCompleteMyCategoryTopPicks({category:"books",status:"active"},signal);const pins=(observed.topPicks??[]).filter(pin=>pin.recommendationId!==recommendationId).map(pin=>({recommendationId:pin.recommendationId,collectionId:pin.collectionId}));
      if(isPinned)pins.push({recommendationId,collectionId:listId});
      await explorersApiClient.setMyCategoryTopPicks(observed,pins,booksCommandKey(),signal);
      if(useAuthStore.getState().generation!==generation)return;
      toast.success(isEdit?"Book updated!":"Book added to list!");back.goBack({state:{justAddedRecommendation:true}});
    }catch(e){if(useAuthStore.getState().generation===generation)toast.error(friendlyErrorMessage(e, "Failed to save. Please try again."));}finally{if(useAuthStore.getState().generation===generation)setSaving(false);}
  };
  const clearSelection = () => { selectionSequence.current++; setSelectedBook(null); setBuyLinks([]); setEntityId(undefined); setIsManualBook(false); setCategoryId(null); };
  const mode = selectedBook || isEdit ? "picked" as const : manualOpen ? "manual" as const : "search" as const;
  return (
    <div className="min-h-screen text-dashboard">
    <AddItemPage
      title={isEdit ? "Edit Book" : "Add a Book"}
      backLabel={backText}
      onBack={() => back.goBack()}
      mode={mode}
      onBackToSearch={() => setManualOpen(false)}
      bar={{ onCancel: () => back.goBack(), onSave: () => { void handleSave(); }, saving: saving || uploadingCover ? "save" : null, canSave: Boolean(selectedBook && entityId) }}
    >
        {loadError && <p role="alert">{loadError.message}</p>}
        {bookNotFound && (
          <p role="alert" className="text-red-400">
            {t("dashboard.recommendations.bookNotFound")}{" "}
            <Link to="/recommendations/books" className="text-blue-400 underline">{t("dashboard.recommendations.goBack")}</Link>
          </p>
        )}
        {mode === "search" && (
          <ItemSearch
            key={generation}
            query={query}
            onQueryChange={setQuery}
            search={searchBooks}
            onPick={(result) => { const hit = hits.current.get(result.id); if (hit) void handleSelectBook(hit); }}
            onAddManually={() => setManualOpen(true)}
            placeholder="Search by title, author, or ISBN..."
          />
        )}
        {mode === "manual" && <ManualBookForm initialTitle={query.trim()} onCancel={() => setManualOpen(false)} onSubmit={handleManualBook} />}

      {selectedBook && (
        <>
          <PickedItemCard
            title={selectedBook.title}
            subtitle={[formatAuthors(selectedBook.authors), selectedBook.year, selectedBook.page_count ? `${selectedBook.page_count}p` : ""].filter(Boolean).join(" · ")}
            imageUrl={selectedBook.cover_url_large || selectedBook.cover_url || null}
            onChange={clearSelection}
            locked={isEdit}
          />
          {/* Google Books' score is a source chip only, never the owner's stars. */}
          {selectedBook.google_rating != null && (
            <div className="flex items-center gap-2"><ProviderRatingChip source="Google Books" value={selectedBook.google_rating} /></div>
          )}
        </>
      )}

      {/* Form fields (only shown once a book is selected) */}
      {selectedBook && (
        <div className="space-y-5">
          {configured && (
            <TaxonomyCombobox terms={taxonomyTerms} levels={1} value={{ categoryId, subcategoryId: null }}
              onChange={value => { setCategoryId(value.categoryId); setCategoryTouched(true); }}
              labels={{ category: "Category", subcategory: "" }} />
          )}

          {/* Personal note */}
          <div>
            <label className="text-sm font-semibold text-dashboard mb-2 block">
              Your Recommendation Note (optional)
            </label>
            <div className="focus-within:border-dashboard-accent transition-colors">
              <TiptapEditor
                value={note}
                initalValue={note}
                onChange={(val: string) => setNote(val)}
                placeholder="Why do you recommend this book? What makes it special?"
              />
            </div>
          </div>

          {/* User Rating */}
          <div className="mt-4">
            <p className="text-sm font-semibold text-dashboard mb-2">Your Rating</p>
            <StarRating value={userRating} onChange={setUserRating} label="Your rating" disabled={saving} />
          </div>

          {/* Pin to Top Reads */}
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setIsPinned(!isPinned)}
              className={`w-5 h-5 rounded border transition-all flex items-center justify-center ${isPinned
                ? "bg-amber-500 border-amber-500"
                : "border-white/20 hover:border-amber-400/50"
                }`}
            >
              {isPinned && <Check size={12} className="text-gray-900" />}
            </button>
            <label className="text-sm text-dashboard cursor-pointer" onClick={() => setIsPinned(!isPinned)}>
              Pin to Top Reads
            </label>
          </div>

          {/* Buy / Find Links */}
          <div>
            <label className="text-sm font-semibold text-dashboard mb-2 block">Where to Find / Buy (optional)</label>
            {buyLinks.length > 0 && (
              <div className="space-y-1.5 mb-3">
                {buyLinks.map((link, i) => (
                  <div key={i} className="flex items-center gap-2 bg-white/5 rounded-xl px-3 py-2">
                    <ExternalLink size={12} className="text-white/40 flex-shrink-0" />
                    <span className="text-xs text-white/70 flex-1 truncate">{link.name}: {link.url}</span>
                    <button
                      onClick={() => setBuyLinks((prev) => prev.filter((_, idx) => idx !== i))}
                      className="text-white/30 hover:text-red-400 transition-colors flex-shrink-0"
                    >
                      <X size={12} />
                    </button>
                  </div>
                ))}
              </div>
            )}
            <div className="flex gap-2 flex-wrap">
              <input
                type="text"
                value={newLinkName}
                onChange={(e) => setNewLinkName(e.target.value)}
                placeholder="Name (e.g. Amazon)"
                className="flex-1 min-w-[120px] bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-xs text-white placeholder:text-white/30 focus:outline-none focus:border-amber-400/50 transition-colors"
              />
              <input
                type="url"
                value={newLinkUrl}
                onChange={(e) => setNewLinkUrl(e.target.value)}
                placeholder="https://..."
                onKeyDown={(e) => e.key === "Enter" && handleAddBuyLink()}
                className="flex-1 min-w-[160px] bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-xs text-white placeholder:text-white/30 focus:outline-none focus:border-amber-400/50 transition-colors"
              />
              <button
                aria-label="Add link"
                onClick={handleAddBuyLink}
                disabled={!newLinkUrl.trim() || Boolean(newLinkError)}
                className="px-3 py-2 rounded-xl bg-white/8 hover:bg-white/12 text-white/70 text-xs disabled:opacity-40 transition-colors flex items-center gap-1"
              >
                <Plus size={12} /> Add
              </button>
            </div>
            {newLinkError && <p role="alert" className="mt-1.5 text-xs text-red-400">{newLinkError}</p>}
          </div>

          {/* Manual Snapshots */}
          <div>
            <label className="text-sm font-semibold text-dashboard mb-3 block">
              Photos (optional)
            </label>
            <div className="flex flex-col gap-3">
              {/* Saved photos: this order is the saved and public order. */}
              <ReorderableMediaStrip items={existingSnapshots} onChange={setExistingSnapshots} noun="Photo" alt="Photo" removeLabel="Remove photo" disabled={saving} />
              {/* New photos upload after the saved ones, in this order, when saved. */}
              <ReorderableFileStrip files={newSnapshots} previews={snapshotPreviews} onChange={setNewSnapshots} noun="New photo" alt="New photo preview" removeLabel="Remove new photo" disabled={saving} />
              <label className="w-full md:w-auto self-start cursor-pointer flex items-center justify-center gap-2 bg-white/5 hover:bg-white/10 border border-white/10 border-dashed rounded-xl px-5 py-3 text-sm text-white/70 transition-colors">
                <Upload size={16} className="text-white/50" />
                <span>Upload Images</span>
                <input
                  type="file"
                  multiple
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files) {
                      setNewSnapshots((prev) => [...prev, ...Array.from(e.target.files!)]);
                    }
                  }}
                />
              </label>
            </div>
          </div>

          {uploadingCover && <p className="flex items-center gap-2 text-xs text-dashboard-muted"><Loader2 size={12} className="animate-spin" /> Uploading cover...</p>}
        </div>
      )}
      {mode !== "search" && connections.panel}
    </AddItemPage>
    </div>
  );
};

type ManualBookDraft = { title: string; authors: string; year: string; publisher: string; pages: string; description: string };

/** The manual path, for a book Google Books cannot find (or when its key is not set). */
function ManualBookForm({ onSubmit, onCancel, initialTitle = "" }: { onSubmit: (draft: ManualBookDraft) => Promise<void>; onCancel: () => void; initialTitle?: string }) {
  const [draft, setDraft] = useState<ManualBookDraft>({ title: initialTitle, authors: "", year: "", publisher: "", pages: "", description: "" });
  const [submitting, setSubmitting] = useState(false);
  const field = "w-full bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-sm text-white placeholder:text-white/30 focus:outline-none focus:border-amber-400/50 transition-colors";
  const set = (key: keyof ManualBookDraft) => (event: { target: { value: string } }) => setDraft(prev => ({ ...prev, [key]: event.target.value }));
  const row = (key: keyof ManualBookDraft, label: string, extra: Record<string, unknown> = {}) => (
    <div>
      <label htmlFor={`manual-book-${key}`} className="text-xs font-medium text-dashboard-muted mb-1 block">{label}</label>
      <input id={`manual-book-${key}`} value={draft[key]} onChange={set(key)} className={field} {...extra} />
    </div>
  );
  return (
    <div className="mt-3 space-y-3 border-t border-dashboard-border pt-3">
      <p className="text-xs text-dashboard-muted">Add the book's details yourself.</p>
      {row("title", "Title *", { required: true, maxLength: 500 })}
      {row("authors", "Author(s), separated by commas")}
      <div className="grid grid-cols-2 gap-3">
        {row("year", "Year", { inputMode: "numeric", maxLength: 100 })}
        {row("pages", "Pages", { inputMode: "numeric", maxLength: 7 })}
      </div>
      {row("publisher", "Publisher")}
      <div>
        <label htmlFor="manual-book-description" className="text-xs font-medium text-dashboard-muted mb-1 block">Description</label>
        <textarea id="manual-book-description" rows={3} value={draft.description} onChange={set("description")} className={field} />
      </div>
      <div className="flex gap-2">
        <button type="button" disabled={!draft.title.trim() || submitting}
          onClick={async () => { setSubmitting(true); try { await onSubmit(draft); } finally { setSubmitting(false); } }}
          className="px-4 py-2 rounded-xl bg-amber-500 text-black text-sm font-semibold disabled:opacity-40">
          Use these details
        </button>
        <button type="button" onClick={onCancel} className="px-4 py-2 rounded-xl text-sm text-white/60 hover:text-white">Cancel</button>
      </div>
    </div>
  );
}

export default AddBookPage;
