import {render,screen} from "@testing-library/react";
import {MemoryRouter} from "react-router-dom";
import {describe,expect,it} from "vitest";
import {PublicJourneyHost} from "./PublicJourneyHost";

describe("PublicJourneyHost",()=>{
  it("shows only the credited handle and exposes a keyboard-focusable profile link",()=>{
    render(<MemoryRouter><PublicJourneyHost handle="maya-explorer"/></MemoryRouter>);
    const link=screen.getByRole("link",{name:"Hosted by @maya-explorer"});
    expect(link).toHaveAttribute("href","/maya-explorer");
    expect(link).toHaveClass("focus-visible:outline");
    expect(link.querySelector("[aria-hidden=true]")).toHaveTextContent("MA");
  });
});
