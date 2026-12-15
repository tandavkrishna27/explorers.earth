import { fileURLToPath } from 'node:url';
import profile from '../replatform/profile.vite.config';

export default {
  ...profile,
  resolve:{alias:{'@vis.gl/react-google-maps':fileURLToPath(new URL('./maps-provider.tsx',import.meta.url))}},
};
