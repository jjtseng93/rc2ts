// Compile option-returning queries. A borrowed table entry is a Copy value,
// so a field write in an if-let arm must never reach the source table.
import {ensure} from "./body-inputs";
import {bodyItems} from "./body-module";
import {BodyReader,type Expr,type Statement} from "./body-syntax";
import {parts,type Row} from "./item-syntax";
import {optionInput} from "./option-input";
import {method} from "./receiver-types";
import {indent,stringToken} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {shape} from "./record-repetitions";

type Value={type:string;ts:string;place?:string};
type Environment=Map<string,Value>;
const calls=new Map<string,[string,string]>([
  ["TypeckResults.user_provided_types",["","table"]],
  ["table.get",["HirId","borrow"]],
  ["TypeckResults.node_type",["HirId","Ty"]],
  ["Ty.kind",["","TyKind"]],
  ["TyCtxt.def_kind",["DefId","DefKind"]],
  ["AdtDef.did",["","DefId"]],
]);
function bind(env:Environment,id:string,type:string,place?:string){
  ensure(!env.has(id)&&!["DefKind","kind","Some","None","bug","copy","assert_matches","debug"].includes(id),"shadowed query variable");
  env.set(typeName(id),{ts:id,type,place});
}
function read(x:Expr,env:Environment):Value{
  if(x.kind==="path"){
    const p=x.path,v=env.get(p.segments[0]);
    ensure(v&&!p.qualifier&&p.segments.length===1&&!p.args[0].length,"unverified query variable");
    return v;
  }
  if(x.kind==="call"&&x.callee.kind==="field"){
    const f=x.callee,obj=read(f.base,env),op=calls.get(obj.type+"."+f.key),args=x.args.map(a=>read(a,env));
    ensure(!f.types.length&&op&&op[0]===args.map(a=>a.type).join(","),"unverified query call "+f.key);
    return {ts:obj.ts+"."+f.key+"("+args.map(a=>a.ts).join(", ")+")",type:op[1]};
  }
  if(x.kind==="unary"&&x.op==="*"){
    const v=read(x.value,env);ensure(v.type==="ref"&&v.place,"expected matched field");
    return {type:"DefId",ts:v.ts,place:v.place};
  }
  throw SyntaxError("unsupported query value");
}
const some=(x:Expr,env:Environment)=>{
  ensure(x.kind==="call"&&x.callee.kind==="path"&&x.callee.path.segments.join("::")==="Some"&&
    !x.callee.path.qualifier&&!x.callee.path.args[0].length&&x.args.length===1,"expected Some");
  const v=read(x.args[0],env);ensure(v.type==="copy","invalid return");
  return "return Some("+v.ts+");";
};
function debugArgs(input:Row,env:Environment,n:number){
  const [msg,...args]=parts(input),text=stringToken(msg[0]);
  ensure(text!==undefined&&msg.length===1&&args.length===n&&text.split("{:?}").length===n+1&&
    !/[{}]/.test(text.replaceAll("{:?}","")),"unsupported debug format");
  return {message:JSON.stringify(text),values:args.map(a=>{
    const v=env.get(a[0]);ensure(a.length===1&&v&&["Ty","copy"].includes(v.type),"unsupported debug argument");
    return v.ts;
  })};
}

