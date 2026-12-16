import type {InvitationRole} from './access';

export type InvitationStatus = {
  id:string;
  role:InvitationRole;
  state:'pending'|'expired'|'revoked'|'declined'|'accepted';
  expiresAt:string;
  generation:number;
  email:string|null;
};
export type SharedView = {tripEditorId?:string;grants?:{id:string;role:InvitationRole}[];title:string;category:string;items:{id:string;title:string}[]};
