import type {MouseEventHandler} from "react";
import {useTranslation} from "react-i18next";
import type {Guide} from "../types";
import {isDisplayableNumber,toDisplayNumber} from "../../../utils/rating";
import {publicJourneyDuration} from "../../shared/publicJourneyCoverMetadata";
import {PublicJourneyListingCard} from "../../shared/PublicJourneyListingCard";
import {publicGuidePlaceDetails,publicGuidePlaceNames} from "../utils/publicGuidePlaces";

type Props={
  guide:Guide;
  to:string;
  fromGuideListing:string;
  onClick:MouseEventHandler<HTMLAnchorElement>;
};

export default function PublicGuideCard({guide,to,fromGuideListing,onClick}:Props){
  const {t}=useTranslation();
  const details=publicGuidePlaceDetails(guide.Place_Details);
  const themed=typeof guide.Guide_Type==="string"&&guide.Guide_Type.toLowerCase()==="theme";
  const label=themed?t("guides.themeLabel",{defaultValue:"Theme Guide"}):publicJourneyDuration(guide.Number_Of_Days);
  const rating=isDisplayableNumber(details?.Rating)?toDisplayNumber(details?.Rating):null;
  return <PublicJourneyListingCard id={"guide-listing-"+encodeURIComponent(guide.documentId)}
    kind="guide" to={to} state={{fromGuideListing}} onClick={onClick} title={guide.Title}
    coverUrl={guide.Guide_Media?.[0]?.url} label={label} rating={rating}
    destinations={publicGuidePlaceNames(details)}/>;
}
