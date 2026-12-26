import {fireEvent,render,screen,waitFor,within} from "@testing-library/react";
import {afterEach,expect,it,vi} from "vitest";
import TripCoverEditor from "./TripCoverEditor";

const {request,createMedia}=vi.hoisted(()=>({request:vi.fn(),createMedia:vi.fn()}));
vi.mock("../Phase1/shareEntry",()=>({request}));
vi.mock("../../lib/explorersApiClient",()=>({explorersApiClient:{createMedia}}));
afterEach(()=>vi.resetAllMocks());

const props={tripId:"trip",tripRevision:4,collectionRevision:8,coverMediaId:"original-cover"};

it("uploads owned collection media once and retries the same cover command",async()=>{
  const onSaved=vi.fn();
  const summary={coverMediaId:"replacement-cover",revision:5};
  createMedia.mockResolvedValue({id:summary.coverMediaId});
  request.mockRejectedValueOnce(new Error("temporary failure")).mockResolvedValueOnce(summary);
  render(<TripCoverEditor {...props} onSaved={onSaved}/>);
  const file=new File(["image"],"cover.png",{type:"image/png"});
  fireEvent.change(screen.getByLabelText("Choose Trip cover image"),{target:{files:[file]}});
  expect(createMedia).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button",{name:"Save cover"}));
  expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t update the Trip cover");
  expect(onSaved).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button",{name:"Retry"}));
  await waitFor(()=>expect(onSaved).toHaveBeenCalledWith(summary));
  expect(createMedia).toHaveBeenCalledExactlyOnceWith(file,"collection");
  expect(request).toHaveBeenNthCalledWith(1,"trips/trip/cover",{
    expectedTripRevision:4,expectedCollectionRevision:8,mediaId:"replacement-cover",
  },undefined,"PATCH",expect.any(String));
  expect(request.mock.calls[1]).toEqual(request.mock.calls[0]);
});

it("cancels a selected replacement before uploading it",()=>{
  render(<TripCoverEditor {...props} onSaved={vi.fn()}/>);
  fireEvent.change(screen.getByLabelText("Choose Trip cover image"),{target:{files:[new File(["image"],"preview.png",{type:"image/png"})]}});
  fireEvent.click(within(screen.getByRole("dialog",{name:"Edit Trip cover"})).getByRole("button",{name:"Cancel"}));
  expect(createMedia).not.toHaveBeenCalled();
  expect(request).not.toHaveBeenCalled();
});

it("requires explicit removal and Cancel makes no request",async()=>{
  const onSaved=vi.fn();
  request.mockResolvedValue({coverMediaId:null,revision:5});
  render(<TripCoverEditor {...props} onSaved={onSaved}/>);
  const opener=screen.getByRole("button",{name:"Remove Trip cover"});
  opener.focus();
  fireEvent.click(opener);
  const dialog=()=>within(screen.getByRole("dialog",{name:"Remove Trip cover"}));
  fireEvent.click(dialog().getByRole("button",{name:"Cancel"}));
  expect(opener).toHaveFocus();
  expect(request).not.toHaveBeenCalled();
  fireEvent.click(opener);
  fireEvent.click(dialog().getByRole("button",{name:"Remove cover"}));
  await waitFor(()=>expect(onSaved).toHaveBeenCalledWith({coverMediaId:null,revision:5}));
  expect(request).toHaveBeenCalledExactlyOnceWith("trips/trip/cover",{
    expectedTripRevision:4,expectedCollectionRevision:8,mediaId:null,
  },undefined,"PATCH",expect.any(String));
});

it("explains when removing an override will restore the Guide cover",()=>{
  render(<TripCoverEditor {...props} restoresSourceCoverOnRemove onSaved={vi.fn()}/>);
  fireEvent.click(screen.getByRole("button",{name:"Remove Trip cover"}));
  expect(screen.getByRole("dialog",{name:"Remove Trip cover"})).toHaveTextContent("The Trip will use the original Guide cover while it’s available.");
  expect(request).not.toHaveBeenCalled();
});
