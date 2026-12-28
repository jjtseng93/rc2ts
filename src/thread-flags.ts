// Synchronous print options are constant-initialized thread-local cells.
// One Bun module instance per worker owns the cells. The caller expands
// the macro's lexical guard using try/finally, including on early returns.
import {readFileSync} from "node:fs";
import {distinct} from "./expansion-bridge";
import {outside,type Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {typeName} from "./record-fields";
import type {RecordScope} from "./record-index";
import {requireShape,shape,type Capture} from "./record-repetitions";
import {groupEnd,rustTokens} from "./rust";
import {similarity} from "./similarity";
import {need} from "./traversal-model";

function group(tokens:Row,name:string,open:string){
  const hits:Row[]=[];
  for(let i=0;i<tokens.length;i++){
    if(tokens[i]===name&&tokens[i+1]==="!"&&tokens[i+2]===open)hits.push(tokens.slice(i,groupEnd(tokens,i+2)));
    if(["(","{","["].includes(tokens[i]))i=groupEnd(tokens,i)-1;
  }
  need(hits.length===1,"unique "+name+" invocation");
  return hits[0];
}

export function threadFlags(owner:RecordScope,name:string,compat:string){
  const {tokens}=owner.source();
  const at=tokens.findIndex((t,i)=>t==="macro_rules"&&tokens[i+1]==="!"&&tokens[i+2]==="define_helper");
  need(at>=0&&tokens[at+3]==="{"&&owner.prelude("thread_local")&&!owner.macro(["thread_local"])&&
    owner.primitive("bool")&&owner.prelude("Drop")&&/^(std|core)::cell::Cell$/.test(owner.find(["Cell"])?.external??""),"thread-local helper inputs");
  const include=tokens.findIndex((t,i)=>t==="use"&&["std","core"].includes(tokens[i+1])&&
    tokens.slice(i+2,i+7).join("")==="::cell::Cell;");
  need(include>=0,"cell import");
  const def=tokens.slice(at,groupEnd(tokens,at+3));
  requireShape(def,`macro_rules! define_helper {
    ($($(#[$a:meta])*fn $name:ident($helper:ident,$tl:ident);)+)=>{
      $(
        #[must_use] pub struct $helper(bool);
        impl $helper {pub fn new()->$helper{$helper($tl.replace(true))}}
        $(#[$a])* pub macro $name($e:expr){{let _guard=$helper::new();$e}}
        impl Drop for $helper {fn drop(&mut self){$tl.set(self.0)}}
        pub fn $name()->bool{$tl.get()}
      )+
    }
  }`,{});
  const uses=group(tokens,"define_helper","("),tls=group(tokens,"thread_local","{");
  // Recover the original docs only when all active tokens still agree.
  const raw=group(rustTokens(readFileSync(owner.file,"utf8"),true),"define_helper","(");
  need(uses.join(" ")===raw.filter(t=>!t.startsWith("//")).join(" "),"conditional flag definitions");
  const c=new MethodSyntax(raw.slice(3,-1)),wanted=new Set<string>(),names:Row=[],guards:Row=[],calls:Row=[];
  while(c.peek()){
    if(c.peek().startsWith("//")){calls.push(c.take());continue;}
    c.need("fn");
    const fn=typeName(c.take()),pair:Capture={};
    requireShape(c.group("("),"@guard,@cell",pair);c.need(";");
    const guard=typeName(pair.guard),cell=typeName(pair.cell);
    need(!wanted.has(cell),"ambiguous guard cell");
    wanted.add(cell);names.push(fn);guards.push(guard);
    calls.push("export const "+fn+" = new Flag("+JSON.stringify(guard)+", "+cell+");");
  }
  need(names.includes(name),"unrelated guard");
  distinct(["Flag","Guard","Cell","bool",...names,...guards,...wanted]);
  // Only the cell declarations used by this macro family are projected.
  // Independent thread-local state (e.g. rendering enums) stays unbound.
  const cells:Row=[],source:Row=[],seen=new Set<string>();
  for(let row=tls.slice(3,-1);row.length;){
    const end=outside(row,";");
    need(end<row.length&&row[0]==="static"&&!seen.has(row[1]),"thread-local declaration");
    const key=row[1],decl=row.slice(0,end+1);
    seen.add(key);row=row.slice(end+1);
    if(!wanted.delete(key))continue;
    const m=shape(decl,"static @key:Cell<bool> =const {Cell::new(@value)};",{key});
    need(m&&(m.value==="false"||m.value==="true"),"constant boolean initializer");
    source.push(...decl);
    cells.push("const "+key+": Cell<bool> = Cell.new("+m.value+");");
  }
  need(!wanted.size,"missing thread-local cell");
  const rust=[...tokens.slice(include,include+7),"thread_local! {",...source,"}",...def,...uses,";"].join(" ");
  const ts=["import { Cell, bool } from "+JSON.stringify(compat)+";","",...cells,"",
    "class Guard {",
    "    constructor(readonly name:string, readonly $tl:Cell<bool>, readonly prev:bool) {}",
    "    drop() { this.$tl.set(this.prev); }",
    "}",
    "class Flag {",
    "    constructor(readonly name:string, readonly $tl:Cell<bool>) {}",
    "    new() { return new Guard(this.name, this.$tl, this.$tl.replace(true)); }",
    "    get() { return this.$tl.get(); }",
    "}","",...calls,""].join("\n");
  need(similarity(rust,ts)>=.6,"thread-local guard similarity");
  return {rust,ts};
}
