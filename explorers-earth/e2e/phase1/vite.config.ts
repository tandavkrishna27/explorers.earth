import { Agent } from "node:http";
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import type { Plugin } from 'vite';
import profile from '../replatform/profile.vite.config';

// Vite's default SPA fallback returns the same 200 for every page. For G01 send
// document requests through the existing loopback API proxy with the same path
// header as deploy/nginx/explorers.conf. Only expand the two fixed SSI includes.
const sharePages: Plugin = {
  name: 'phase1-share-pages',
  configureServer(server) {
    const proxy = 'http://127.0.0.1:' + server.config.server.port + '/api/explorers/v1/share-page';
    const template = readFileSync(fileURLToPath(new URL('../../index.html', import.meta.url)), 'utf8');
    const head = '<!--# include virtual="/__explorers_shell/head.html" -->';
    const tail = '<!--# include virtual="/__explorers_shell/tail.html" -->';
    server.middlewares.use(async (request, response, next) => {
      const path = request.url;
      if (!path || request.method !== 'GET' || request.headers['sec-fetch-dest'] !== 'document'
          || path.startsWith('/api/')) return next();
      try {
        const preview = await fetch(proxy, {
          headers: {'x-explorers-path': path, cookie: request.headers.cookie ?? ''}, redirect: 'error',
          signal: AbortSignal.timeout(10_000),
        });
        const body = await preview.text();
        if (![200,404].includes(preview.status) || !body.startsWith(head) || !body.endsWith(tail))
          throw Error('Invalid share page response');
        const shell = await server.transformIndexHtml('/index.html', template);
        const html = shell.replace(/<title>[^<]*<\/title>/, () => body.slice(head.length, -tail.length));
        response.writeHead(preview.status, {
          'Content-Type': preview.headers.get('content-type') ?? '',
          'Cache-Control': preview.headers.get('cache-control') ?? '',
        }).end(html);
      } catch (error) { next(error); }
    });
  },
};

// One loopback API serves the whole browser run. Reuse its connections between
// document and data loads so Windows does not have to allocate a port per API request.
const apiProxy = profile.server?.proxy?.['/api'];
if (!apiProxy || typeof apiProxy === 'string') throw Error('Missing Phase 1 API proxy');
const phase1ApiAgent = new Agent({ keepAlive: true, maxSockets: 12 });

export default {
  ...profile,
  server:{...profile.server,proxy:{...profile.server?.proxy,'/api':{...apiProxy,agent:phase1ApiAgent}}},
  define:{...profile.define,
    'import.meta.env.VITE_PHASE1_RECOMMEND':JSON.stringify(process.env.VITE_PHASE1_RECOMMEND==='true'?'true':'false'),
    'import.meta.env.VITE_PHASE1_CONNECTIONS':JSON.stringify(process.env.VITE_PHASE1_CONNECTIONS==='true'?'true':'false'),
    'import.meta.env.VITE_PHASE1_SAVED':JSON.stringify(process.env.VITE_PHASE1_SAVED==='true'?'true':'false'),
    'import.meta.env.VITE_PHASE1_EXPLORE':JSON.stringify(process.env.VITE_PHASE1_EXPLORE==='true'?'true':'false'),
    'import.meta.env.VITE_PHASE1_TRIPS':JSON.stringify(process.env.VITE_PHASE1_TRIPS==='true'?'true':'false'),
    'import.meta.env.VITE_PHASE1_GUIDE_STANDALONE_EXPENSES':JSON.stringify(process.env.VITE_PHASE1_GUIDE_STANDALONE_EXPENSES==='true'?'true':'false'),
    'import.meta.env.VITE_PHASE1_GUIDE_WRITER':JSON.stringify(process.env.VITE_PHASE1_GUIDE_WRITER==='true'?'true':'false'),
    'import.meta.env.VITE_PHASE1_TIMELINE':JSON.stringify(process.env.VITE_PHASE1_TIMELINE==='true'?'true':'false'),
    'import.meta.env.VITE_PHASE1_HOST':JSON.stringify(process.env.VITE_PHASE1_HOST==='true'?'true':'false'),
    'import.meta.env.VITE_PHASE1_CATALOG_PREVIEW':JSON.stringify(process.env.VITE_PHASE1_CATALOG_PREVIEW==='true'?'true':'false'),
    'import.meta.env.VITE_PHASE1_CATALOG':JSON.stringify(process.env.VITE_PHASE1_CATALOG==='true'?'true':'false')},
  plugins: [...(profile.plugins ?? []), ...(process.env.PHASE1_SHARE_PAGES === '1' ? [sharePages] : [])],
  resolve:{alias:{'@vis.gl/react-google-maps':fileURLToPath(new URL('./maps-provider.tsx',import.meta.url))}},
};
