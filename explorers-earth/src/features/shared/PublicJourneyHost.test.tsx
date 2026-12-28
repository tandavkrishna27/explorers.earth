import {fireEvent,render,screen,within} from "@testing-library/react";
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

  it("renders three overlapping authorized profiles and lets keyboard users browse the full list",()=>{
    const avatarMediaId="00000000-0000-4000-8000-000000000001";
    const hosts=[
      {handle:"maya",displayName:"Maya Rivera",avatarMediaId},
      {handle:"alex",displayName:"Alex Wong",avatarMediaId:null},
      {handle:"nina",displayName:"Nina Patel",avatarMediaId:null},
      {handle:"jo",displayName:"Jo Adebayo",avatarMediaId:null},
    ];
    render(<MemoryRouter><PublicJourneyHost handle="unused" hosts={hosts}/></MemoryRouter>);
    const owner=screen.getByRole("link",{name:"Hosted by @maya"});
    expect(owner).toHaveAccessibleDescription("Maya Rivera");
    expect(owner).toHaveClass("min-h-11","min-w-11","bg-transparent");
    expect(owner.querySelector("[data-journey-host-avatar]")).toHaveClass("size-9","rounded-full","overflow-hidden");
    const image=owner.querySelector("img")!;
    expect(image).toHaveAttribute("src",`/api/explorers/v1/media/${avatarMediaId}/content`);
    fireEvent.error(image);
    expect(owner.querySelector("img")).toBeNull();
    expect(owner).toHaveTextContent("MA");
    expect(screen.getAllByRole("link")).toHaveLength(3);
    expect(screen.getByRole("link",{name:"Alex Wong (@alex)"})).toHaveClass("-ml-4");
    expect(screen.queryByRole("link",{name:"Jo Adebayo"})).not.toBeInTheDocument();
    const overflow=screen.getByRole("button",{name:"Show all 4 hosts"});
    expect(overflow).toHaveTextContent("+1");
    expect(overflow).toHaveAttribute("aria-expanded","false");
    overflow.focus();
    fireEvent.click(overflow);
    const list=screen.getByRole("list",{name:"All credited hosts"});
    const disclosed=within(list).getByRole("link",{name:"Jo Adebayo"});
    expect(disclosed).toHaveAttribute("href","/jo");
    expect(within(list).getAllByRole("link")).toHaveLength(4);
    disclosed.focus();
    fireEvent.keyDown(disclosed,{key:"Escape"});
    expect(overflow).toHaveFocus();
    expect(overflow).toHaveAttribute("aria-expanded","false");
    expect(screen.queryByRole("list",{name:"All credited hosts"})).not.toBeInTheDocument();
  });

  it("does not use the legacy handle when the current projection explicitly excludes every profile",()=>{
    render(<MemoryRouter><PublicJourneyHost handle="private-host" hosts={[]}/></MemoryRouter>);
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });
});
