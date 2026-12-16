import {z} from "zod";

export const qualificationScale=[10000,100000,1000000] as const;
const scenario=z.enum(["scale","race","fault","parity"]);
const sample=z.strictObject({
  label:z.enum(["cold","warm"]),
  operation:z.string().regex(/^[a-z0-9-]{1,60}$/),
  count:z.int().positive(),
  p95Ms:z.number().nonnegative(),
});
const reportSchema=z.strictObject({
  scenario,seed:z.int().nonnegative(),recordedAt:z.iso.datetime(),
  replicas:z.array(z.string().min(1)).min(2),
  rows:z.int().positive(),
  samples:z.array(sample).min(1),
  permissionMismatches:z.int().nonnegative(),
  seatMismatches:z.int().nonnegative(),
  unreportedRetries:z.int().nonnegative(),
  timedOutChecks:z.int().nonnegative(),
  commit:z.string().regex(/^[a-f0-9]{40}$/),
});

export function evaluateQualification(report:unknown,limits:{now:number;maxAgeMs:number;p95Ms:number;commit:string}){
  const result=reportSchema.safeParse(report);
  if(!result.success)return {pass:false,failures:["Incomplete or invalid qualification report"]};
  const value=result.data;
  const failures:string[]=[];
  const age=limits.now-Date.parse(value.recordedAt);
  if(age<0||age>limits.maxAgeMs||value.commit!==limits.commit) failures.push("Stale qualification report");
  if(new Set(value.replicas).size<2) failures.push("Two independent processes are required");
  if(value.scenario==="scale"&&!qualificationScale.some(size=>size===value.rows)) failures.push("Unsupported scale");
  if(value.permissionMismatches||value.seatMismatches) failures.push("Permission or seat mismatch");
  if(value.unreportedRetries||value.timedOutChecks) failures.push("Incomplete execution evidence");
  if(value.samples.some(sample=>sample.p95Ms>limits.p95Ms))failures.push("Latency exceeded the supplied target");
  return {pass:failures.length===0,failures};
}
