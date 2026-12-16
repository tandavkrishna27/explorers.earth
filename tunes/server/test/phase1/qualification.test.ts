import {expect,it} from "vitest";
import {evaluateQualification} from "../../../scripts/phase1-qualification-report";
const commit="a".repeat(40);
const recordedAt="2030-01-01T00:00:00Z";
const limits={now:Date.parse(recordedAt),maxAgeMs:3600000,p95Ms:750,commit};
const report={
  scenario:"scale",recordedAt,replicas:["first","second"],rows:10000,commit,seed:42,
  permissionMismatches:0,seatMismatches:0,unreportedRetries:0,timedOutChecks:0,
  samples:[{label:"warm",operation:"explore-search",count:100,p95Ms:200}],
};
it("requires fresh, attributable evidence for independent processes",()=>{
  expect(evaluateQualification(report,limits).pass).toBe(true);
  for(const patch of [{permissionMismatches:1},{seatMismatches:1},{rows:100},{replicas:["first","first"]},
    {unreportedRetries:1},{samples:[]},{commit:"b".repeat(40)},{recordedAt:"2029-12-31T00:00:00Z"}])
    expect(evaluateQualification({...report,...patch},limits).pass).toBe(false);
});
