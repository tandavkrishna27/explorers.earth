import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import PublicGuideCard from "../PublicGuideCard";
import type {Guide} from "../../types";

const guide = (override: Partial<Guide> = {}):Guide =>
  ({ documentId: "g1", Title: "Weekend", Number_Of_Days: 2, Guide_Type: "Itinerary", ...override });
const card = (value: Guide) => render(<MemoryRouter>
  <PublicGuideCard guide={value} to="/maya/guides/weekend" fromGuideListing="/maya/guides" onClick={()=>{}}/>
</MemoryRouter>);

describe("PublicGuideCard rating", () => {
  it("shows no rating when the guide has none", () => {
    const { container } = card(guide());
    expect(container.textContent).not.toContain("★");
    expect(container.textContent).toContain("2 Days");
  });

  it("shows the real rating when there is one", () => {
    const { container } = card(guide({Place_Details:{Rating:4.2}}));
    expect(container.textContent).toContain("★ 4.2");
  });

  it("opens a collection Guide as a single link and keeps its layout when a photo fails",()=>{
    card(guide({Guide_Type:"Theme",Number_Of_Days:2,Guide_Media:[{url:"/removed.jpg"}],
      Place_Details:JSON.stringify({isMultiCity:true,starting:{Place_Name:"Ubud"},
        intermediateCities:[{Place_Name:"Sidemen"}],ending:{Place_Name:"Amed"}})}));
    const link=screen.getByRole("link",{name:/Weekend/});
    expect(link).toHaveAttribute("href","/maya/guides/weekend");
    expect(link).not.toHaveTextContent(/\b(Theme|Collection)\b/i);
    expect(link).toHaveTextContent("Ubud → Sidemen → Amed");
    expect(link).not.toHaveTextContent(/\b\d+ days\b/i);
    const image=link.querySelector("img")!;
    const cover=image.parentElement!;
    fireEvent.error(image);
    expect(link.querySelector("img")).toBeNull();
    expect(cover).toHaveClass("aspect-video");
  });
});
