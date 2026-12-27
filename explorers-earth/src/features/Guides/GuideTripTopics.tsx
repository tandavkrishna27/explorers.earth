import Button from "../../components/ui/Button";

export function GuideTripTopics({topics,selected,onSelect}:{topics:string[];selected:string;onSelect:(label:string)=>void}){
  if(topics.length===0)return null;
  return <section aria-label="Topics" className="grid gap-1">
    <h2 className="text-sm font-semibold text-dashboard">Topics</h2>
    <div className="flex gap-2 overflow-x-auto py-1 scrollbar-hide">
      {["",...topics].map(topic=><span key={topic} className="shrink-0">
        <Button btnText={topic||"All topics"} type="button" variant={topic===selected?"tagSelected":"tag"}
          aria-pressed={topic===selected} onClickHandler={()=>onSelect(topic)} size="xsmall"/>
      </span>)}
    </div>
  </section>;
}
