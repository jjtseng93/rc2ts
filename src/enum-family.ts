// A module of finite match tables. We can evaluate every RHS eagerly
// only when all values are constants. Retain a lazy default for nested
// matches that can reach unreachable!() on an invalid target width.
import {implementationItems} from "./associated-impl-syntax";
import {matchArms,parts} from "./fragment";
import {sameBinding} from "./input-shapes";
import {attributeComment} from "./item-attributes";
import type {Row} from "./item-syntax";
import {members} from "./receiver-types";
import {stringToken} from "./record-code";
import {memberName,typeName} from "./record-fields";
import type {Declaration} from "./record-index";
import {shape} from "./record-repetitions";
import {groupEnd} from "./rust";
import {need} from "./traversal-model";
import {unitEnum} from "./unit-enum";
import type {ResolveUse} from "./use";

type Tables=Map<string,Set<string>>;
const quote=JSON.stringify;
function tableMethod(d:Declaration,key:string,tables:Tables,sym:(id:string)=>string){
  const {row:r,start}=d,open=r.indexOf("{"),body=r.slice(open+1,-1),p=r.indexOf("->");
  const sig=r.slice(start,p),head=shape(sig,"fn @method(self)")??shape(sig,"fn @method(&self)")??
    shape(sig,"fn @method(self,@arg:@ty)")??shape(sig,"fn @method(&self,@arg:@ty)");
  need(head&&open>p&&p>start&&!d.attrs.length&&d.vis==="pub"&&r.at(-1)==="}","public scalar lookup");
  const name=memberName(head.method),{arg,ty}=head;
  need(!arg||typeName(arg)===arg&&!["self","match","match2","sym"].includes(arg)&&!tables.has(arg),"argument binding");
  const borrowed=sig[3]==="&",out=r.slice(p+1,open).join(""),kind=out==="Self"?key:out;
  const result=kind==="&'staticstr"?"static_str":kind==="u64"?"number":kind==="Option<u64>"?"Option<number>":kind;
  need(tables.has(kind)||["&'staticstr","u64","Option<u64>","bool","Symbol"].includes(kind),"scalar lookup result");
  const vals=tables.get(key)!,lines=["    "+name+"(self: "+key+(arg?", "+arg+": "+ty:"")+"): "+result+" {"];
  function variant(receiver:string,id:string){
    need(tables.get(receiver)?.has(id),"known enum variant "+receiver+"."+id);
    return receiver+"."+id;
  }
  function value(row:Row){
    if(kind==="Option<u64>"&&shape(row,"return None"))return "null";
    if(kind==="Option<u64>"||kind==="u64"){
      need(row.length===1&&/^\d+$/.test(row[0])&&Number.isSafeInteger(Number(row[0])),"safe integer match output");
      return String(Number(row[0]));
    }
    if(kind==="&'staticstr"){
      const s=stringToken(row[0]);need(row.length===1&&s!==undefined,"string literal");return quote(s);
    }
    if(kind==="Symbol"){
      const m=shape(row,"sym::@id");need(m,"interned output");return sym(m.id);
    }
    const m=shape(row,kind+"::@id");need(m,"enum output");return variant(kind,m.id);
  }
  if(kind==="bool"){
    const m=shape(body,"matches!(self, Self::@id)");
    need(!borrowed&&!arg&&m,"variant test");
    lines.push("        return matches(self, "+variant(key,m.id)+");");
  }else{
    const i=body.indexOf("{"),end=groupEnd(body,i),some=kind==="Option<u64>",pair=arg&&tables.get(ty);
    const prefix=(some?"Some(":"")+"match "+(pair?"(self,"+arg+")":borrowed&&body[i-2]==="*"?"*self":"self")+"{";
    need(shape(body.slice(0,i+1),prefix)&&shape(body.slice(end-1),some?"})":"}")&&(!pair||!borrowed),"match operands "+name);
    const arms=matchArms(body.slice(i+1,end-1));
    if(ty==="u16"){
      const [first,last]=arms,m=shape(first.pattern,key+"::@id"),inner=first.value;
      need(arms.length===2&&m&&shape(last.tokens,borrowed?"_=>*self,":"_=>self,")&&
        shape(inner.slice(0,3),"match "+arg+"{")&&groupEnd(inner,2)===inner.length,"nested lookup");
      lines.push("        return self === "+variant(key,m.id)+" ? match("+arg+", [");
      const rows=matchArms(inner.slice(3,-1)),keys=new Set<number>();
      need(rows.length>1&&shape(rows.pop()!.tokens,"_=>unreachable!(),"),"unreachable default");
      for(const row of rows){
        const n=Number(row.pattern[0]);
        need(row.pattern.length===1&&/^\d+$/.test(row.pattern[0])&&n<=65535&&!keys.has(n),"distinct u16 width");
        keys.add(n);lines.push("            "+n+", "+value(row.value)+",");
      }
      lines.push("        ]) : self;");
    }else{
      need(!arg||pair,"known second discriminant");
      const width=pair?pair.size:1,keys=new Set<string>();
      lines.push("        return "+(pair?"match2([self, "+arg+"]":"match(self")+", [");
      for(const row of arms){
        const m=shape(row.pattern,pair?"("+key+"::@a,"+ty+"::@b)":key+"::@a");need(m,"discriminant pattern");
        const id=pair?"["+variant(key,m.a)+", "+variant(ty,m.b)+"]":variant(key,m.a);
        need(!keys.has(id),"no overlapping patterns");keys.add(id);
        lines.push("            "+id+", "+value(row.value)+",");
      }
      need(keys.size===vals.size*width,"every case covered");lines.push("        ]);");
    }
  }
  return {name,kind,lines:[...lines,"    },"]};
}

