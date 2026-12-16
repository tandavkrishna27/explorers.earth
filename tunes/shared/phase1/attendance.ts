import {z} from "zod";

const revision=z.int().positive();
export const seatDecision=z.strictObject({
  action:z.enum(["join","request","withdraw","approve","decline","remove"]),
  expectedScheduleRevision:revision,
  expectedAccessRevision:revision,
  rosterSubjectId:z.uuid().toLowerCase().optional(),
  expectedParticipationRevision:revision.optional()
}).refine(value=>["approve","decline","remove"].includes(value.action)
  ? !!value.rosterSubjectId && !!value.expectedParticipationRevision
  : value.rosterSubjectId===undefined);
export type SeatDecision=z.infer<typeof seatDecision> | {
  action:"accept";expectedScheduleRevision:number;expectedAccessRevision:number;
  rosterSubjectId?:never;expectedParticipationRevision?:never;
};
export type AttendanceState="requested"|"confirmed"|"withdrawn"|"declined"|"removed"|"cancelled";
export type SeatResult={
  targetId:string;status:AttendanceState;participationRevision:number;
  nextActions:z.infer<typeof seatDecision>["action"][];
};
