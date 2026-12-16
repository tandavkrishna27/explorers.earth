import {z} from "zod";

const id=z.uuid().toLowerCase();
const text=z.string().trim().min(1).max(2000).regex(/^[^\x00]*$/);
export const localTime=z.strictObject({
  date:z.iso.date(), time:z.iso.time({precision:-1}), zone:z.string().min(1).max(80),
  offset:z.string().regex(/^[+-]\d{2}:\d{2}$/).optional()
});
export const logistics=z.strictObject({meeting:text.nullable().optional(),pickup:text.nullable().optional(),joining:text.nullable().optional()});
const scheduleFields={
  start:localTime,end:localTime,venueId:id.nullable().optional(),instructorId:id.nullable().optional(),
  logistics:logistics.nullable().optional()
};
export const sessionInput=z.strictObject({id,title:text.max(200),...scheduleFields});
export const runInput=z.strictObject({...scheduleFields,mode:z.enum(["cohort","drop_in"]),
  recurrence:text.max(500).nullable().optional(),sessions:z.array(sessionInput).max(100)});
export const runEdit=runInput.partial().extend({expectedRevision:z.int().positive(),
  sessions:z.array(sessionInput.partial().extend({id})).max(100).optional()});
export type LocalTime=z.infer<typeof localTime>;
export type Logistics=z.infer<typeof logistics>;
export type SessionInput=z.infer<typeof sessionInput>;
export type RunInput=z.infer<typeof runInput>;
type Resolved=LocalTime & {instant:string;offset:string};
type Times={start:Resolved;end:Resolved};
export type RunView=Omit<RunInput,"sessions"> & Times & {
  runId:string;targetId?:string;revision:number;sessions:(SessionInput & Times & {revision:number;targetId?:string})[]
};
