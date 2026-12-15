import { defineConfig, devices } from '@playwright/test';
import { join } from 'node:path';
import { descriptor } from './descriptor';

const { origin, directory, ids, stage } = descriptor();
const selected = new RegExp('\\[(?:' + ids.join('|') + ')\\] ');
export default defineConfig({
  testDir: '.', testMatch:'*.spec.ts', grep:stage==='M0' ? undefined : selected, outputDir:join(directory,'results'),
  timeout:90_000, expect:{ timeout:12_000 }, fullyParallel:false, forbidOnly:true,
  workers:1, retries:0, reporter:[['line'],['json',{outputFile:join(directory,'report.json')}]],
  use:{ baseURL:origin, headless:true, serviceWorkers:'block', trace:'off', video:'off', screenshot:'off',
    storageState:{cookies:[],origins:[]}, actionTimeout:15_000, navigationTimeout:60_000 },
  projects:[
    {name:'chromium',use:{...devices['Desktop Chrome'],viewport:{width:1360,height:900},
      launchOptions:{args:['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--disable-quic']}}},
  ],
});
