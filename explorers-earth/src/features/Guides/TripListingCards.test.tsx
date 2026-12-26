import userEvent from "@testing-library/user-event";
import {render,screen,within} from "@testing-library/react";
import {MemoryRouter} from "react-router-dom";
import {expect,it} from "vitest";
import TripListingCards,{type OwnedTripCard} from "./TripListingCards";

it("shows separate Trip topics and highlights only eligible upcoming public Trips",async()=>{
  const items:OwnedTripCard[]=[
    {tripId:"one",title:"Ubud visit",destinationLabels:["Ubud"],startDate:"2099-07-08",endDate:"2099-07-09",published:true,publiclyVisible:true,audience:"public"},
    {tripId:"two",title:"Bali draft",destinationLabels:["Amed"],startDate:"2099-07-01",endDate:"2099-07-01",published:false,audience:"private"},
    {tripId:"hidden",title:"Hidden Ubud",destinationLabels:["Ubud"],startDate:"2099-07-01",endDate:"2099-07-01",published:true,publiclyVisible:false,audience:"public"},
    {tripId:"three",title:"Canceled Ubud",destinationLabels:["Ubud"],startDate:"2099-07-01",endDate:"2099-07-01",published:true,publiclyVisible:true,audience:"public",cancelled:true},
  ];
  render(<MemoryRouter><TripListingCards items={items} loading={false} error={false} onRetry={()=>{}}/></MemoryRouter>);
  const hero=within(screen.getByRole("region",{name:"Trip Top Picks"}));
  expect(hero.getByRole("heading",{name:"Ubud visit"})).toBeVisible();
  expect(hero.queryByText("Bali draft")).not.toBeInTheDocument();
  expect(hero.queryByText("Canceled Ubud")).not.toBeInTheDocument();
  expect(hero.queryByText("Hidden Ubud")).not.toBeInTheDocument();
  expect(screen.getByRole("link",{name:"Hidden Ubud"}).parentElement).toHaveTextContent("Hidden");
  await userEvent.click(within(screen.getByRole("region",{name:"Topics"})).getByRole("button",{name:"Amed"}));
  expect(hero.getByText("No upcoming public Trips")).toBeVisible();
  expect(screen.getByRole("link",{name:"Bali draft"})).toHaveAttribute("href","/recommendations/guides/trips/two");
  expect(screen.queryByRole("link",{name:"Ubud visit"})).not.toBeInTheDocument();
});
