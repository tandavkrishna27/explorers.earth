import {fireEvent,render,screen} from "@testing-library/react";
import {MemoryRouter} from "react-router-dom";
import {describe,expect,it,vi} from "vitest";
import {GuideTripDashboardActions} from "./GuideTripDashboardActions";

describe("Guide and Trip dashboard action row",()=>{
  it("keeps visibility and both creation actions available on either tab",()=>{
    const onNewGuide=vi.fn(),onVisibility=vi.fn();
    render(<MemoryRouter><GuideTripDashboardActions active="trips" visibility="hidden" busy={false}
      onNewGuide={onNewGuide} onVisibility={onVisibility}/></MemoryRouter>);
    expect(screen.getByRole("navigation",{name:"Guides and Trips"})).toHaveClass("justify-center");
    expect(screen.getByRole("button",{name:"New Guide"})).toHaveClass("text-dashboard");
    expect(screen.getByRole("link",{name:"Guides"})).toHaveAttribute("href","/recommendations/guides");
    expect(screen.getByRole("link",{name:"Trips"})).toHaveAttribute("aria-current","page");
    expect(screen.getByRole("link",{name:"Create Trip"})).toHaveAttribute("href","/recommendations/guides/trips?new=1");
    fireEvent.click(screen.getByRole("button",{name:"New Guide"}));
    expect(onNewGuide).toHaveBeenCalledOnce();
    fireEvent.click(document.querySelector('[data-kind="category"][data-value="hidden"]')!);
    fireEvent.click(screen.getAllByRole("menuitemradio").find(item=>item.getAttribute("aria-checked")==="false")!);
    expect(onVisibility).toHaveBeenCalledWith("public");
  });
});
