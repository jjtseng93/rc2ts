// Insertion-ordered symbol tables. Verify the Rust map alias, type of
// the key and derived equality of every numeric field before projecting
// a copy constructor. The stored record may never alias a caller's ID.
import {basename} from "node:path";
import type {implementationItems} from "./associated-impl-syntax";
import {indexMapAlias} from "./host-inputs";
import {InputContracts} from "./input-contracts";
import {readField} from "./input-operations";
import {inputType,parameters,sameBinding} from "./input-shapes";
import {attributeComment} from "./item-attributes";
import {parts,type Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {decl,formals,members,method} from "./receiver-types";
import {memberName,recordFields,typeName} from "./record-fields";
import type {Declaration,RecordIndex} from "./record-index";
import type {ResolveUse} from "./use";

function check(condition:unknown,what:string):asserts condition{
  if(!condition)throw SyntaxError("unverified ordered map "+what);
}
function derives(d:Declaration){
  return d.attrs.filter(a=>a[0]==="derive").flatMap(a=>parts(a.slice(2,-1)).map(p=>p.join(" ")));
}
type Plan=NonNullable<ReturnType<typeof implementationItems>>;
export function derivedMaps({items,groups,notes}:Plan,ctx:RecordIndex,resolve:ResolveUse){
  const {scope}=ctx,vars=parameters([]),contracts=new InputContracts(ctx);
  check(items.length===3&&items.map(i=>i.kind).join(" ")==="struct struct impl","declarations");
  const [{d:value},{d:table},{d:impl}]=items;
  const fields=(d:Declaration)=>{
    const b=scope.find([d.row[d.start+1]]);
    check(b?.owner===scope&&b.kind==="struct"&&decl(b).row.join(" ")===d.row.join(" ")&&
      d.row[d.start+2]==="{"&&d.vis==="pub"&&d.attrs.every(a=>a[0]==="derive"),"declaration");
    const result=recordFields(d.row.slice(d.start+3,-1));
    for(const field of result.values())check(!field.initial,"field");
    return result;
  };
  const V=typeName(value.row[value.start+1]),T=typeName(table.row[table.start+1]),record=fields(value),storage=fields(table);
  const [map]=storage.values(),[M,,K]=map?.type??[];
  check(storage.size===1&&!map.vis&&map.type.join(" ")===M+" < "+K+" , "+V+" >"&&record.size===2&&
    [...record.values()].every(f=>f.vis==="pub"&&f.type.length===1),"fields");
  const key=[...record.values()].find(f=>f.type[0]===K),data=[...record.values()].find(f=>f.type[0]!==K);
  check(key&&data&&derives(value).includes("Copy"),"copyable record");
  const D=typeName(data.type[0]),symbol=scope.find([K]),alias=scope.find([M]),id=scope.find([D]);
  check(symbol?.symbolType&&alias&&indexMapAlias(alias)&&id?.kind==="struct"&&id.owner.local&&!id.indexType,"inputs");
  const input=decl(id),g=formals(id);
  check(!g.params.length&&input.row[g.end]==="{"&&["PartialEq","Eq","Copy"].every(n=>
    id.owner.prelude(n)&&derives(input).includes(n)),"derived comparison");
  const components=[...recordFields(input.row.slice(g.end+1,-1)).keys()];
  check(components.length,"empty record");
  const item=inputType(scope,[D],vars);
  contracts.observe(inputType(scope,[K],vars),vars);
  for(const component of components){
    const f=readField(scope,item,component,vars);
    check(f.actual.binding?.indexType&&!f.actual.args.length&&!f.actual.borrow,"index component");
    contracts.field(f);
  }
  const consumed=new Set([K,D,M]),imports:Row=[];
  for(const m of [...derives(value),...derives(table)]){
    if(["Copy","Clone","Debug","Eq","PartialEq","Hash"].includes(m)){
      check(scope.prelude(m),"builtin trait "+m);continue;
    }
    check(resolve.isDerive?.(m,[]),"derive "+m);
    consumed.add(m);
  }
  const spec=ctx.relative(scope,"map"),reserved=["Self","Option","None","then_some","ne","Iterator",V,T];
  check(new Set(reserved).size===reserved.length&&["Option","None","Some","Iterator","Default"].every(n=>scope.prelude(n)),"prelude");
  for(const group of groups){
    const names:Row=[];
    let source:string|undefined;
    for(const u of group){
      const b=scope.find(u.path);
      check(b&&sameBinding(scope.find([u.local]),b)&&!u.glob&&!u.selfImport&&
        consumed.delete(u.local)&&!reserved.includes(u.local),"dependency "+u.local);
      let path:string;
      if(u.local===M){
        // This view implements Copy for symbol keys. Leave the original
        // public path to the full, general-purpose collection provider.
        path=ctx.provide(alias.owner,alias.name,'export { SymbolIndexMap as '+alias.name+' } from "@rc2ts/compat";\n',alias.owner.id+'::@'+alias.name);
      }else if(u.local===K||u.local===D)path=ctx.contractExport(u.path,b);
      else{
        const macro=resolve.deriveType?.(u,group);
        check(macro&&!macro.attribute&&macro.name===b.name,"derive input");
        path=macro.spec;
      }
      check(!source||source===path,"import group");
      source=path;
      names.push(b.name+(b.name===u.local?"":" as "+u.local));
    }
    imports.push("import { "+names.join(", ")+" } from "+JSON.stringify(source)+";");
  }
  check(!consumed.size&&!impl.attrs.length&&!impl.vis&&impl.row[1]===T&&impl.row[2]==="{","implementation");
  const attrs=(d:Declaration)=>d.attrs.map(a=>attributeComment(["#","[",...a,"]"]));
  const field=typeName(map.name),lines=[...notes(items[0].at),...imports,
    "import { Option, None, Self, then_some, ne, Iterator, "+V+" } from "+JSON.stringify(spec)+";","",
    ...notes(items[0].at+1),...attrs(value),"export interface "+V+" {",...[...record.values()].map(f=>"    "+typeName(f.name)+": "+f.type[0]+";"),"}","",
    ...notes(items[1].at+1),...attrs(table),"export interface "+T+" {","    "+field+": "+M+"<"+K+", "+V+">","}","",
    ...notes(items[2].at+1),"export class "+T+" {"];
  const used=new Set<string>(),ops=new Set<string>();
  let cursor=items[2].at+3;
  for(const f of members(impl.row,2)){
    const m=method(f);
    check(field!=="constructor"&&m?.body&&m.name!==field&&m.name!=="constructor"&&!m.generics.length&&!m.predicates.length&&f.row[f.start]==="fn"&&!f.attrs.length&&
      f.vis==="pub"&&!used.has(m.name),"method");
    used.add(memberName(m.name));
    cursor+=f.row.length;
    lines.push(...notes(cursor).map(t=>"    "+t));
    const result=m.result.join(" "),params=m.params.map(p=>typeName(p.name)+": "+p.type[0]);
    const [k,d]=m.params,ref="this."+field,c=new MethodSyntax(m.body);
    check(m.params.every(p=>p.type.length===1&&!reserved.includes(p.name)&&p.name!=="self"),"arguments");
    if(m.receiver)params.unshift("this: Self");
    const open=(type:string)=>lines.push("    "+(m.receiver?"":"static ")+m.name+"("+params.join(", ")+"): "+type+" {");
    if(!m.receiver&&result==="Self"&&!k){
      c.need("Self","{",field,":",M,"::","default","(",")");c.accept(",");c.need("}");
      open("Self");
      lines.push("        return Self(this, { "+field+": "+M+".default("+V+") });");
      ops.add("init");
    }else if(m.receiver==="shared"&&!d){
      c.need("self",".",field,".");
      if(k&&k.type[0]===K&&result==="Option < "+V+" >"){
        c.need("get","(","&",k.name,")");
        open("Option<"+V+">");
        lines.push("        return "+ref+".get("+k.name+").copied();");
      }else{
        check(!k&&result==="impl Iterator < Item = "+V+" >","iterator result");
        c.need("values","(",")");
        open("Iterator<"+V+">");
        lines.push("        return "+ref+".values().copied();");
      }
      c.need(".","copied","(",")");
      ops.add("copy");
    }else{
      check(m.receiver==="mut"&&m.params.length===2&&k.type[0]===K&&d.type[0]===D&&result==="Option < "+D+" >","replacement");
      c.need("let");
      const previous=typeName(c.take());
      check(new Set([previous,k.name,d.name,"self"]).size===4&&!reserved.includes(previous),"shadowed binding");
      c.need("=","self",".",field,".","insert","(",k.name,",",V);
      const init=parts(c.group("{")).map(r=>r.join(" "));
      check(init.length===2&&init.includes(key.name)&&init.includes(data.name)&&k.name===key.name&&d.name===data.name,"initializer");
      c.need(")",";","if","let","Some","(",previous,")","=",previous,"{","(",previous,".",data.name);
      const comparison=c.take();
      check(comparison==="!="||comparison==="==","comparison");
      c.need(d.name,")",".","then_some","(",previous,".",data.name,")","}","else","{","None","}");
      open("Option<"+D+">");
      const old=previous+"."+data.name;
      // An occupied entry is always a record. No scalar or nullable
      // payload can reach this branch.
      lines.push("        let "+previous+" = "+ref+".insert("+k.name+", "+V+"({ "+init.join(", ")+" }));",
        "        if ("+previous+") {",
        "            return then_some("+(comparison==="=="?"!":"")+"ne("+old+", "+d.name+"), "+old+");",
        "        } else {","            return None;","        }");
      ops.add("insert");
    }
    c.done();
    lines.push("    }");
  }
  check(ops.size===3,"constructor and operations");
  contracts.publish();
  const path="./"+basename(scope.file,".rs"),source=JSON.stringify(path);
  const valueType="import("+source+")."+V;
  ctx.provide(scope,"map",[
    'export { type Iterator, type Option, None, then_some } from "@rc2ts/compat";',
    'export type Self = import('+source+').'+T+';',
    'export function Self(ctor: new () => Self, fields: Pick<Self, "'+field+'">): Self {',
    '    const value = new ctor();',
    '    value.'+field+' = fields.'+field+';',
    '    return value;',
    '}',
    'type Id = '+valueType+'["'+data.name+'"];',
    'export function ne(a: Id, b: Id) { return '+components.map(n=>"a."+n+" !== b."+n).join(" || ")+"; }",
    'export function '+V+'(value: '+valueType+'): '+valueType+' {',
    '    return { '+key.name+': value.'+key.name+', '+data.name+': {',
    ...components.map(n=>'        '+n+': value.'+data.name+'.'+n+','),
    '    } };','}',''
  ].join("\n"));
  return [...lines,...notes(Infinity),"}",""].join("\n");
}
