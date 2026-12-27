import {expandComponents,tokenFactory} from "./component-macro";
import {attributeComment} from "./item-attributes";
import {parts,type Row} from "./item-syntax";
import {binding,componentImport,componentParser,componentRecord,imports,quotedText,type ComponentRecord} from "./numeric-component";
import type {MethodSyntax} from "./method-syntax";
import {indent} from "./record-code";
import {ensure} from "./sequence-expr";
import type {ResolveUse} from "./use";

function display(c:MethodSyntax,r:ComponentRecord){
  c.need("impl","Display","for",r.name,"{","fn","fmt","(","&","self",",");
  const out=binding(c);
  c.need(":","&","mut","fmt","::","Formatter","<","'","_",">",")","->","fmt","::","Result","{","write","!","(",out,",");
  const pattern=quotedText(c);
  const args:Row=[];
  while(c.accept(",")){
    c.need("self",".");const field=binding(c);ensure(r.names.includes(field));args.push("this."+field);
  }
  ensure(args.length&&pattern.split("{}").length===args.length+1&&!/[{}]/.test(pattern.replaceAll("{}","")));
  c.need(")","}","}");
  return ["fmt("+out+": fmt.Formatter): fmt.Result {",
    "    return write("+out+", "+JSON.stringify(pattern)+", "+args.join(", ")+");","}"].join("\n");
}
function override(c:MethodSyntax,initial:string){
  c.need("pub","fn");const id=binding(c);
  c.need("(",")","->","Self","{","*");const lock=binding(c);
  c.need(".","get_or_init","(","||","{","if","let","Ok","(");const text=binding(c);
  c.need(")","=","std","::","env","::","var","(");const key=quotedText(c);
  c.need(")","&&","let","Some","(");const value=binding(c);c.need(")","=","Self","::");const parse=binding(c);
  c.need("(","&",text,")","{",value,"}","else","{","Self","::",initial,"}","}",")","}");
  ensure(text!==value);
  const ts=["public static "+id+"(): Self {",
    "    return "+lock+".get_or_init(() => {",
    "        let "+text+" = std.env.var("+JSON.stringify(key)+");",
    "        let "+value+" = "+text+" ? this."+parse+"("+text+") : null;",
    "        return "+value+" || this."+initial+";",
    "    });","}"].join("\n");
  return {id,lock,parse,ts};
}
export function numericComponents(tokens:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!tokens.includes("splitn"))return;
  if(["TokenStream","quote","tracked"].every(t=>tokens.includes(t)))return tokenFactory(tokens,resolve.recordIndex().scope).ts;
  if(!["Display","OnceLock","get_or_init","var","write"].every(t=>tokens.includes(t)))return;
  const ctx=resolve.recordIndex(),scope=ctx.scope,{c,uses}=imports(tokens);
  ensure(["Option","Some","Ok","write"].every(id=>scope.prelude(id)));
  for(const [id,target] of [["fmt","alloc::fmt"],["Display","core::fmt::Display"],["OnceLock","std::sync::once_lock::OnceLock"]]){
    ensure(uses.delete(id)&&scope.find([id])?.external===target);
  }
  ensure(scope.find(["std","env","var"])?.external==="std::env::var");
  const annotations:Row=[],traits=new Set<string>();
  while(c.accept("#")){
    const attr=c.group("[");annotations.push(attributeComment(["#","[",...attr,"]"]));
    ensure(attr[0]==="derive"&&attr[1]==="("&&attr.at(-1)===")");
    for(const path of parts(attr.slice(2,-1))){
      ensure(path.length===1&&!traits.has(path[0]));traits.add(path[0]);
      if(!uses.has(path[0]))ensure(scope.prelude(path[0])&&["Copy","Clone","Debug","PartialEq","Eq","PartialOrd","Ord","Hash"].includes(path[0]));
    }
  }
  ensure(traits.has("Copy")&&traits.has("Clone"));
  const r=componentRecord(c,scope,true);
  c.need("impl",r.name,"{","pub","const");const initial=binding(c);
  c.need(":","Self","=");const macro=binding(c);c.need("!","(",")",";");
  ensure(uses.delete(macro));
  const names=new Map<string,Row>();
  for(const [id,u] of uses){
    const d=resolve.deriveType?.(u);
    ensure(traits.has(id)&&d&&!d.attribute&&resolve.isDerive?.(id,[]));
    if(!names.has(d.spec))names.set(d.spec,[]);
    names.get(d.spec)!.push(d.name===id?id:d.name+" as "+id);
  }
  const values=expandComponents(ctx,macro,r);
  const get=override(c,initial),parsers=new Map<string,string>();
  while(!c.accept("}")){
    const p=componentParser(c,r,false);
    ensure(!parsers.has(p.id)&&p.id!==initial&&p.id!==get.id);parsers.set(p.id,p.ts);
  }
  ensure(parsers.has(get.parse)&&get.id!==initial&&!r.names.includes("fmt"));
  c.need("static",get.lock,":","OnceLock","<",r.name,">","=","OnceLock","::","new","(",")",";");
  const fmt=display(c,r);c.done();
  return [
    componentImport(r.types),
    ...[...names].map(([spec,list])=>"import type { "+list.join(", ")+" } from "+JSON.stringify(spec)+";"),
    "",...annotations,r.header,"",
    "    public static get "+initial+"(): Self { return new "+r.name+"("+values.join(", ")+"); }",
    indent(get.ts),"",...[...parsers.values()].map(ts=>indent(ts)+"\n"),indent(fmt),"}","",
    "const "+get.lock+" = new OnceLock("+r.name+");","",
  ].join("\n");
}