type QueryInputs=Pick<ReturnType<typeof optionInput>,"input"|"write"|"tuple"|"def">;
class Query {
  readonly helpers=new Set<string>();
  constructor(readonly view:QueryInputs){}
  guard(input:Row,env:Environment){
    const [query,row,...rest]=parts(input),v=new BodyReader(query).read();
    ensure(!rest.length&&row&&v.length===1&&v[0].kind==="expr"&&!v[0].semi&&!v[0].attrs.length,"invalid tag assertion");
    const value=read(v[0].value,env);
    ensure(value.type==="DefKind","unmatched assertion type");
    const tags:Row=[];
    for(let i=0;i<row.length;){
      const j=row.indexOf("|",i),pattern=row.slice(i,j<0?undefined:j);
      const a=shape(pattern,"DefKind::@name")??shape(pattern,"DefKind::@name(..)");
      const variant=a&&this.view.def.get(a.name);
      ensure(a&&variant&&!variant.fields&&!!variant.tuple===(pattern.length!==3),"unmatched assertion pattern");
      tags.push("DefKind."+a.name);i=j<0?row.length:j+1;
    }
    ensure(tags.length,"missing alternatives");
    this.helpers.add("assert_matches");
    return "assert_matches("+value.ts+", ["+tags.join(", ")+"]);";
  }
  update(x:Expr,env:Environment){
    ensure(x.kind==="if"&&!x.no&&x.test.kind==="bind"&&x.test.value.kind==="unary"&&x.test.value.op==="& mut"&&
      x.yes.kind==="block"&&!x.yes.label&&!x.yes.modifier,"expected mutable variant borrow");
    const a=shape(x.test.pattern,"ty::UserTypeKind::@tag(@id,_)"),path=x.test.value.value;
    ensure(a&&a.tag===this.view.write&&path.kind==="field"&&path.key==="kind"&&!path.types.length&&
      path.base.kind==="field"&&path.base.key==="value"&&!path.base.types.length,"unverified tuple projection");
    const local=read(path.base.base,env),place=local.ts+".value.kind",inner=new Map(env);
    ensure(local.type==="copy"&&local.place,"expected mutable copy");
    bind(inner,a.id,"ref",place+".v0");
    const out=["let "+a.id+" = "+place+".v0;"];
    let assigned=false;
    for(const s of x.yes.statements){
      ensure(!assigned&&s.kind==="expr"&&s.semi&&!s.attrs.length,"unexpected after write");
      const y=s.value;
      if(y.kind==="macro"&&y.path.segments.join("::")==="assert_matches"&&!y.path.qualifier&&!y.path.args[0].length)
        out.push(this.guard(y.input,inner));
      else {
        ensure(y.kind==="binary"&&y.op==="=","expected assignment");
        const l=read(y.lhs,inner),r=read(y.rhs,inner);
        ensure(l.type==="DefId"&&l.place===place+".v0"&&r.type===l.type,"unverified assignment");
        out.push(l.place+" = "+r.ts+";");assigned=true;
      }
    }
    ensure(assigned,"unused borrow");
    return "if ("+place+".tag === "+JSON.stringify(a.tag)+") {\n"+indent(out.join("\n"))+"\n}";
  }
  match(x:Expr,env:Environment){
    ensure(x.kind==="match","missing final match");
    const matched=read(x.value,env);
    ensure(matched.type==="TyKind","expected type kind");
    const cases:Row=[],seen=new Set<string>();
    for(const arm of x.arms){
      ensure(!arm.attrs.length&&!arm.guard&&!seen.has("_"),"unsupported match guard");
      const y=arm.body;
      if(arm.pattern.length===1&&arm.pattern[0]==="_"){
        ensure(y.kind==="macro"&&y.path.segments.join("::")==="bug"&&!y.path.qualifier&&!y.path.args[0].length,"missing divergence");
        const {message,values}=debugArgs(y.input,env,2);
        this.helpers.add("bug");
        cases.push("default: return bug("+[message,...values].join(", ")+");");seen.add("_");continue;
      }
      const a=shape(arm.pattern,"ty::@id(@binding,..)")??shape(arm.pattern,"ty::@id(..)");
      ensure(a&&this.view.tuple(a.id)&&!seen.has(a.id),"unknown or duplicate arm");
      seen.add(a.id);
      const scope=new Map(env),code:Row=[],head="case "+JSON.stringify(a.id)+": ";
      if(a.binding){
        ensure(a.id===this.view.input,"unverified tuple input");
        bind(scope,a.binding,"AdtDef");
        code.push("let "+a.binding+" = kind.v0;");
      }
      if(y.kind==="block"){
        ensure(!y.modifier&&!y.label&&y.statements.length,"unsupported match block");
        for(const [i,stmt] of y.statements.entries()){
          ensure(stmt.kind==="expr"&&!stmt.attrs.length&&!stmt.semi,"unsupported match statement");
          code.push(i===y.statements.length-1?some(stmt.value,scope):this.update(stmt.value,scope));
        }
        cases.push(head+"{\n"+indent(code.join("\n"))+"\n}");
      }else{
        ensure(!a.binding,"unexpected binding");
        cases.push(head+some(y,scope));
      }
    }
    ensure(seen.has("_"),"missing divergent arm");
    return "let kind = "+matched.ts+";\nswitch (kind.tag) {\n"+indent(cases.join("\n"))+"\n}";
  }
  body(list:Statement[],env:Environment){
    const code:Row=[];
    for(const [i,s] of list.entries()){
      const last=i===list.length-1;
      ensure(!s.attrs.length,"attributed query statement");
      if(s.kind==="let"&&!last&&s.value&&!s.annotation&&!s.otherwise){
        const id=s.pattern.at(-1)!,x=s.value;
        if(x.kind==="unary"&&x.op==="*"&&x.value.kind==="try"){
          const source=read(x.value.value,env);
          ensure(source.type==="borrow"&&s.pattern.length===2&&s.pattern[0]==="mut","expected borrowed option");
          bind(env,id,"copy",id);this.helpers.add("copy");
          code.push("let "+id+" = "+source.ts+";","if ("+id+" === None) return None;",id+" = copy("+id+");");
        }else{
          const v=read(x,env);
          ensure(s.pattern.length===1&&!v.place&&v.type!=="copy","unsupported let binding");
          bind(env,id,v.type);
          code.push("let "+id+" = "+v.ts+";");
        }
      }else if(s.kind==="expr"&&s.semi&&!last&&s.value.kind==="macro"&&s.value.path.segments.join("::")==="debug"){
        ensure(!s.value.path.qualifier&&!s.value.path.args[0].length,"unexpected trace parameters");
        const {message,values:[v]}=debugArgs(s.value.input,env,1);
        const payload=env.get(v)?.type==="copy"?"copy("+v+")":v;
        this.helpers.add("debug");
        code.push("debug("+message+")?.("+payload+");");
      }else{
        ensure(last&&s.kind==="expr"&&!s.semi,"expected tail match");code.push(this.match(s.value,env));
      }
    }
    return code.join("\n");
  }
}

