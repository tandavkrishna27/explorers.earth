import {execFileSync} from "node:child_process";
import {createHash,createPublicKey} from "node:crypto";
import {localMusicOsEnvironment} from "../../../scripts/music-local-state";

export function certificate(){
  const openssl=process.platform==="win32"?"C:/Program Files/Git/usr/bin/openssl.exe":"openssl";
  const pem=execFileSync(openssl,["req","-x509","-newkey","rsa:2048","-nodes","-days","1",
    "-subj","/CN=127.0.0.1","-addext","subjectAltName=IP:127.0.0.1","-keyout","-","-out","-"],
    {windowsHide:true,encoding:"utf8",env:localMusicOsEnvironment(process.env),stdio:["ignore","pipe","ignore"]});
  const digest=createHash("sha256").update(createPublicKey(pem).export({type:"spki",format:"der"})).digest("base64");
  return {pem,digest};
}
