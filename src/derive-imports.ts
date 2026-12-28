import {similarity} from "./similarity";
import type {Use} from "./use";

// A type-only re-export beside the source can carry implicit field types
// together with a prefix of the original use declarations. Retain the
// longest possible suffix directly in the caller. Never split a Rust use
// group or a TS import that already joined names from multiple groups.
export function derivedImports(source:string,output:string,body:string,uses:Use[],lines:string[],path:string){
  const order=new Map<string,number>();
  for(const [i,u] of uses.entries()){
    if(u.glob||u.vis||u.extern||order.has(u.local))return;
    order.set(u.local,i);
  }
  const all=new Set<string>(),aliases=new Set<string>();
  const entries=[];
  for(const original of lines){
    // A referenced enum can acquire a value export when its defining
    // module starts translating. In type-only field positions, try the
    // same type import as before. The emitted JS must still match below.
    const line=original.replace(/^import \{ (?!type )/,"import type { ");
    const named=/^import type \{ (.+) \} from "[^"]+";$/.exec(line);
    const ns=/^import type \* as (.+) from "[^"]+";$/.exec(line);
    // A closed nullable alias can precede the explicit Rust uses.
    // Only its own type parameter may appear on the right-hand side.
    const alias=/^type (\w+)<(\w+)> = \2 \| null;$/.exec(line)?.[1];
    if(!named&&!ns&&!alias)return;
    if(alias)aliases.add(alias);
    const names=alias?[alias]:named?named[1].split(", ").map(part=>part.split(" as ").at(-1)!):[ns![1]];
    for(const name of names){
      if(!/^[\p{ID_Start}_$][\p{ID_Continue}$]*$/u.test(name)||all.has(name))return;
      all.add(name);
    }
    const positions=names.map(n=>order.get(n)??-1);
    entries.push({line,names,ns:!!ns,first:Math.min(...positions),last:Math.max(...positions)});
  }
  const rank=(id:string)=>order.get(id)??(aliases.has(id)?-1:uses.length);
  for(let i=1;i<=uses.length;i++){
    if(uses[i-1].group!==undefined&&uses[i-1].group===uses[i]?.group)continue;
    if(entries.some(e=>e.first<i&&e.last>=i))continue;
    const local=entries.filter(e=>e.last<i).sort((a,b)=>Number(a.ns)-Number(b.ns));
    if(local.length<2)continue;
    const keep=entries.filter(e=>e.first>=i).sort((a,b)=>a.first-b.first);
    const names=local.flatMap(e=>e.names).sort((a,b)=>rank(a)-rank(b));
    const head=["import type { "+names.join(", ")+" } from "+JSON.stringify(path)+";",...keep.map(e=>e.line)];
    const ts=head.join("\n")+"\n\n"+body;
    if(similarity(source,ts)<0.6)continue;
    const bun=new Bun.Transpiler({loader:"ts",trimUnusedImports:true});
    if(bun.transformSync(ts)!==bun.transformSync(output))continue;
    return {ts,types:local.map(e=>"export "+e.line.replace(/^import /,"")).join("\n")+"\n"};
  }
}