export function optionFunctions(m:ReturnType<typeof bodyItems>,ctx:RecordIndex){
  const {scope:s}=ctx;
  const imports=new Map([["assert_matches","std::assert_matches"],["debug","tracing::debug"],["bug","rustc_span::bug"],
    ["hir","rustc_hir"],["DefKind","rustc_hir::def::DefKind"],["ty","rustc_middle::ty"],
    ["TyCtxt","rustc_middle::ty::TyCtxt"],["CanonicalUserType","rustc_middle::ty::CanonicalUserType"]]);
  for(const u of m.uses){
    ensure(imports.get(u.local)===u.path.join("::")&&!u.extern&&!u.vis&&!u.glob,"unverified import "+u.local);
    imports.delete(u.local);
  }
  ensure(!imports.has("DefKind")&&!imports.has("hir")&&!imports.has("ty")&&!imports.has("CanonicalUserType")&&
    !imports.has("TyCtxt")&&m.items.length&&["Some","None","Option"].every(k=>s.prelude(k)),"unresolved query types");
  const view=optionInput(ctx),{lines,helpers}=optionItems(m,view);
  for(const key of ["assert_matches","bug","debug"])ensure(helpers.has(key)!==imports.has(key),"mismatched macro import");
  ensure((!helpers.has("assert_matches")||s.find(["assert_matches"])?.external==="core::macros::assert_matches")&&
    s.macro(["bug"])?.owner.id==="rustc_span::macros"&&(!helpers.has("debug")||
      s.macro(["debug"])?.owner.registry?.startsWith("tracing-")),"unresolved macros");
  const {spec,inputs}=view.publish(),host=["assert_matches","bug","debug"].filter(h=>helpers.has(h));
  ensure(helpers.has("copy"),"expected Copy input");
  return [...m.header,'import { DefKind } from "'+spec+'";','import type { hir, ty, CanonicalUserType, TyCtxt } from "'+inputs+'";',
    'import { '+host.join(", ")+', Option, Some, None, copy } from "@rc2ts/host";',"",...lines,...m.footer].join("\n").trimEnd()+"\n";
}
export function optionItems(m:ReturnType<typeof bodyItems>,view:QueryInputs){
  const consumer=new Query(view),lines:Row=[],seen=new Set(m.uses.map(u=>u.local));
  for(const d of m.items){
    const f=method(d),vars=new Map<string,Value>();
    ensure(d.row[d.start]==="fn"&&f?.body&&!f.predicates.length&&!f.receiver&&f.generics.length===1&&
      f.generics[0].length===2&&f.generics[0][0]==="'"&&f.params.length===3&&d.vis,"unsupported query");
    const name=typeName(f.name),life=typeName(f.generics[0][1]),g="<$"+life+">";
    ensure(!seen.has(name)&&!["Some","None","copy","Option","main"].includes(name)&&shape(f.result,"Option<CanonicalUserType<'"+life+">>"),"ambiguous query");seen.add(name);
    const params=f.params.map(p=>{
      const t=p.type.join("");
      if(t==="TyCtxt<'"+life+">"){bind(vars,p.name,"TyCtxt");return p.name+": TyCtxt"+g;}
      if(t==="&ty::TypeckResults<'"+life+">"){bind(vars,p.name,"TypeckResults");return p.name+": ty.TypeckResults"+g;}
      ensure(t==="hir::HirId","unverified query type");bind(vars,p.name,"HirId");return p.name+": hir.HirId";
    });
    const code=consumer.body(new BodyReader(f.body).read(),vars);
    lines.push(...d.notes,"export function "+name+g+"("+params.join(", ")+"): Option<CanonicalUserType"+g+"> {",indent(code),"}","");
  }
  return {lines,helpers:consumer.helpers};
}
