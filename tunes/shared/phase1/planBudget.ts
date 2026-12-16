import {minorUnitsOf} from "../currency";

type VisibleCost={amount:string|null;currency:string|null};

function minorAmount(value:string,digits:number){
  if(!/^(?:0|[1-9][0-9]{0,11})([.][0-9]{1,3})?$/.test(value)) throw new RangeError("Invalid Guide expense");
  const [whole,fraction=""]=value.split(".");
  if(fraction.length>digits) throw new RangeError("Invalid currency precision");
  return BigInt(whole+fraction.padEnd(digits,"0"));
}

/** The caller supplies only costs visible in the authorized Guide projection. */
export function sumCosts(entries:Iterable<VisibleCost>):Record<string,string>{
  const sums=new Map<string,bigint>();
  for(const {amount,currency} of entries){
    if(amount===null&&currency===null) continue;
    const digits=currency===null?undefined:minorUnitsOf(currency);
    if(amount===null||currency===null||digits===undefined) throw new RangeError("Invalid currency");
    sums.set(currency,(sums.get(currency)??0n)+minorAmount(amount,digits));
  }
  return Object.fromEntries([...sums].map(([currency,total])=>{
    const digits=minorUnitsOf(currency)!;
    const value=total.toString().padStart(digits+1,"0");
    return [currency,digits?value.slice(0,-digits)+"."+value.slice(-digits):value];
  }));
}
