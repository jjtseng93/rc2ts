// Check each query and builder call on its original receiver. Lower the
// diagnostic macro to its verified expansion, preserving calls (including
// repeated span lookups) and the original conditional note construction.
import {ensure} from "./body-inputs";
import type {bodyItems} from "./body-module";
import {BodyReader,type Expr,type Path,type Statement} from "./body-syntax";
import {diagnosticQueryInput} from "./diagnostic-query-input";
import {parts,type Row} from "./item-syntax";
import {method} from "./receiver-types";
import {indent,stringToken} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {shape} from "./record-repetitions";
import {tupleCases,type Subject} from "./tuple-cases";

type View=Omit<ReturnType<typeof diagnosticQueryInput>,"publish">;
type Env=Map<string,Subject>;
type Model=ReturnType<typeof bodyItems>;
const fields=new Map([
  ["ImplTraitHeader.polarity","ImplPolarity"],["ImplTraitHeader.safety","Safety"],["ImplTraitHeader.trait_ref","EarlyBinder"],
  ["TraitDef.def_id","DefId"],["TraitDef.safety","Safety"],["Generics.own_params","params"],["param.pure_wrt_drop","bool"]
]);
const calls=new Map<string,[string,string]>([
  ["TyCtxt.dcx",["","dcx"]],["TyCtxt.generics_of",["LocalDefId","Generics"]],["TyCtxt.def_span",["LocalDefId","Span"]],
  ["TyCtxt.is_lang_item",["DefId,LangItem","bool"]],["EarlyBinder.instantiate_identity",["","Unnormalized"]],
  ["EarlyBinder.skip_binder",["","TraitRef"]],["Unnormalized.skip_norm_wip",["","TraitRef"]],
  ["TraitRef.print_trait_sugared",["","string"]],["TraitRef.self_ty",["","Ty"]],["Ty.has_unsafe_fields",["","bool"]],
  ["dcx.has_errors",["","?ErrorGuaranteed"]],["Span.lo",["","BytePos"]],["Span.shrink_to_lo",["","Span"]],
  ["Span.with_hi",["BytePos","Span"]],["Diag.emit_err",["","ErrorGuaranteed"]],["Diag.with_note",["string","Diag"]],
  ["Diag.with_span_suggestion_verbose",["Span,string,string,Applicability","Diag"]],
]);
function expect(v:Subject,type:string){
  ensure(v.type===type,"expected "+type+", got "+v.type);return v.ts;
}
function bind(env:Env,name:string,type:string){
  ensure(!env.has(name)&&!["main","BytePos","assert","LangItem","Ok","Err","format","undefined"].includes(name)&&
    !/^E\d{4}$/.test(name),"shadowed diagnostic input");
  env.set(typeName(name),{type,ts:name});return name;
}
function path(p:Path){
  ensure(!p.qualifier&&p.args.every(a=>!a.length),"unsupported type arguments");
  return p.segments.join("::");
}
function expression(seq:Statement[]){
  const v=seq[0];
  ensure(seq.length===1&&v.kind==="expr"&&!v.attrs.length&&!v.semi,"expected expression");return v.value;
}
function block(e:Expr){
  ensure(e.kind==="block"&&!e.modifier&&!e.label,"unexpected block");return e.statements;
}
function string(t:string){
  const text=stringToken(t);ensure(text!==undefined&&text.isWellFormed(),"expected literal");return text;
}
class Query{
  readonly codes=new Map<string,number>();
  constructor(readonly view:View){}
  arg(row:Row,env:Env){return this.read(expression(new BodyReader(row).read()),env);}
  format(input:Row[],env:Env){
    const [fmt,...rest]=input;
    ensure(fmt?.length===1,"expected diagnostic format");
    const text=string(fmt[0]);
    ensure(!/[{}]/.test(text.replaceAll("{}",""))&&text.split("{}").length===rest.length+1,"invalid diagnostic placeholders");
    const args=rest.map(row=>{
      const v=this.arg(row,env);
      return v.type==="Ty"?v.ts+".to_string()":expect(v,"string");
    });
    return "format("+[JSON.stringify(text),...args].join(", ")+")";
  }
  read(e:Expr,env:Env):Subject{
    if(e.kind==="literal")return {type:"string",ts:JSON.stringify(string(e.token))};
    if(e.kind==="path"){
      const key=path(e.path),v=env.get(key);if(v)return v;
      const tag=this.view.variant(e.path.segments);
      ensure(tag,"unknown query value "+key);
      return {type:tag.type,ts:tag.type==="LangItem"?"LangItem."+tag.name:JSON.stringify(tag.name)};
    }
    if(e.kind==="field"){
      const base=this.read(e.base,env),type=fields.get(base.type+"."+e.key);
      ensure(!e.types.length&&type,"unsupported diagnostic field "+e.key);return {type,ts:base.ts+"."+e.key};
    }
    if(e.kind==="block")return this.read(expression(block(e)),env);
    if(e.kind==="if"&&e.no){
      const cond=expect(this.read(e.test,env),"bool"),a=this.read(e.yes,env),b=this.read(e.no,env);
      return {type:a.type,ts:"("+cond+" ? "+a.ts+" : "+expect(b,a.type)+")"};
    }
    if(e.kind==="binary"&&e.op==="+"){
      const a=expect(this.read(e.lhs,env),"BytePos"),b=expect(this.read(e.rhs,env),"BytePos");
      return {type:"BytePos",ts:"BytePos("+a+" + "+b+")"};
    }
    if(e.kind==="call"&&e.callee.kind==="path"){
      const id=path(e.callee.path),arg=e.args[0];
      ensure(e.args.length===1,"expected one argument");
      if(id==="rustc_span::BytePos"&&arg.kind==="literal"&&/^\d+$/.test(arg.token)&&Number(arg.token)<=0xffffffff)
        return {type:"BytePos",ts:String(Number(arg.token))};
      if(id==="Ok"&&arg.kind==="tuple"&&!arg.items.length)return {type:"result",ts:"Ok(undefined)"};
      if(id==="Err")return {type:"result",ts:"Err("+expect(this.read(arg,env),"ErrorGuaranteed")+")"};
    }
    if(e.kind==="call"&&e.callee.kind==="field"){
      const {base,key,types}=e.callee;
      ensure(!types.length,"unexpected type arguments");
      const obj=this.read(base,env),op=calls.get(obj.type+"."+key);
      if(!e.args.length){
        if(obj.type==="params"&&key==="iter")return {type:"iter",ts:obj.ts};
        if(obj.type.startsWith("?")&&key==="is_some")return {type:"bool",ts:obj.ts+" !== null"};
      }
      if(e.args.length===1&&e.args[0].kind==="closure"){
        const c=e.args[0],p=c.params[0];
        ensure(!c.move&&!c.result&&c.params.length===1&&p.length===1,"invalid query closure");
        if(key==="find"&&obj.type==="iter"){
          const scope=new Map(env),name=bind(scope,p[0],"param");
          return {type:"found",ts:obj.ts+".some("+name+" => "+expect(this.read(c.body,scope),"bool")+")"};
        }
        if(key==="map"&&obj.type==="found"&&p[0]==="_")
          return {type:"?string",ts:obj.ts+" ? "+expect(this.read(c.body,env),"string")+" : null"};
      }
      const args=e.args.map(a=>this.read(a,env));
      ensure(op&&op[0]===args.map(a=>a.type).join(","),"unexpected method "+key);
      return {type:op[1],ts:obj.ts+(obj.type==="Diag"?"\n    ":"")+"."+key+"("+args.map(a=>a.ts).join(", ")+")"};
    }
    if(e.kind==="macro"){
      const id=path(e.path),args=parts(e.input,true);
      if(id==="format")return {type:"string",ts:this.format(args,env)};
      if(id==="assert"&&args.length===2&&args[1].length===1)return {type:"unit",ts:"assert("+expect(this.arg(args[0],env),"bool")+", "+JSON.stringify(string(args[1][0]))+")"};
      if(id==="struct_span_code_err"){
        const [dcx,span,code,...msg]=args;
        ensure(code?.length===1,"invalid diagnostic arguments");
        this.codes.set(code[0],this.view.code(code[0]));
        return {type:"Diag",ts:expect(this.arg(dcx,env),"dcx")+".struct_span_err("+expect(this.arg(span,env),"Span")+
          ", "+this.format(msg,env)+").with_code("+code[0]+")"};
      }
    }
    throw SyntaxError("unverified diagnostic expression "+e.kind);
  }
  match(x:Extract<Expr,{kind:"match"}>,env:Env){
    ensure(x.value.kind==="tuple"&&x.arms.length,"expected tuple");
    const subjects=x.value.items.map(item=>{
      const v=this.read(item,env);
      ensure(/^\w+(\.\w+)*$/.test(v.ts),"expected immutable fields or locals");return v;
    });
    const choices=tupleCases(subjects,x.arms.map(a=>a.pattern),this.view);
    return x.arms.map(({attrs,guard,body},i)=>{
      ensure(!guard&&!attrs.length,"unexpected guard");
      const scope=new Map(env),{test,bindings}=choices[i],last=i===x.arms.length-1,code:Row=[];
      for(const [key,v] of bindings){
        ensure(!last,"last pattern needs a type guard");
        code.push("let "+bind(scope,key,v.type)+" = "+v.ts+";");
      }
      code.push(body.kind==="block"?this.body(block(body),scope):"return "+expect(this.read(body,scope),"result")+";");
      return last?code.join("\n"):"if ("+test+") {\n"+indent(code.join("\n"))+"\n}";
    }).join("\n");
  }
  body(seq:Statement[],env:Env):string{
    const out:Row=[];
    ensure(seq.length,"missing diagnostic result");
    for(const [i,s] of seq.entries()){
      ensure(!s.attrs.length&&s.kind!=="item"&&s.value,"unsupported diagnostic statement");
      const last=i===seq.length-1,v=s.value;
      if(s.kind==="let"){
        ensure(!last&&!s.annotation&&!s.otherwise&&s.pattern.length===1,"unsupported query local");
        const value=this.read(v,env);
        ensure(!["found","iter","unit","result"].includes(value.type),"invalid binding");
        out.push("let "+bind(env,s.pattern[0],value.type)+" = "+value.ts+";");
      }else if(last){
        ensure(!s.semi||v.kind==="jump","missing result");
        if(v.kind==="match")out.push(this.match(v,env));
        else{
          if(v.kind==="jump")ensure(v.op==="return"&&!v.label&&v.value,"unexpected jump");
          out.push("return "+expect(this.read(v.kind==="jump"?v.value!:v,env),"result")+";");
        }
      }else{
        ensure(s.semi,"unterminated diagnostic statement");
        out.push(expect(this.read(v,env),"unit")+";");
      }
    }
    return out.join("\n");
  }
}
export function diagnosticItems(m:Model,view:View){
  const q=new Query(view),lines:Row=[],names=new Set<string>();
  const types=new Map([["TyCtxt<'_>","TyCtxt"],["LocalDefId","LocalDefId"],["ImplTraitHeader<'_>","ImplTraitHeader"],["&TraitDef","TraitDef"]]);
  for(const d of m.items){
    const f=method(d);
    ensure(d.row[d.start]==="fn"&&d.vis&&f?.body&&!f.generics.length&&!f.predicates.length&&!f.receiver&&
      shape(f.result,"Result<(),ErrorGuaranteed>"),"expected diagnostic query");
    const name=typeName(f.name),env=new Map<string,Subject>();
    ensure(!names.has(name),"duplicate diagnostic function");names.add(name);
    bind(env,name,"function");
    const params=f.params.map(p=>{
      const t=types.get(p.type.join(""));ensure(t,"unexpected input");return bind(env,p.name,t)+": "+t;
    });
    lines.push(...d.notes,"export function "+name+"("+params.join(", ")+"): Result<void, ErrorGuaranteed> {",
      indent(q.body(new BodyReader(f.body).read(),env)),"}","");
  }
  ensure(q.codes.size,"missing error code");
  return [...[...q.codes].map(([id,n])=>"const "+id+" = "+n+";"),"",...lines];
}
export function diagnosticFunctions(m:Model,ctx:RecordIndex,debug:boolean){
  const s=ctx.scope,imports=new Set(["rustc_attr_ir::lang_items::LangItem","rustc_errors::codes::*","rustc_errors::struct_span_code_err",
    "rustc_hir::Safety","rustc_middle::ty::ImplPolarity::*","rustc_middle::ty::print::PrintTraitRefExt as _",
    "rustc_middle::ty::ImplTraitHeader","rustc_middle::ty::TraitDef","rustc_middle::ty::TyCtxt","rustc_span::ErrorGuaranteed","rustc_span::def_id::LocalDefId"]);
  for(const u of m.uses)ensure(!u.vis&&!u.extern&&(u.glob||u.local===u.path.at(-1)||u.local==="_")&&
    imports.delete(u.path.join("::")+(u.glob?"::*":u.local==="_"?" as _":"")),"unrecognized diagnostic import");
  ensure(!imports.size&&["Some","None","assert","format","Result","Ok","Err"].every(k=>s.prelude(k)),"unresolved diagnostic dependency");
  const view=diagnosticQueryInput(ctx),lines=diagnosticItems(m,view),{lang,input}=view.publish();
  return [...m.header,'import { LangItem } from "'+lang+'";',
    'import type { TyCtxt, LocalDefId, ImplTraitHeader, TraitDef, ErrorGuaranteed } from "'+input+'";',
    'import { Result, Err, Ok, assert, format } from "@rc2ts/host";',
    'import { '+(debug?"u32 as BytePos":"BytePos")+' } from "@rc2ts/compat";',"",...lines,...m.footer].join("\n").trimEnd()+"\n";
}
