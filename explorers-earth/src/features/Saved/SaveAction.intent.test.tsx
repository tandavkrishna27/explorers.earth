import {fireEvent,render,screen} from "@testing-library/react";
import {MemoryRouter} from "react-router-dom";
import {afterEach,expect,it,vi} from "vitest";
import useAuthStore from "../../store/store";
const {startGoogleSignIn}=vi.hoisted(()=>({startGoogleSignIn:vi.fn(async()=>{})}));
vi.mock("../../lib/authClient",()=>({authClient:{startGoogleSignIn}}));
import {SaveAction} from "./SaveAction";
afterEach(()=>vi.clearAllMocks());

it("retains the exact public Guide and defers the save until the Saved-page confirmation",async()=>{
 vi.stubEnv("VITE_PHASE1_SAVED","true");
 useAuthStore.setState({status:"viewer",isAuthenticated:false});
 render(<MemoryRouter><SaveAction kind="collection" id="guide-original" label="Save Guide"/></MemoryRouter>);
 fireEvent.click(screen.getByRole("button",{name:"Save Guide"}));
 await vi.waitFor(()=>expect(startGoogleSignIn).toHaveBeenCalledWith(false,{route:"/recommendations/saved",action:"save",target:"collection.guide-original.."}));
 expect(screen.queryByText("View saved")).toBeNull();
 vi.unstubAllEnvs();
});
