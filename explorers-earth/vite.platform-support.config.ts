import { mergeConfig } from 'vite';
import platform from './vite.platform.config';

// Built only after the staffed Inbox and same-origin support routes are ready.
// No environment values or server credentials are passed to the browser.
export default mergeConfig(platform, {
  define: { __EXPLORERS_SUPPORT__: true },
});
