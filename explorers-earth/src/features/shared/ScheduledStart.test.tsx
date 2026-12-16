import {fireEvent,render,screen} from "@testing-library/react";
import {expect,it,vi} from "vitest";
import {ScheduledStart} from "./ScheduledStart";

vi.mock("react-i18next",()=>({useTranslation:()=>({t:(_key:string,fallback:string)=>fallback,i18n:{language:"en-US"}})}));
const instant="2030-01-09T22:00:00Z";

it("renders the organizer date before the previous-day viewer conversion",()=>{
  const {container}=render(<ScheduledStart instant={instant} eventZone="Asia/Makassar" offset="+08:00" getViewerZone={()=>"America/Los_Angeles"}/>);
  const times=Array.from(container.querySelectorAll("time"));
  expect(times.map(node=>node.dateTime)).toEqual([instant,instant]);
  expect(times[0].textContent).toMatch(/Jan 10.*6:00/);
  expect(times[1].textContent).toMatch(/Jan 9.*2:00/);
  expect(screen.getByText(/Your time/)).toBeVisible();
});

it.each([()=>undefined,()=>"Asia/Makassar",()=>"Invalid/Zone"])("uses only organizer time when conversion does not apply",getter=>{
  const {container}=render(<ScheduledStart instant={instant} eventZone="Asia/Makassar" getViewerZone={getter}/>);
  expect(container.querySelectorAll("time")).toHaveLength(1);
  expect(screen.queryByText(/Your time/)).toBeNull();
});


it("updates viewer time after returning to the page while keeping the event time",()=>{
  let zone="Asia/Makassar";
  const {container}=render(<ScheduledStart instant={instant} eventZone="Asia/Makassar" getViewerZone={()=>zone}/>);
  const organizer=container.querySelector("time")?.textContent;
  expect(screen.queryByText(/Your time/)).toBeNull();

  zone="America/Los_Angeles";
  fireEvent(window,new Event("pageshow"));
  const [eventTime,viewerTime]=Array.from(container.querySelectorAll("time"));
  expect(eventTime.textContent).toBe(organizer);
  expect(eventTime.dateTime).toBe(instant);
  expect(viewerTime.textContent).toMatch(/Jan 9.*2:00/);

  zone="Invalid/Zone";
  fireEvent.focus(window);
  expect(container.querySelectorAll("time")).toHaveLength(1);
  expect(container.querySelector("time")?.textContent).toBe(organizer);
});
