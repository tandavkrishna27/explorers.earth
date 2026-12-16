import { z } from "zod";

const text = (limit: number) => z.string().trim().min(1).max(limit).regex(/^[^\x00]*$/);
const id = z.uuid().toLowerCase();
const link = z.strictObject({
  targetId: id.optional(),
  collectionId: id.optional(),
  create: z.strictObject({
    kind: z.enum(["place","person","book","movie","game","app","product","experience"]),
    title: text(200),
  }).optional(),
  role: text(80).optional(),
  note: text(1000).optional(),
}).refine(value => value.create ? !value.targetId && !value.collectionId : !!value.targetId,
  "Choose an existing target or create one reference");

export const connectionEdits = z.strictObject({
  links: z.array(link).max(100).optional(),
  dishes: z.array(z.strictObject({label: text(200), note: text(1000).optional()})).max(100).optional(),
}).refine(value => !!(value.links?.length || value.dishes?.length), "Add a connection or dish");

export type ConnectionEdits = z.infer<typeof connectionEdits>;
