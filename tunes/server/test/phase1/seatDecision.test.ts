import {expect,it} from "vitest";
import {randomUUID} from "node:crypto";
import {seatDecision} from "../../../shared/phase1/attendance";
import {commandErrors} from "../../../shared/phase1/command";

const versions={expectedScheduleRevision:1,expectedAccessRevision:2};
it("never lets clients supply login, acceptance proof or a subject for self-service",()=>{
  expect(commandErrors.FULL[0]).toBe(409);
  for(const action of ["join","request","withdraw"]){
    expect(seatDecision.safeParse({action,...versions}).success).toBe(true);
    for(const forged of [{rosterSubjectId:randomUUID()},{userId:"foreign"},{action:"accept"},{expectedAccessRevision:0}]){
      expect(seatDecision.safeParse({action,...versions,...forged}).success).toBe(false);
    }
  }
});
it("requires an opaque subject and observed state on each owner decision",()=>{
  for(const action of ["approve","decline","remove"]){
    const input={...versions,action,rosterSubjectId:randomUUID(),expectedParticipationRevision:1};
    expect(seatDecision.safeParse(input).success).toBe(true);
    for(const invalid of [{rosterSubjectId:undefined},{expectedParticipationRevision:undefined},{expectedParticipationRevision:-1}]){
      expect(seatDecision.safeParse({...input,...invalid}).success).toBe(false);
    }
  }
});