function dependencies(plan:NonNullable<ReturnType<typeof implementationItems>>,resolve:ResolveUse){
  const ctx=resolve.recordIndex!(),{scope}=ctx,uses=plan.groups.flat();
  const syms=uses.find(u=>u.local==="sym"),symbol=uses.find(u=>u.local==="Symbol");
  const symbols=new Map<string,string>(),seen=new Set<string>(),derives:Row=[];
  let origin="";
  need(syms&&symbol&&resolve.isSymbol?.(symbol),"interned symbol type");
  for(const u of uses){
    const k=u.local,b=scope.find(u.path);
    need(b&&sameBinding(scope.find([k]),b)&&!u.glob&&!u.selfImport&&k===u.path.at(-1)&&!seen.has(k),"enum dependency "+k);
    seen.add(k);
    if(k==="fmt")need(b.kind==="mod"&&["Debug","Formatter","Result"].every(n=>scope.find([k,n])?.external==="core::fmt::"+n),"formatting module");
    else if(k!=="sym"&&k!=="Symbol"){
      const d=resolve.deriveType?.(u);
      need(d&&!d.attribute&&d.name===k&&b.owner.id==="rustc_macros"&&resolve.isDerive?.(k,[])&&
        (!origin||d.spec===origin)&&["StableHash","Decodable_NoContext","Encodable_NoContext"].includes(k),"enum derive "+k);
      origin=d.spec;derives.push(k);
    }
  }
  need(seen.has("fmt")&&derives.length===3&&["matches","write","unreachable"].every(k=>!scope.macro([k]))&&
    ["bool","str","u16","u64"].every(k=>scope.primitive(k))&&["Some","Option","None"].every(k=>scope.prelude(k)),"enum dependencies");
  function sym(id:string){
    const value=resolve.symbolValue?.(syms!,id);
    need(value!==undefined&&typeName(id)===id&&id!=="__proto__","verified symbol "+id);
    symbols.set(id,value);return "sym."+id;
  }
  function imports(){
    need(symbols.size,"nonempty symbol table");
    ctx.provide(scope,"sym",["export type Symbol = string;","export const sym = {",
      ...Array.from(symbols,([k,v])=>"    "+k+": "+quote(v)+","),"} as const;",""].join("\n"));
    return ['import { fmt, write, matches, match2, lookup as match, u16, static_str, Option, bool } from "@rc2ts/compat";',
      'import type { '+derives.join(", ")+' } from "'+origin+'";',
      'import { Symbol, sym } from "'+ctx.relative(scope,"sym")+'";',""];
  }
  return {ctx,scope,sym,imports,derives};
}

