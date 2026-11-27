import {defineConfig} from '@playwright/test';
import path from 'node:path';
export default defineConfig({
 testDir:path.resolve('e2e'),workers:1,timeout:80000,
 use:{browserName:'webkit',headless:true,baseURL:'http://127.0.0.1:4173',viewport:{width:1440,height:960}},
 webServer:{command:'node "'+process.env.QA_RELEASE_ROOT+'/scripts/play.mjs"',cwd:process.cwd(),port:4173,timeout:20000},
});
