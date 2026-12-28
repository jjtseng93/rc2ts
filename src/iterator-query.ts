// Lower typed chains of reverse projections and fallible map closures.
// Rust iterator adaptors own their inputs; only accept an unbroken chain
// from the producer through the consuming min_by_key call.
import {ensure} from "./body-inputs";
import type {bodyItems} from "./body-module";
import {BodyReader,type Expr,type Path,type Statement} from "./body-syntax";
import {parts,type Row} from "./item-syntax";
import {iteratorInput} from "./iterator-input";
import {method} from "./receiver-types";
import {indent,stringToken} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {shape} from "./record-repetitions";

type Model=ReturnType<typeof bodyItems>;
type View=Pick<ReturnType<typeof iteratorInput>,"projection"|"kinds"|"reexport">;
type Value={ts:string;type:string};
type Env=Map<string,Value>;
const reserved=["None","Some","Option","debug","matches","main","HasLocalDecls","TyCtxt","Align","Place","AdtDef"];
const operations=new Map<string,[string,string]>([
  ["Place.ty",["decls,TyCtxt","PlaceTy"]],["PlaceRef.ty",["decls,TyCtxt","PlaceTy"]],
  ["Place.iter_projections",["","iterator"]],["iterator.rev",["","rev"]],
  ["Ty.ty_adt_def",["","?AdtDef"]],["Ty.kind",["","TyKind"]],["AdtDef.repr",["","repr"]],
  ["TyCtxt.layout_of",["input","result"]],["TyCtxt.struct_tail_for_codegen",["Ty,TypingEnv","Ty"]],
  ["TypingEnv.as_query_input",["Ty","input"]],["layout.is_sized",["","bool"]],["Align.bytes",["","u64"]],
]);
const fields=new Map([["PlaceTy.ty","Ty"],["repr.pack","?Align"],["layout.align","Align"]]);
function single(p:Path){
  ensure(!p.qualifier&&p.segments.length===1&&!p.args[0].length,"expected local name");
  return p.segments[0];
}
function parse(r:Row){
  const seq=new BodyReader(r).read(),v=seq[0];
  ensure(seq.length===1&&v.kind==="expr"&&!v.attrs.length&&!v.semi,"expected single expression");
  return v.value;
}
function block(v:Expr){
  ensure(v.kind==="block"&&!v.modifier&&!v.label,"expected ordinary block");return v.statements;
}
function expect(v:Value,t:string){
  ensure(v.type===t,"expected "+t+", got "+v.type);return v.ts;
}
function pair(pattern:Row){
  ensure(pattern.length===5&&pattern[0]==="("&&pattern[2]===","&&pattern[4]===")","expected tuple pattern");
  return [pattern[1],pattern[3]];
}
class Query{
  constructor(readonly view:View,readonly signatures:Map<string,string>,readonly tuple:string){}
  bind(env:Env,name:string,type:string,ts=name){
    ensure(!env.has(name)&&!reserved.includes(name)&&!this.signatures.has(name),"shadowed binding "+name);
    env.set(typeName(name),{type,ts});
  }
  matches(input:Row,env:Env){
    const [subject,row,...rest]=parts(input);
    ensure(subject&&row&&!rest.length,"unsupported matches arguments");
    const v=this.value(parse(subject),env),ty=v.type==="TyKind";
    ensure(ty||v.type==="PlaceElem","expected tag input");
    const choices:Row=[];
    for(let i=0;i<row.length;){
      const j=row.indexOf("|",i),pattern=row.slice(i,j<0?undefined:j),base=ty?"ty":"ProjectionElem";
      const tag=(shape(pattern,base+"::@tag")??shape(pattern,base+"::@tag(..)"))?.tag;
      const entry=tag&&(ty?this.view.kinds:this.view.projection).get(tag);
      ensure(entry&&!entry.fields&&Boolean(entry.tuple)===(pattern.length!==3)&&(!ty||this.view.reexport(tag)),"unverified tag pattern");
      choices.push(JSON.stringify(tag));i=j<0?row.length:j+1;
    }
    ensure(choices.length,"missing tag");return {type:"bool",ts:"matches("+[v.ts,...choices].join(", ")+")"};
  }
  adaptor(env:Env,base:Value,key:string,arg:Expr){
    ensure(arg.kind==="closure"&&!arg.move&&!arg.result&&arg.params.length===1,"expected tuple closure");
    const [a,b]=pair(arg.params[0]),scope=new Map(env),min=key==="min_by_key",take=key==="take_while";
    ensure(min?base.type==="filtered":take?base.type==="rev":key==="filter_map"&&base.type==="taken","invalid iterator chain");
    if(a!=="_")this.bind(scope,a,min?"&AdtDef":"PlaceRef");
    if(b!=="_")this.bind(scope,b,min?"&Align":"PlaceElem");
    ensure(a!=="_"||b!=="_","ignored closure arguments");
    const start=base.ts+"\n    ."+key+(min||take?"":"<"+this.tuple+">")+"((["+a+", "+b+"]) => ";
    if(take)return {type:"taken",ts:start+expect(this.value(arg.body,scope),"bool")+")"};
    if(min)return {type:"?pair",ts:start+expect(this.value(arg.body,scope),"Align")+".bytes())"};
    return {type:"filtered",ts:start+"{\n"+indent(indent(this.body(block(arg.body),scope)))+"\n    })"};
  }
  value(v:Expr,env:Env):Value{
    if(v.kind==="path"){
      const name=single(v.path);
      if(name==="None")return {type:"?pair",ts:"None"};
      const r=env.get(name);ensure(r,"unknown binding "+name);return r;
    }
    if(v.kind==="field"){
      const base=this.value(v.base,env),type=fields.get(base.type+"."+v.key);
      ensure(type&&!v.types.length,"unsupported field "+v.key);
      return {type,ts:base.ts+"."+v.key};
    }
    if(v.kind==="call"){
      const callee=v.callee;
      if(callee.kind==="field"){
        const base=this.value(callee.base,env),key=callee.key;
        ensure(!callee.types.length,"unexpected method arguments");
        if(v.args.length===1&&v.args[0].kind==="closure")return this.adaptor(env,base,key,v.args[0]);
        const op=operations.get(base.type+"."+key),args=v.args.map(a=>this.value(a,env));
        ensure(op&&op[0]===args.map(a=>a.type).join(","),"unexpected operation "+key);
        return {type:op[1],ts:base.ts+"."+key+"("+args.map(a=>a.ts).join(", ")+")"};
      }
      ensure(callee.kind==="path","unexpected call target");
      const name=single(callee.path),local=env.get(name);
      if(name==="Some"){
        const pair=v.args[0];
        ensure(v.args.length===1&&pair.kind==="tuple"&&pair.items.length===2,"unexpected Some payload");
        const [a,b]=pair.items.map(x=>this.value(x,env));
        return {type:"?pair",ts:"Some(["+expect(a,"AdtDef")+", "+expect(b,"Align")+"])"};
      }
      if(local){
        ensure(!v.args.length&&local.type.startsWith("fn:"),"expected zero-argument closure");
        return {type:local.type.slice(3),ts:local.ts+"()"};
      }
      const args=v.args.map(a=>this.value(a,env));
      ensure(this.signatures.get(name)===args.map(a=>a.type).join(","),"unexpected query arguments");
      return {type:"?pair",ts:name+"("+args.map(a=>a.ts).join(", ")+")"};
    }
    if(v.kind==="macro"&&single(v.path)==="matches")return this.matches(v.input,env);
    if(v.kind==="group"){
      const inner=this.value(v.inner,env);return {type:inner.type,ts:"("+inner.ts+")"};
    }
    if(v.kind==="unary"){
      const arg=this.value(v.value,env);
      if(v.op==="!")return {type:"bool",ts:"!"+expect(arg,"bool")};
      if(v.op==="*")return {type:"Align",ts:expect(arg,"&Align")};
    }
    if(v.kind==="binary"){
      const a=this.value(v.lhs,env),b=this.value(v.rhs,env),op=" "+v.op+" ";
      if(v.op==="&&"||v.op==="||")return {type:"bool",ts:expect(a,"bool")+op+expect(b,"bool")};
      if(["<","<=",">",">="].includes(v.op))return {type:"bool",ts:expect(a,"Align")+".bytes()"+op+expect(b,"Align")+".bytes()"};
    }
    throw SyntaxError("unsupported iterator expression "+v.kind);
  }
  trace(input:Row,env:Env){
    const [msg,...rest]=parts(input),text=msg&&stringToken(msg[0]);
    ensure(msg?.length===1&&text!==undefined&&rest.length,"invalid trace");
    const args=rest.map(r=>this.value(parse(r),env));
    const format=text.match(/\{(:\?)?\}/g);
    ensure(format?.length===args.length&&!/[{}]/.test(text.replaceAll(/\{(:\?)?\}/g,""))&&
      args.every((a,i)=>format[i]==="{}"?a.type==="u64":a.type==="Place"),"unsupported debug format");
    return "debug("+JSON.stringify(text)+")?.("+(args.length===1?args[0].ts:"["+args.map(a=>a.ts).join(", ")+"]")+");";
  }
  body(seq:Statement[],env:Env):string{
    const lines:Row=[];
    for(const [i,st] of seq.entries()){
      const last=i===seq.length-1;
      ensure(!st.attrs.length&&st.kind!=="item","unexpected query attribute or item");
      if(st.kind==="let"){
        ensure(!last&&st.value&&!st.annotation,"expected query binding");
        const v=st.value;
        if(st.otherwise){
          const p=shape(st.pattern,"Some((@a,@b))");
          ensure(p,"unsupported option pattern");
          const tmp="$"+p.b;
          lines.push("let "+tmp+" = "+expect(this.value(v,env),"?pair")+";",
            "if (!"+tmp+") {",indent(this.body(block(st.otherwise),new Map(env))),"}","let ["+p.a+", "+p.b+"] = "+tmp+";");
          this.bind(env,p.a,"AdtDef");this.bind(env,p.b,"Align");
          continue;
        }
        const name=st.pattern[0];
        ensure(st.pattern.length===1,"unsupported query pattern");
        if(v.kind==="closure"){
          ensure(!v.params.length&&!v.result&&!v.move,"unsupported closure");
          const r=this.value(v.body,env);
          ensure(["Ty","bool","Align"].includes(r.type),"invalid closure result");
          this.bind(env,name,"fn:"+r.type);lines.push("let "+name+" = () => "+r.ts+";");
        }else{
          const r=this.value(v.kind==="try"?v.value:v,env);
          ensure(v.kind==="try"?["?AdtDef","?Align"].includes(r.type):["Ty","Align","AdtDef","bool","u64"].includes(r.type),"unsupported local type");
          this.bind(env,name,v.kind==="try"?r.type.slice(1):r.type);
          lines.push("let "+name+" = "+r.ts+";");
          if(v.kind==="try")lines.push("if (!"+name+") return None;");
        }
        continue;
      }
      const v=st.value;
      if(!last){
        ensure(st.semi&&v.kind==="macro"&&single(v.path)==="debug","unsupported query statement");
        lines.push(this.trace(v.input,env));continue;
      }
      if(v.kind==="match"){
        const [a,b]=v.arms,p=a&&shape(a.pattern,"Ok(@name)");
        ensure(!st.semi&&p&&v.arms.length===2&&!a.attrs.length&&!b.attrs.length&&shape(b.pattern,"_")&&!b.guard,"unexpected result match");
        const name=p.name,yes=new Map(env);
        this.bind(yes,name,"layout",name+".value");
        const guard=a.guard?" && ("+expect(this.value(a.guard,yes),"bool")+")":"";
        lines.push("let "+name+" = "+expect(this.value(v.value,env),"result")+";",
          "if ("+name+".ok"+guard+") {",indent(this.body(block(a.body),yes)),"} else {",indent(this.body(block(b.body),new Map(env))),"}");
      }else{
        ensure(!st.semi||v.kind==="jump","missing tail value");
        if(v.kind==="jump")ensure(v.op==="return"&&v.value&&!v.label,"invalid query return");
        lines.push("return "+expect(this.value(v.kind==="jump"?v.value!:v,env),"?pair")+";");
      }
    }
    ensure(lines.length,"empty query");return lines.join("\n");
  }
}
export function iteratorItems(m:Model,view:View){
  const signatures=new Map<string,string>();
  const functions=m.items.map(d=>{
    const f=method(d);
    ensure(f?.body&&d.vis&&d.row[d.start]==="fn"&&!f.receiver&&f.generics.length===2&&
      f.generics[0][0]==="'"&&f.generics[0].length===2&&f.generics[1].length===1,"expected single-bound function");
    const life=typeName(f.generics[0][1]),l=typeName(f.generics[1][0]),g="<$"+life+">",r="<'"+life+">";
    const name=typeName(f.name),tuple="[AdtDef"+g+", Align]";
    ensure(f.predicates.length===1&&shape(f.predicates[0],l+":HasLocalDecls"+r)&&
      shape(f.result,"Option<(AdtDef"+r+",Align)>")&&!signatures.has(name)&&
      ![...reserved,"ty",l].includes(name)&&![...reserved,"ty"].includes(l),"unexpected query signature");
    const vars=new Map([["TyCtxt"+r,["TyCtxt","TyCtxt"+g]],["&"+l,["decls",l]],
      ["ty::TypingEnv"+r,["TypingEnv","ty.TypingEnv"+g]],["Place"+r,["Place","Place"+g]]]);
    const params=f.params.map(p=>{
      const pair=vars.get(p.type.join(""));
      ensure(pair,"unexpected query parameter");return {name:p.name,type:pair[0],ts:p.name+": "+pair[1]};
    });
    signatures.set(name,params.map(p=>p.type).join(","));
    const header="export function "+name+"<$"+life+", "+l+" extends HasLocalDecls"+g+">("+
      params.map(p=>p.ts).join(", ")+"): Option<"+tuple+"> {";
    return {params,header,tuple,notes:d.notes,body:f.body};
  });
  return functions.flatMap(({params,header,tuple,body,notes})=>{
    const query=new Query(view,signatures,tuple),env=new Map<string,Value>();
    for(const p of params)query.bind(env,p.name,p.type);
    return [...notes,header,indent(query.body(new BodyReader(body).read(),env)),"}",""];
  });
}
export function iteratorQueries(m:Model,ctx:RecordIndex){
  const s=ctx.scope,imports=new Map([["Align","rustc_abi::Align"],["ty","rustc_middle::ty"],["TyCtxt","rustc_middle::ty::TyCtxt"],
    ["AdtDef","rustc_middle::ty::AdtDef"],["debug","tracing::debug"]]);
  const mir=new Set(["Place","HasLocalDecls","ProjectionElem"]);
  for(const u of m.uses){
    const path=u.path.join("::");
    ensure(!u.vis&&!u.extern,"unsupported projection export");
    if(u.glob){
      ensure(path==="rustc_middle::mir"&&mir.size===3,"unverified projection glob");
      mir.clear();
    }else if(path==="rustc_middle::mir::"+u.local&&mir.delete(u.local))continue;
    else ensure(imports.get(u.local)===path&&imports.delete(u.local),"unverified import "+path);
  }
  const used=(name:string)=>m.items.some(({row})=>row.some((v,i)=>v===name&&row[i+1]==="!"));
  const debug=used("debug"),tags=used("matches");
  ensure(!mir.size&&imports.size===Number(!debug)&&
    (debug?!imports.has("debug")&&s.macro(["debug"])?.owner.registry?.startsWith("tracing-"):imports.has("debug"))&&
    ["Some","None","Option","Ok","matches"].every(k=>s.prelude(k)),"unresolved projection helpers");
  const view=iteratorInput(ctx),lines=iteratorItems(m,view);
  const helpers=[...debug?["debug"]:[],"Some","None","Option",...tags?["matches"]:[]];
  return [...m.header,'import type { Align, Place, HasLocalDecls, ty, AdtDef, TyCtxt } from "'+view.publish()+'";',
    'import { '+helpers.join(", ")+' } from "@rc2ts/host";',"",...lines,...m.footer].join("\n").trimEnd()+"\n";
}
