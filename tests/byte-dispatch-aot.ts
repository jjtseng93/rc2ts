import {analyze_source_file} from "../output/rustc_span/src/analyze_source_file";

const args=Array.from(Bun.argv,String);
for(let i=2;i<args.length;i++)console.log(JSON.stringify(analyze_source_file(args[i])));
