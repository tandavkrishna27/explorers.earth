import { ApolloClient, ApolloLink, ApolloProvider, InMemoryCache } from "@apollo/client";
import VisitorMenu from "../Authentication/VisitorMenu";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import useAuthStore from "../../store/store";
import SavedPage from "./SavedPage";
import { SaveAction } from "./SaveAction";

const fetchMock = vi.fn();
const item = { savedId: "mine", targetId: null, title: null, note: "My plan", sources: [], unavailable: true };
const reply = (body: unknown) => new Response(JSON.stringify(body));
beforeEach(() => {
  vi.stubEnv("VITE_PHASE1_SAVED", "true");
  vi.stubGlobal("fetch", fetchMock);
  useAuthStore.setState({ status: "viewer", isAuthenticated: true });
});
afterEach(() => { cleanup(); fetchMock.mockReset(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
const click = (name: string) => fireEvent.click(screen.getByRole("button", {name}));

it("keeps a private note after access loss and asks before deleting it", async () => {
  fetchMock.mockResolvedValueOnce(reply({ items: [item], copies: [] }))
    .mockResolvedValueOnce(reply({})).mockResolvedValueOnce(reply({items: [], copies: []}));
  render(<MemoryRouter><SavedPage /></MemoryRouter>);
  expect(await screen.findByLabelText("Private note")).toHaveValue("My plan");
  expect(screen.getByText(/unavailable/i)).toBeVisible();
  click("Remove bookmark");
  expect(fetchMock).toHaveBeenCalledTimes(1);
  click("Confirm removal");
  expect(await screen.findByText(/nothing saved/i)).toBeVisible();
  expect(fetchMock.mock.calls[1][1].body).toBe('{"confirm":true}');
});

it("retries a dish with the original tip and list and a stable key", async () => {
  fetchMock.mockRejectedValueOnce(Error()).mockResolvedValueOnce(reply({}));
  render(<MemoryRouter><SaveAction kind="recommendation" id="tip" collectionId="list" dishId="dish" /></MemoryRouter>);
  click("Save dish");
  await screen.findByText("Retry");
  expect(screen.queryByText("View saved")).toBeNull();
  click("Retry");
  expect(await screen.findByText("View saved")).toHaveAttribute("href", "/recommendations/saved");
  const [[url, first], [, second]] = fetchMock.mock.calls;
  expect(url).toBe("/api/explorers/v1/viewer/saved/tip");
  expect(JSON.parse(second.body)).toMatchObject({kind:"recommendation", collectionId:"list", dishId:"dish"});
  expect(second.headers["Idempotency-Key"]).toBe(first.headers["Idempotency-Key"]);
});

it("drops the private view immediately on logout", async () => {
  fetchMock.mockResolvedValueOnce(reply({items:[item],copies:[]}));
  render(<MemoryRouter><SavedPage /></MemoryRouter>);
  await screen.findByDisplayValue("My plan");
  act(() => useAuthStore.getState().logout());
  await waitFor(() => expect(screen.queryByDisplayValue("My plan")).toBeNull());
});

it("offers copy edits only for references and excludes structured Guide conversion", async () => {
  const guide = {...item,title:"Trip",category:"guides",collectionId:"guide",revision:3};
  const copy = {draftId:"copy",title:"Draft",revision:3,entries:[
    {id:"local",local:true,title:"Own tip",localNote:null},
    {id:"reference",title:"Reference",localNote:null},
  ]};
  fetchMock.mockResolvedValueOnce(reply({items:[guide],copies:[copy]}));
  render(<MemoryRouter><SavedPage /></MemoryRouter>);
  await screen.findByText("Own tip");
  expect(screen.getAllByText("Remove entry")).toHaveLength(1);
  expect(screen.queryByText("Make a copy")).toBeNull();
});

it("resumes an exact selection only after explicit confirmation", async () => {
  fetchMock.mockResolvedValueOnce(reply({items:[],copies:[]}))
    .mockResolvedValueOnce(reply({})).mockResolvedValueOnce(reply({items:[item],copies:[]}));
  render(<MemoryRouter initialEntries={[{pathname:"/recommendations/saved",state:{save:"recommendation.tip.list.dish"}}]}><SavedPage /></MemoryRouter>);
  await screen.findByText(/nothing saved/i);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  click("Confirm save");
  await screen.findByDisplayValue("My plan");
  expect(fetchMock.mock.calls[1][0]).toBe("/api/explorers/v1/viewer/saved/tip");
  expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({kind:"recommendation",collectionId:"list",dishId:"dish"});
});

it("returns a public Guide save to an explicit confirmation and Cancel sends no write",async()=>{
 fetchMock.mockResolvedValueOnce(reply({items:[],copies:[]}));
 render(<MemoryRouter initialEntries={[{pathname:"/recommendations/saved",state:{save:"collection.guide-original.."}}]}><SavedPage/></MemoryRouter>);
 await screen.findByText(/nothing saved/i);
 expect(screen.getByText(/you selected before signing in/i)).toBeVisible();
 expect(fetchMock).toHaveBeenCalledTimes(1);
 click("Cancel");
 expect(fetchMock).toHaveBeenCalledTimes(1);
});

it("rechecks the original Guide on confirm and surfaces revoked access without retrying another target",async()=>{
 fetchMock.mockResolvedValueOnce(reply({items:[],copies:[]})).mockResolvedValueOnce(new Response("{}",{status:410}));
 render(<MemoryRouter initialEntries={[{pathname:"/recommendations/saved",state:{save:"collection.guide-original.."}}]}><SavedPage/></MemoryRouter>);
 await screen.findByText(/nothing saved/i);
 click("Confirm save");
 expect(await screen.findByText("This selection is unavailable.")).toBeVisible();
 expect(fetchMock.mock.calls[1][0]).toBe("/api/explorers/v1/viewer/saved/guide-original");
 expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({kind:"collection"});
 expect(fetchMock).toHaveBeenCalledTimes(2);
});

it("removes only the chosen source path", async () => {
  const source = {recommendationId:"tip",collectionId:"selected",author:"Maya",dishes:[]};
  fetchMock.mockResolvedValueOnce(reply({items:[{...item,sources:[source]}],copies:[]}))
    .mockResolvedValueOnce(reply({})).mockResolvedValueOnce(reply({items:[item],copies:[]}));
  render(<MemoryRouter><SavedPage /></MemoryRouter>);
  await screen.findByText("Maya");
  click("Remove tip");
  await waitFor(() => expect(screen.queryByText("Maya")).toBeNull());
  expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({recommendationId:"tip",collectionId:"selected"});
  expect(await screen.findByDisplayValue("My plan")).toBeVisible();
});

it("opens Saved from the visitor menu and never offers publisher-only copies to viewers", async () => {
  fetchMock.mockResolvedValueOnce(reply({items:[{...item,category:"books",collectionId:"shelf",title:"Reading",revision:1}],copies:[]}));
  const client = new ApolloClient({cache:new InMemoryCache(),link:ApolloLink.empty()});
  render(<ApolloProvider client={client}><MemoryRouter><VisitorMenu /><SavedPage /></MemoryRouter></ApolloProvider>);
  await screen.findByText("Reading");
  click("Your account");
  expect(screen.getByRole("link",{name:"Saved"})).toHaveAttribute("href","/recommendations/saved");
  expect(screen.queryByText("Make a copy")).toBeNull();
});

it("keeps edits while rechecking access on focus and clears drafts across sessions", async () => {
  fetchMock.mockImplementation(async () => reply({items:[item],copies:[]}));
  render(<MemoryRouter><SavedPage /></MemoryRouter>);
  fireEvent.change(await screen.findByLabelText("Private note"),{target:{value:"Unfinished"}});
  fireEvent.focus(window);
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  expect(await screen.findByLabelText("Private note")).toHaveValue("Unfinished");
  act(() => useAuthStore.setState(state => ({generation:state.generation+1})));
  expect(await screen.findByLabelText("Private note")).toHaveValue("My plan");
});
