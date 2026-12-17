import { resolve } from "node:path";
import { mergeConfig } from "vite";
import platformSupport from "../../vite.platform-support.config";

export default mergeConfig(platformSupport,{
  base:"/support-uat/",
  publicDir:false,
  build:{
    outDir:resolve(import.meta.dirname,"../../dist/support-uat"),
    rolldownOptions:{input:resolve(import.meta.dirname,"index.html")},
  },
});
