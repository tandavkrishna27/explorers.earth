import {z} from 'zod';

// Closed vocabularies for the first target registry. No claim proofs or
// delivery internals belong in a public DTO.
export const targetKindSchema=z.enum(['profile','collection','recommendation','entity']);
export const audienceSchema=z.enum(['private','invited','link','public']);
export const invitationRoleSchema=z.enum(['viewer','editor','participant']);
export const targetRefSchema=z.strictObject({id:z.uuid(),kind:targetKindSchema});
export type TargetRef=z.infer<typeof targetRefSchema>;
export type Audience=z.infer<typeof audienceSchema>;
export type InvitationRole=z.infer<typeof invitationRoleSchema>;
