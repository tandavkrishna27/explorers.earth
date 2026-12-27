import userEvent from "@testing-library/user-event";
import {render,screen,waitFor,within} from "@testing-library/react";
import {I18nextProvider} from "react-i18next";
import {MemoryRouter} from "react-router-dom";
import {beforeEach,expect,it,vi} from "vitest";
import {englishI18n} from "../../test/englishI18n";
import {request} from "../Phase1/shareEntry";
import TripListingCards,{type OwnedTripCard} from "./TripListingCards";

vi.mock("../Phase1/shareEntry",()=>({request:vi.fn()}));
vi.mock("../shared/samples/useSampleCommands",()=>({refreshOwnerCaches:vi.fn(async()=>{})}));
beforeEach(()=>vi.mocked(request).mockReset());

const publishedTrip={tripId:"one",title:"Ubud visit",destinationLabels:["Ubud"],startDate:"2099-07-08",endDate:"2099-07-09",
  published:true,publiclyVisible:true,audience:"public"} satisfies OwnedTripCard;
const draftTrip={tripId:"two",title:"Bali draft",destinationLabels:["Amed"],startDate:"2099-07-01",endDate:"2099-07-01",
  published:false,audience:"private"} satisfies OwnedTripCard;

function mount(items:OwnedTripCard[],onRetry=vi.fn()){
  return render(<I18nextProvider i18n={englishI18n}><MemoryRouter>
    <TripListingCards items={items} loading={false} error={false} onRetry={onRetry}/>
  </MemoryRouter></I18nextProvider>);
}

it("shows all Trips across destinations and highlights only eligible upcoming public Trips",()=>{
  mount([publishedTrip,draftTrip,{...publishedTrip,tripId:"hidden",title:"Hidden Ubud",publiclyVisible:false},
    {...publishedTrip,tripId:"cancelled",title:"Cancelled Ubud",cancelled:true}]);
  const hero=within(screen.getByRole("region",{name:"Trip Top Picks"}));
  expect(hero.getByRole("heading",{name:"Ubud visit"})).toBeVisible();
  expect(hero.queryByText("Bali draft")).not.toBeInTheDocument();
  expect(hero.queryByText("Cancelled Ubud")).not.toBeInTheDocument();
  expect(hero.queryByText("Hidden Ubud")).not.toBeInTheDocument();
  expect(screen.queryByRole("region",{name:"Topics"})).not.toBeInTheDocument();
  const cards=within(screen.getByLabelText("Your Trips"));
  expect(cards.getByRole("link",{name:"Bali draft"})).toHaveAttribute("href","/recommendations/guides/trips/two");
  expect(cards.getByRole("link",{name:"Ubud visit"})).toBeVisible();
  expect(cards.getByText("Amed",{exact:true})).toBeVisible();
  const ubudCard=cards.getByRole("link",{name:"Ubud visit"}).closest("article")!;
  expect(within(ubudCard).getByText("2099-07-08 – 2099-07-09")).toBeVisible();
});

it("opens the shared visibility confirmation from the switch and uses the freshly fetched revision",async()=>{
  const mock=vi.mocked(request);
  mock.mockResolvedValueOnce({targetId:"target-one"}).mockResolvedValueOnce({
    targetId:"target-one",accessRevision:12,audience:"public",published:true,owner:true,
  }).mockResolvedValueOnce({targetId:"target-one"}).mockResolvedValueOnce({
    targetId:"target-one",accessRevision:14,audience:"public",published:true,owner:true,
  }).mockResolvedValueOnce({});
  const refresh=vi.fn();
  mount([publishedTrip],refresh);
  const user=userEvent.setup();
  const control=screen.getByRole("switch",{name:"Published: Ubud visit"});

  await user.click(control);
  const dialog=within(await screen.findByRole("dialog",{name:"Trip visibility"}));
  expect(dialog.getByRole("combobox",{name:"Audience"})).toHaveValue("private");
  expect(dialog.getByText(/revokes existing links, pending invitations and access grants/)).toBeVisible();
  await user.click(dialog.getByRole("button",{name:"Cancel"}));
  expect(control).toHaveFocus();
  expect(control).toBeChecked();
  expect(mock.mock.calls).toEqual([["trips/one/plan"],["trips/targets/target-one"]]);

  await user.click(control);
  const confirmation=within(await screen.findByRole("dialog",{name:"Trip visibility"}));
  await user.click(confirmation.getByRole("button",{name:"Save visibility"}));
  await waitFor(()=>expect(refresh).toHaveBeenCalledOnce());
  expect(mock).toHaveBeenLastCalledWith("targets/target-one/access",{
    expectedRevision:14,audience:"private",published:false,
  },undefined,"PATCH");
  expect(control).toHaveFocus();
});

it("offers visibility through the menu on an active Trip and keeps archived controls read only",async()=>{
  const mock=vi.mocked(request);
  mock.mockResolvedValueOnce({targetId:"target-two"}).mockResolvedValueOnce({
    targetId:"target-two",accessRevision:1,audience:"private",published:false,owner:true,
  });
  mount([draftTrip,{...publishedTrip,tripId:"archived",title:"Archived Bali",archived:true}]);
  const user=userEvent.setup();
  const archivedMenu=screen.getByRole("button",{name:"More actions for Archived Bali"});
  await user.click(archivedMenu);
  expect(screen.queryByRole("menuitem",{name:"Change visibility"})).not.toBeInTheDocument();
  expect(screen.queryByRole("switch",{name:"Published: Archived Bali"})).not.toBeInTheDocument();
  await user.keyboard("{Escape}");

  const menu=screen.getByRole("button",{name:"More actions for Bali draft"});
  await user.click(menu);
  await user.click(screen.getByRole("menuitem",{name:"Change visibility"}));
  const dialog=within(await screen.findByRole("dialog",{name:"Trip visibility"}));
  expect(dialog.getByRole("button",{name:"Save visibility"})).toBeDisabled();
  await user.click(dialog.getByRole("button",{name:"Cancel"}));
  expect(menu).toHaveFocus();
});
