import {fireEvent,render,screen,waitFor} from "@testing-library/react";
import {it,expect,vi} from "vitest";
import ImageUpload from "../../features/Profile/components/ImageUpload";
import crop from "../../utils/getCroppedImage";
import {toast} from "sonner";

vi.mock("react-i18next",()=>({useTranslation:()=>({t:(key:string)=>key})}));
vi.mock("sonner",()=>({toast:{error:vi.fn()}}));
vi.mock("../../utils/getCroppedImage",()=>({default:vi.fn()}));
vi.mock("react-easy-crop",()=>({default:({onCropComplete}:any)=>
  <button onClick={()=>onCropComplete({}, {x:0,y:0,width:1,height:1})}>Select crop</button>}));
it("checks the final crop against the displayed limit and ignores repeat submits",async()=>{
  const upload=vi.fn();
  const {container}=render(<ImageUpload onFileUpload={upload} cropType="profileCrop"/>);
  const image=(size:number)=>new File([new Uint8Array(size)],"test.jpg",{type:"image/jpeg"});
  const input=container.querySelector("input")!;
  fireEvent.change(input,{target:{files:[image(64)]}});
  fireEvent.click(await screen.findByText("Select crop"));
  expect(screen.getByText(/5 MB/)).toBeTruthy();
  const confirm=screen.getByText("dashboard.profile.common.confirm");
  vi.mocked(crop).mockResolvedValueOnce(image(5*1024*1024+1));
  fireEvent.click(confirm);
  await waitFor(()=>expect(toast.error).toHaveBeenCalled());
  expect(upload).not.toHaveBeenCalled();
  vi.mocked(crop).mockResolvedValueOnce(image(128));
  fireEvent.click(confirm);
  fireEvent.click(confirm);
  await waitFor(()=>expect(upload).toHaveBeenCalledTimes(1));
  expect(crop).toHaveBeenCalledTimes(2);
});
