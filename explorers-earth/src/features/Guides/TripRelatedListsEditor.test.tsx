import {fireEvent,render,screen,waitFor,within} from "@testing-library/react";
import {MemoryRouter} from "react-router-dom";
import {afterEach,expect,it,vi} from "vitest";
import TripRelatedListsEditor from "./TripRelatedListsEditor";

const {request}=vi.hoisted(()=>({request:vi.fn()}));
vi.mock("../Phase1/shareEntry",()=>({request}));
vi.mock("../shared/list/useListLinks",()=>({useAllMyLists:()=>[
  {id:"0b03c16f-6ef3-4d91-a0c3-853c317efcdd",title:"Coastal reading",category:"books"},
  {id:"fe9a7d66-e37a-423f-a519-1451aa454a51",title:"Already linked",category:"books"},
  {id:"0d33b493-e8d4-4133-969b-6a27b8d8f9c4",title:"Sample",category:"books",isSample:true},
]}));
afterEach(()=>vi.resetAllMocks());

const publicList={title:"Public books",category:"books",handle:"maya",slug:"public-books"} as const;
const bound={linkId:"0f31b4f6-063c-4b7d-9e08-44f4eb74646d",collection:{
  id:"fe9a7d66-e37a-423f-a519-1451aa454a51",title:"Already linked",category:"books",ownerPath:true,publicPath:null,
}} as const;
const props={tripId:"75536e77-1a72-4cb7-a96c-9b7937642aa1",tripTitle:"Trip",tripRevision:4,collectionRevision:8,canEdit:true,
  lists:[publicList],bindings:[bound]};
const receipt={tripId:props.tripId,itineraryId:"0b03c16f-6ef3-4d91-a0c3-853c317efcdd",targetId:"ae19eed2-efa5-40c9-8e80-9bbc14263926",tripRevision:5,collectionRevision:9};
const route=`trips/${props.tripId}/related-lists`;
const tree=(extra:Partial<React.ComponentProps<typeof TripRelatedListsEditor>>={})=>
  <MemoryRouter><TripRelatedListsEditor {...props} onSaved={vi.fn()} {...extra}/></MemoryRouter>;

it("uses the existing own-list picker, filters out linked and sample lists, and retries the same scoped Add",async()=>{
  const onSaved=vi.fn().mockResolvedValue(undefined);
  request.mockRejectedValueOnce(new Error("Offline")).mockResolvedValueOnce(receipt);
  render(tree({onSaved}));
  const opener=screen.getByRole("button",{name:"Add related list"});
  opener.focus();
  fireEvent.click(opener);
  const picker=()=>within(screen.getByRole("dialog",{name:"Attach a list"}));
  expect(picker().getByRole("searchbox",{name:"Find a list"})).toHaveFocus();
  expect(picker().queryByRole("option",{name:"Already linked"})).not.toBeInTheDocument();
  expect(picker().queryByRole("option",{name:"Sample"})).not.toBeInTheDocument();
  expect(picker().queryByRole("button",{name:"Create a new list"})).not.toBeInTheDocument();
  fireEvent.click(picker().getByRole("button",{name:"Cancel"}));
  expect(opener).toHaveFocus();
  expect(request).not.toHaveBeenCalled();
  fireEvent.click(opener);
  fireEvent.keyDown(picker().getByRole("option",{name:"Coastal reading"}),{key:"Enter"});
  expect(await screen.findByRole("alert")).toHaveTextContent("Try again");
  fireEvent.click(screen.getByRole("button",{name:"Retry"}));
  await waitFor(()=>expect(onSaved).toHaveBeenCalledExactlyOnceWith(receipt));
  expect(request).toHaveBeenNthCalledWith(1,route,{
    action:"add",collectionId:"0b03c16f-6ef3-4d91-a0c3-853c317efcdd",expectedTripRevision:4,expectedCollectionRevision:8,
  },undefined,"PATCH",expect.any(String));
  expect(request.mock.calls[1]).toEqual(request.mock.calls[0]);
});

it("requires confirmation and removes only the stable related binding, including unavailable lists",async()=>{
  const onSaved=vi.fn().mockResolvedValue(undefined);
  request.mockResolvedValue(receipt);
  render(tree({onSaved,bindings:[{linkId:bound.linkId,collection:null}]}));
  const remove=screen.getByRole("button",{name:"Remove related list Unavailable list"});
  remove.focus();
  fireEvent.click(remove);
  const modal=()=>within(screen.getByRole("dialog",{name:"Remove related list"}));
  fireEvent.click(modal().getByRole("button",{name:"Cancel"}));
  expect(remove).toHaveFocus();
  expect(request).not.toHaveBeenCalled();
  fireEvent.click(remove);
  fireEvent.click(modal().getByRole("button",{name:"Remove link"}));
  await waitFor(()=>expect(onSaved).toHaveBeenCalledExactlyOnceWith(receipt));
  expect(request).toHaveBeenCalledExactlyOnceWith(route,{
    action:"remove",linkId:bound.linkId,expectedTripRevision:4,expectedCollectionRevision:8,
  },undefined,"PATCH",expect.any(String));
});

it("keeps the scoped editor read-only and uses canonical links from the public list projection",()=>{
  render(tree({canEdit:false,bindings:undefined}));
  expect(screen.getByRole("link",{name:"Public books"})).toHaveAttribute("href","/maya/books/public-books");
  expect(screen.queryByText("Already linked")).not.toBeInTheDocument();
  expect(screen.queryByRole("button",{name:/related list/i})).not.toBeInTheDocument();
});
