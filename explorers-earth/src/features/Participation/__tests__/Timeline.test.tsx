import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import useAuthStore from "../../../store/store";
import Timeline from "../Timeline";

const id = "30bcfce7-8fb4-40a4-b40d-94ae39012bf9";
const alertsPath = "/api/explorers/v1/viewer/notifications";
const timelinePath = "/api/explorers/v1/viewer/timeline";
const fetchMock = vi.fn();
const date = {
  targetId: id, title: "Bali surf lesson", status: "requested", roles: ["attendee", "editor"],
  startsAt: "2035-01-10T06:00:00Z", endsAt: "2035-01-10T08:00:00Z", timeZone: "Asia/Makassar",
};
function reply(data: unknown, status = 200) {
  return Promise.resolve(new Response(JSON.stringify(data), { status }));
}

beforeEach(() => {
  vi.stubEnv("VITE_PHASE1_TIMELINE", "true");
  vi.stubGlobal("fetch", fetchMock);
  useAuthStore.setState({ status: "viewer", isAuthenticated: true, generation: 1 });
});

afterEach(() => {
  cleanup();
  fetchMock.mockReset();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("refreshes a viewer's existing entry after approval and reauthorizes meeting details", async () => {
  let status = "requested";
  fetchMock.mockImplementation((url: string) => {
    if (url.startsWith(alertsPath)) return reply({items: [], nextCursor: null});
    if (url.startsWith(timelinePath)) return reply({items: [{ ...date, status }], nextCursor: null});
    return reply({}, 404);
  });
  render(<MemoryRouter><Timeline /></MemoryRouter>);
  expect(await screen.findByText("Request pending")).toBeVisible();
  expect(screen.getByText("Editor")).toBeVisible();
  expect(screen.queryByRole("button", {name: "Meeting details"})).toBeNull();
  status = "confirmed";
  fireEvent(window, new Event("focus"));
  expect(await screen.findByText("You’re going")).toBeVisible();
  expect(screen.getAllByText(date.title)).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", {name: "Meeting details"}));
  expect(await screen.findByText("Meeting details are unavailable.")).toBeVisible();
});

it("shows an ended-early Trip while retaining confirmed attendee status",async()=>{
  fetchMock.mockImplementation((url:string)=>url.startsWith(alertsPath)
    ?reply({items:[],nextCursor:null})
    :reply({items:[{...date,title:"Bali departure",status:"confirmed",roles:["attendee"],tripId:id,endedEarly:true}],nextCursor:null}));
  render(<MemoryRouter><Timeline/></MemoryRouter>);
  expect(await screen.findByText("You’re going")).toBeVisible();
  expect(screen.getByText("Trip ended early; participation history is retained.")).toBeVisible();
});

it("shows redacted confirmed Trip history without an active commitment or meeting action",async()=>{
  fetchMock.mockImplementation((url:string)=>url.startsWith(alertsPath)
    ?reply({items:[],nextCursor:null})
    :reply({items:[{targetId:id,title:"Trip",status:"confirmed",roles:["attendee"],historicalTrip:true,endedEarly:true,
      startsAt:null,endsAt:null,timeZone:null}],nextCursor:null}));
  render(<MemoryRouter><Timeline/></MemoryRouter>);
  expect(await screen.findByRole("heading",{name:"Trip"})).toBeVisible();
  expect(screen.getByText("Previously confirmed")).toBeVisible();
  expect(screen.getByText("Trip ended early; participation history is retained.")).toBeVisible();
  expect(screen.queryByText("You’re going")).not.toBeInTheDocument();
  expect(screen.queryByRole("button",{name:"Meeting details"})).not.toBeInTheDocument();
});

it("marks only the notification read and rechecks the destination", async () => {
  const alert = { id, targetId: id, type: "approval", createdAt: date.startsAt, readAt: null };
  fetchMock.mockImplementation((url: string) => {
    if (url.endsWith("/read")) return reply({});
    if (url.startsWith(alertsPath)) return reply({ items: [alert], nextCursor: null });
    return reply({ items: [], nextCursor: null });
  });
  render(<MemoryRouter><Timeline /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: "Notifications" }));
  fireEvent.click(await screen.findByRole("link", { name: /Participation update/ }));
  expect(await screen.findByText("This date is unavailable.")).toBeVisible();
  expect(fetchMock.mock.calls.filter(([, args]) => args.method === "POST").map(([url]) => url))
    .toEqual([alertsPath + "/" + id + "/read"]);
  expect(fetchMock.mock.calls.some(([url]) => url === timelinePath + "?targetId=" + id)).toBe(true);
});

it("requests a focused Trip without pagination and shows its confirmed status",async()=>{
  fetchMock.mockImplementation((url:string)=>{
    if(url.startsWith(alertsPath))return reply({items:[],nextCursor:null});
    if(url!==timelinePath+"?targetId="+id)return reply({},422);
    return reply({items:[{...date,title:"Bali departure",status:"confirmed",roles:["attendee"]}],nextCursor:null});
  });
  render(<MemoryRouter initialEntries={["/timeline?target="+id]}><Timeline/></MemoryRouter>);
  expect(await screen.findByRole("heading",{name:"Bali departure"})).toBeVisible();
  expect(screen.getByText("You’re going")).toBeVisible();
  expect(screen.queryByRole("button",{name:"Load more"})).not.toBeInTheDocument();
});

it("immediately clears previously authorized dates and alerts on account change", async () => {
  let first = true;
  fetchMock.mockImplementation((url: string) => {
    if (!first) return new Promise(() => {});
    if (url.startsWith(alertsPath)) return reply({items: [], nextCursor: null});
    return reply({items: [date], nextCursor: null});
  });
  render(<MemoryRouter><Timeline /></MemoryRouter>);
  expect(await screen.findByText(date.title)).toBeVisible();
  first = false;
  act(() => useAuthStore.setState({ generation: 2 }));
  expect(screen.queryByText(date.title)).toBeNull();
});

it("keeps invitation details safe and loads older entries using the server cursor", async () => {
  fetchMock.mockImplementation((url: string) => {
    if (url.startsWith(alertsPath)) return reply({ items: [], nextCursor: null });
    if (url.includes("cursor=")) return reply({
      items: [{ ...date, targetId: "adcfe830-a9ff-482a-876d-36eac7147c23", title: "Winter outing", status: "cancelled" }],
      nextCursor: null,
    });
    return reply({ items: [{ ...date, status: "invited", roles: ["invitee"], startsAt: null, endsAt: null }],
      nextCursor: "page token" });
  });
  render(<MemoryRouter><Timeline /></MemoryRouter>);
  expect(await screen.findByText("Open the invitation in your email to respond.")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Meeting details" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Load more" }));
  expect(await screen.findByText("Winter outing")).toBeVisible();
  expect(screen.getByText("Cancelled")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
  expect(fetchMock.mock.calls.some(([url]) => url.includes("cursor=page%20token"))).toBe(true);
});
