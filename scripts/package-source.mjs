import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import JSZip from 'jszip';

/** Accompany the AGPL converter integration with the complete local build sources. */
export async function packageSource(root,destination){
 const zip=new JSZip(),files=[];
 async function add(relative){
  const absolute=path.join(root,relative),stat=await fs.stat(absolute);
  if(stat.isDirectory()){for(const entry of await fs.readdir(absolute))await add(relative+'/'+entry);return;}
  if(/(?:\.exe|\.dll|\.syso|\.log|\.test|\.previous-[^/]+)$/i.test(relative)||/(?:^|\/)(?:node_modules|test-output|\.artifacts)\//.test(relative)||/-report\.json$/.test(relative))return;
  const bytes=await fs.readFile(absolute);zip.file(relative,bytes);files.push({path:relative,bytes:bytes.length,sha256:crypto.createHash('sha256').update(bytes).digest('hex')});
 }
 for(const name of ['src','scripts','test','public','assets/branding','backApp/cmd','backApp/internal','backApp/go.mod','backApp/go.sum','backApp/build.ps1','backApp/smoke.ps1','package.json','package-lock.json','tsconfig.json','vite.config.ts','index.html','README.md'])await add(name);
 const readme='KaPlugin Editor corresponding local build source\n\nThis archive contains the application integration, the complete original and adapted ccx-writer-ts sources, native host, build scripts, tests, fixed dependency manifest, and bundled public assets. No user recovery projects or private runtime data are included.\n\nBuild frontend: npm ci; npm run catalog; npm run build. Build Windows host: see backApp/build.ps1 and its explicit Go/MinGW/WebView2 paths. No external conversion program is used by CDR export.\n\nThe ccx-writer-ts integration is AGPL-3.0-or-later. Preserve src/vendor/ccx-writer/LICENSE, NOTICE, README.md and upstream sources. Other dependencies retain their own licenses in the installed licenses directory. This source copy is provided locally with the application; it is not uploaded or publicly published.\n';
 zip.file('SOURCE-README.txt',readme);zip.file('SOURCE-MANIFEST.json',JSON.stringify({builtAt:new Date().toISOString(),files},null,2));
 const folder=path.join(destination,'source');await fs.mkdir(folder,{recursive:true});
 await fs.writeFile(path.join(folder,'KaPluginEditor-source.zip'),await zip.generateAsync({type:'nodebuffer',compression:'DEFLATE',compressionOptions:{level:6}}));
 await fs.writeFile(path.join(folder,'README.txt'),readme);
 return {path:'source/KaPluginEditor-source.zip',fileCount:files.length};
}
