import {item} from "./fragment";
import {rustTokens} from "./rust";
import {checkSimilarity} from "./similarity";
import {resolve} from "node:path";

// Select contiguous Rust ranges in source order. A projected branch may
// elide recovery, tracing or unsupported variants, but cannot introduce
// Rust tokens absent from the source used for the comparison.
export function select(tokens:string[],...ranges:string[]){
  let at=0;
  const result:string[]=[];
  for(const range of ranges){
    const part=rustTokens(range);
    const start=tokens.findIndex((v,i)=>i>=at && v===part[0] && part.every((p,n)=>tokens[i+n]===p));
    if(start<0)throw SyntaxError("upstream fragment changed near "+range.slice(0,95));
    at=start+part.length;
    result.push(...tokens.slice(start,at));
  }
  return result;
}

export async function upstream(file:string,input?:string){
  return rustTokens(input??await Bun.file(resolve(import.meta.dir,"../compiler",file+".rs")).text());
}

export function projection(file:string,source:string[],out:string[]){
  const ts=out.join("\n").trimEnd()+"\n";
  const target=resolve(import.meta.dir,"../output",file+".partial.ts");
  return {target,ts,report:checkSimilarity(file+".rs 片段",source.join("\n"),ts)};
}
export async function writeFragments(fragments:ReturnType<typeof projection>[]){
  for(const {report,target,ts} of fragments){
    console.log(report);
    await Bun.write(target,ts);
  }
}


// A method slice carries its real Rust signature and source-order body.
// Only the selected arms participate in the similarity check.
export function methods(impl:string[],source:string[],out:string[]){
  return function method(name:string,signature:string,ranges:string[],ts:string,receiver=true){
    const fn=item(impl,"fn",name),body=select(fn.body,...ranges);
    source.push(fn.head.join(" ")+" { "+body.join(" ")+" }");
    out.push("    "+name+signature+" {",...(receiver?["        let self = this;"]:[]),
      ...ts.trim().split("\n").map(v=>"        "+v),"    }","");
  };
}

export function functions(tokens:string[],source:string[],out:string[]){
  return function project(name:string,signature:string,ranges:string[],ts:string,exported=false){
    const fn=item(tokens,"fn",name),body=select(fn.body,...ranges);
    source.push(fn.head.join(" ")+" { "+body.join(" ")+" }");
    const prefix=exported || fn.head.includes("pub")?"export ":"";
    out.push(prefix+"function "+name+signature+" {",...ts.trim().split("\n").map(v=>"    "+v),"}","");
  };
}
