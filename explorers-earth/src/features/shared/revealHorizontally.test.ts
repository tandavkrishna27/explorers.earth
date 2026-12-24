import {describe,expect,it,vi} from "vitest";
import {revealHorizontally} from "./revealHorizontally";

describe("revealHorizontally",()=>{
  it("scrolls only the rail enough to reveal a selected item beyond its right edge",()=>{
    const rail=document.createElement("div"),item=document.createElement("button");
    rail.scrollLeft=0;
    vi.spyOn(rail,"getBoundingClientRect").mockReturnValue({left:10,right:110,top:50,bottom:80,width:100,height:30,x:10,y:50,toJSON(){}});
    vi.spyOn(item,"getBoundingClientRect").mockReturnValue({left:90,right:140,top:55,bottom:75,width:50,height:20,x:90,y:55,toJSON(){}});
    revealHorizontally(rail,item);
    expect(rail.scrollLeft).toBe(30);
  });
  it("does not move a fully visible or vertically positioned item",()=>{
    const rail=document.createElement("div"),item=document.createElement("button");
    rail.scrollLeft=4;
    vi.spyOn(rail,"getBoundingClientRect").mockReturnValue({left:0,right:100,top:50,bottom:80,width:100,height:30,x:0,y:50,toJSON(){}});
    vi.spyOn(item,"getBoundingClientRect").mockReturnValue({left:20,right:70,top:500,bottom:520,width:50,height:20,x:20,y:500,toJSON(){}});
    revealHorizontally(rail,item);
    expect(rail.scrollLeft).toBe(4);
  });
});
