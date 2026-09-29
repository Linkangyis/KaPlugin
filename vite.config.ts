import {defineConfig} from 'vite';
export default defineConfig({build:{rollupOptions:{output:{manualChunks:{three:['three'],pdf:['jspdf'],geometry:['polygon-clipping','clipper-lib'],zip:['jszip']}}}}});
