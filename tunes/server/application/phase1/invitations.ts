import {createCipheriv,createDecipheriv,createHash,createHmac,randomBytes} from "node:crypto";
import {deliveryAddress} from "../emailSuppression";
import {CommandError} from "./command";
import type {InvitationRole} from "../../../shared/phase1/access";

export const digest=(s:string)=>createHash("sha256").update(s).digest("hex");
export type SharingKeys=ReturnType<typeof sharingKeys>;

// The caller supplies dedicated random key material, never an auth/session secret.
export function sharingKeys(root:Buffer){
  if(root.length!==32) throw Error("Invalid sharing key");
  const version=1;
  const derive=(label:string)=>createHmac("sha256",root).update("sharing/v1/"+label).digest();
  const mac=(label:string,message:string)=>createHmac("sha256",derive(label)).update(message).digest("base64url");
  const digestKey=derive("address");
  const addressDigest=(address:string)=>createHmac("sha256",digestKey).update(address).digest("hex");
  function seal(label:string,context:string,text:string){
    const iv=randomBytes(12);
    const cipher=createCipheriv("aes-256-gcm",derive(label),iv);
    cipher.setAAD(Buffer.from(context));
    return Buffer.concat([iv,cipher.update(text,"utf8"),cipher.final(),cipher.getAuthTag()]);
  }
  function unseal(label:string,context:string,bytes:Buffer){
    try {
      const cipher=createDecipheriv("aes-256-gcm",derive(label),bytes.subarray(0,12));
      cipher.setAAD(Buffer.from(context));
      cipher.setAuthTag(bytes.subarray(-16));
      return Buffer.concat([cipher.update(bytes.subarray(12,-16)),cipher.final()]).toString("utf8");
    } catch {throw new CommandError("NOT_FOUND");}
  }
  function token(id:string,generation:number,role:InvitationRole){
    return id.replaceAll("-","")+mac("invitation",[id,generation,role].join("/"));
  }
  function issue(id:string,generation:number,role:InvitationRole,raw:string){
    const email=deliveryAddress(raw);
    return {id,generation,role,version,addressDigest:addressDigest(email),tokenDigest:digest(token(id,generation,role)),
      ciphertext:seal("destination",id+"/"+generation,JSON.stringify({email,role})).toString("hex")};
  }
  function open(bytes:Buffer,v:number,id:string,generation:number){
    if(v!==version) throw new CommandError("UNAVAILABLE");
    const {email,role}=JSON.parse(unseal("destination",id+"/"+generation,bytes));
    return {address:email as string,token:token(id,generation,role),digestKey};
  }
  function link(id:string,target:string,v=version){
    if(v!==version) throw new CommandError("UNAVAILABLE");
    return mac("link",id+"/"+target);
  }
  function ticket(purpose:"view"|"return",context:string,value:string){
    return seal(purpose,context,JSON.stringify({value,expires:Date.now()+600000})).toString("base64url");
  }
  function read(purpose:"view"|"return",context:string,proof:string){
    const bytes=Buffer.from(proof,"base64url");
    if(bytes.toString("base64url")!==proof) throw new CommandError("NOT_FOUND");
    const {value,expires}=JSON.parse(unseal(purpose,context,bytes));
    if(Date.now()>=expires) throw new CommandError("NOT_FOUND");
    return value as string;
  }
  return {version,issue,open,addressDigest,link,ticket,read};
}
