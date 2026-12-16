import {fireEvent,render,screen,waitFor} from "@testing-library/react";
import {MemoryRouter} from "react-router-dom";
import {expect,it,vi} from "vitest";
import ExplorePage from "./ExplorePage";

const {call}=vi.hoisted(()=>({call:vi.fn()}));
vi.mock("../Phase1/shareEntry",()=>({request:call}));
vi.mock("react-i18next",()=>({useTranslation:()=>({t:(_key:string,fallback:string)=>fallback})}));

it("submits a search, keeps its category and switches between items and lists",async()=>{
  call.mockResolvedValue({list:{total:0,items:[]}});
  render(<MemoryRouter><ExplorePage/></MemoryRouter>);
  await waitFor(()=>expect(call).toHaveBeenCalledTimes(1));
  fireEvent.change(screen.getByRole("searchbox",{name:"Search recommendations"}),{target:{value:"Hobbit"}});
  expect(call).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button",{name:"Search",exact:true}));
  fireEvent.click(screen.getByRole("button",{name:"books",exact:true}));
  fireEvent.click(screen.getByRole("button",{name:"Lists",exact:true}));
  await waitFor(()=>expect(call).toHaveBeenLastCalledWith("public/explore?mode=lists&query=Hobbit&categories=books&sort=relevant"));
  expect(await screen.findByText("No recommendations match these filters.")).toBeVisible();
});
