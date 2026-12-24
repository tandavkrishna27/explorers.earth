import { defineConfig, devices } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { descriptor } from './descriptor';

const { origin, directory, ids } = descriptor();
const inventory: {id:string; project:string}[] =
  JSON.parse(readFileSync(new URL('./inventory.json',import.meta.url),'utf8'));
const chromiumLaunch={args:['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--disable-quic']};
const phone={width:390,height:844};
const browsers=[
  {name:'chromium',use:{...devices['Desktop Chrome'],viewport:{width:1360,height:900},launchOptions:chromiumLaunch}},
  {name:'chromium-touch',use:{...devices['Pixel 7'],viewport:phone,launchOptions:chromiumLaunch}},
  {name:'firefox',use:{...devices['Desktop Firefox'],viewport:{width:1360,height:900}}},
  {name:'webkit',use:{...devices['Desktop Safari'],viewport:{width:1360,height:900}}},
  {name:'webkit-touch',use:{...devices['iPhone 13'],viewport:phone}},
];
const projects=browsers.flatMap(browser=>{
  // Discover every test for the selected case in each configured browser. The fixture
  // compares discovery against inventory and catches unregistered variants.
  const cases=browser.name==='chromium'
    ?ids:ids.filter(id=>inventory.some(row=>row.id===id&&row.project===browser.name));
  return cases.length?[{...browser,grep:new RegExp('\\[(?:'+cases.join('|')+')\\] ')}]:[];
});

export default defineConfig({
  testDir: '.', testMatch:'*.spec.ts', outputDir:join(directory,'results'),
  timeout:90_000, expect:{ timeout:12_000 }, fullyParallel:false, forbidOnly:true,
  workers:1, retries:0, reporter:[['line'],['json',{outputFile:join(directory,'report.json')}]],
  use:{ baseURL:origin, headless:true, serviceWorkers:'block', trace:'off', video:'off', screenshot:'off',
    storageState:{cookies:[],origins:[]}, actionTimeout:15_000, navigationTimeout:60_000 },
  projects,
});
