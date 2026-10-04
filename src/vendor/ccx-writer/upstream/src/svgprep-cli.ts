#!/usr/bin/env node
import { prepare } from './svgprep.js';
const [src,dst,...extra]=process.argv.slice(2);
if(!src||!dst||extra.length){process.stderr.write('用法: ccx-svgprep IN.svg OUT.svg\n');process.exitCode=2;}
else {try{const [use,drop,style,d,empty]=prepare(src,dst);process.stdout.write(`svgprep use=${use} drop=${drop} style=${style} d=${d} empty=${empty}\n`);}catch(error){process.stderr.write(`${error instanceof Error?error.message:String(error)}\n`);process.exitCode=1;}}