export function enumLookup(tokens:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!["enum","impl","mod","sym","Symbol","u16","matches","fmt"].every(t=>tokens.includes(t)))return;
  const plan=implementationItems(tokens,["mod","enum","impl"]);
  if(!plan||plan.items[0].kind!=="mod"||!plan.items.slice(1).every(e=>e.kind==="enum"||e.kind==="impl"))return;
  const {items:[first,...items],notes}=plan,{ctx,scope,sym,imports,derives}=dependencies(plan,resolve);
  const {row}=first.d,mod=shape(row,"pub mod @child;");
  need(mod,"public external module");
  const id=typeName(mod.child),child=scope.child(id);
  need(child&&ctx.load(child),"translated public child");
  // A public child module is a local dependency even when the parent is
  // loaded through a different consumer's generated tsconfig.
  const lead=notes(first.at),out=[...notes(first.at+row.length),"export * as "+id+" from "+quote(ctx.relative(child))+";",""];
  const tables:Tables=new Map(),impls=new Map<string,Map<string,string>>(),debug=new Set<string>();
  const reserved=new Set(["fmt","write","matches","match2","match","u16","static_str","Option","bool","Symbol","sym",id,...derives]);
  for(const {d,kind} of items){
    if(kind!=="enum")continue;
    const {row:r,start,vis,attrs}=d,key=typeName(r[start+1]);
    const decl=scope.find([key]);
    need(decl?.kind==="enum"&&decl.owner===scope&&vis==="pub"&&r[start+2]==="{"&&r.at(-1)==="}"&&
      !reserved.has(key)&&!reserved.has(key+"Impl")&&!reserved.has("DebugFor"+key)&&attrs.length===2&&
      attrs[1][0]==="derive"&&attrs[1][1]==="("&&attrs[1].at(-1)===")"&&
      parts(attrs[1].slice(2,-1)).map(p=>p.join("")).sort().join(",")===[...derives].sort().join(","),"public derived unit enum");
    reserved.add(key);reserved.add(key+"Impl");reserved.add("DebugFor"+key);
    const names=parts(attrs[0].slice(2,-1)).map(p=>p.join(""));
    need(attrs[0][0]==="derive"&&attrs[0][1]==="("&&attrs[0].at(-1)===")"&&
      names.filter(n=>n!=="Debug").sort().join(",")==="Clone,Copy,Eq,Hash,Ord,PartialEq,PartialOrd","scalar derives");
    if(names.includes("Debug"))debug.add(key);
    const vals=new Set<string>();
    for(const p of parts(r.slice(start+3,-1))){
      need(p.length===1&&memberName(p[0])===p[0]&&!vals.has(p[0]),"distinct unit variant");
      vals.add(p[0]);
    }
    need(vals.size,"nonempty unit enum");tables.set(key,vals);
  }
  for(const {d,at,kind} of items){
    const {row:r,start,attrs}=d;
    if(kind==="enum"){
      const key=r[start+1];
      let offset=at+start+3;
      out.push(...notes(offset),...attrs.map(a=>attributeComment(["#","[",...a,"]"])));
      const variants=Array.from(tables.get(key)!,name=>({name,docs:notes(offset+=2)}));
      out.push(unitEnum(key,variants,notes(at+r.length)),"");
      continue;
    }
    const inherent=shape(r.slice(0,3),"impl @id {");
    if(inherent){
      const key=inherent.id,methods=new Map<string,string>();
      need(tables.has(key)&&!impls.has(key),"one inherent impl");
      impls.set(key,methods);out.push(...notes(at+3),"export const "+key+"Impl = {");
      let offset=at+3;
      for(const m of members(r,2)){
        const f=tableMethod(m,key,tables,sym);
        need(!methods.has(f.name),"unique method");methods.set(f.name,f.kind);
        out.push(...notes(offset+=m.row.length).map(c=>"    "+c),...f.lines);
      }
      out.push(...notes(at+r.length),"};","");
    }else{
      const p=shape(r,`impl fmt::Debug for @key {
        fn fmt(&self,@f:&mut fmt::Formatter<'_>)->fmt::Result{write!(@f,"{}",self.@method())}
      }`);
      need(p&&impls.get(p.key)?.get(p.method)==="&'staticstr"&&!debug.has(p.key)&&
        typeName(p.f)===p.f&&!["write",p.key+"Impl","self"].includes(p.f),"debug via literal name");
      debug.add(p.key);
      out.push(...notes(at+r.length),"export class DebugFor"+p.key+" {",
        "    static fmt(self: "+p.key+", "+p.f+": fmt.Formatter): fmt.Result {",
        '        return write('+p.f+', "{}", '+p.key+'Impl.'+p.method+'(self));',"    }","}","");
    }
  }
  return [...lead,...imports(),...out,...notes(Infinity)].join("\n").trimEnd()+"\n";
}
