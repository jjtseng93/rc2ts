// Rust formatting over Option, slice patterns, immutable Cow and borrowed
// layout records. Check every field, call and format slot before publishing.
import {ensure} from "./body-inputs";
import type {bodyItems} from "./body-module";
import {BodyReader,type Expr,type Path,type Statement} from "./body-syntax";
import {parts,type Row} from "./item-syntax";
import {method} from "./receiver-types";
import {indent,stringToken} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {shape} from "./record-repetitions";
import {widthInput} from "./width-input";

type Model=ReturnType<typeof bodyItems>;
type View=Pick<ReturnType<typeof widthInput>,"local"|"value">;
type Binding={ts:string;type:string};
type Env=Map<string,Binding>;
const reserved=["format","Cow","joinDisplay","main","String","Value","Local","PassMode","TyAndLayout","CPlace","FunctionCx","mir"];
function path(p:Path){
  ensure(!p.qualifier&&p.args.every(t=>!t.length),"unexpected path parameters");
  return p.segments.join("::");
}
function binding(env:Env,name:string){
  const v=env.get(name);ensure(v,"unbound operand "+name);return v;
}
function define(env:Env,name:string,type:string,ts=typeName(name)){
  ensure(!reserved.includes(name)&&!env.has(name),"shadowed identifier "+name);
  env.set(name,{ts,type});return ts;
}
function expect(v:Binding,type:string){
  ensure(v.type===type,"expected "+type+", got "+v.type);return v.ts;
}
function parse(r:Row){
  const seq=new BodyReader(r).read(),s=seq[0];
  ensure(seq.length===1&&s.kind==="expr"&&!s.attrs.length&&!s.semi,"expected format argument");
  return s.value;
}
function block(v:Expr){
  ensure(v.kind==="block"&&!v.label&&!v.modifier,"unsupported block");return v.statements;
}
function literal(t:string){
  const value=stringToken(t);ensure(value!==undefined&&value.isWellFormed(),"invalid string");return value;
}
const field=new Map([["FunctionCx.clif_comments","CommentWriter"],["TyAndLayout.ty","Ty"],
  ["TyAndLayout.layout","Layout"],["Layout.0","Interned"],["Interned.0","LayoutData"]]);
const methods=new Map([["FunctionCx.add_global_comment","unit"],["CommentWriter.enabled","bool"],["String.to_string","String"],
  ["CPlace.layout","TyAndLayout"],["CPlace.debug_comment","pair"],["Size.bytes","u64"],["Align.bytes","u64"],["String.is_empty","bool"]]);

class Output{
  readonly helpers=new Set<string>();
  constructor(readonly view:View){}
  argument(row:Row,env:Env){
    // This is the only iterator form accepted here; both the projection
    // function and collection target are checked, including the separator.
    const join=shape(row.slice(0,-2),"@id.iter().map(ToString::to_string).collect::<Vec<_>>().join(");
    if(join&&row.at(-1)===")"){
      const values=expect(binding(env,join.id),"slice");
      this.helpers.add("joinDisplay");
      return {type:"String",ts:"joinDisplay("+values+", "+JSON.stringify(this.view.value)+", "+JSON.stringify(literal(row.at(-2)!))+")"};
    }
    return this.value(parse(row),env);
  }
  format(input:Row,env:Env):Binding{
    const [fmt,...args]=parts(input,true);
    ensure(fmt?.length===1,"expected format literal");
    const text=literal(fmt[0]),values=[JSON.stringify(text)];
    let end=0;
    // Require each explicit argument exactly once and in evaluation order.
    for(const match of text.matchAll(/\{(\w*)(?::(\?|[<>]?[1-9]\d{0,3}))?\}/g)){
      const [,key,spec]=match,row=args[values.length-1];
      ensure(!/[{}]/.test(text.slice(end,match.index))&&row,"invalid format slots");
      end=match.index+match[0].length;
      if(key)ensure(row[0]===key&&row[1]==="=","named argument mismatch");
      const {type,ts}=this.argument(key?row.slice(2):row,env);
      if(spec==="?"&&(type==="PassMode"||type==="Ty"))values.push(ts+".debug()");
      else if(type==="Value"||type==="Local"&&spec==="?"){
        ensure(!spec||spec==="?","width requires entity formatter");
        values.push(JSON.stringify(type==="Value"?this.view.value:this.view.local)+" + "+ts);
      }else{
        ensure(["u64","usize"].includes(type)||type==="String"&&spec!=="?","unsupported format operand "+type);
        values.push(ts);
      }
    }
    ensure(!/[{}]/.test(text.slice(end))&&args.length===values.length-1,"unused format argument");
    this.helpers.add("formatWidth as format");
    return {type:"String",ts:"format("+values.join(", ")+")"};
  }
  value(v:Expr,env:Env):Binding{
    if(v.kind==="literal")return {type:"String",ts:JSON.stringify(literal(v.token))};
    if(v.kind==="path")return binding(env,path(v.path));
    if(v.kind==="field"){
      const base=this.value(v.base,env),type=field.get(base.type+"."+v.key);
      ensure(type&&!v.types.length,"unverified field "+v.key);
      return {type,ts:base.ts+(v.key==="0"?"":"."+v.key)};
    }
    if(v.kind==="call"){
      const op=v.callee;
      if(op.kind==="path"){
        const name=path(op.path);
        if(name==="String::new"&&!v.args.length)return {type:"String",ts:'""'};
        ensure(["Cow::Owned","Cow::Borrowed"].includes(name)&&v.args.length===1,"unverified constructor");
        this.helpers.add("Cow");
        return {type:"String",ts:name.replace("::",".")+"("+expect(this.value(v.args[0],env),"String")+")"};
      }
      ensure(op.kind==="field"&&!op.types.length,"unverified call");
      const base=this.value(op.base,env),type=methods.get(base.type+"."+op.key);
      ensure(type&&v.args.length===Number(type==="unit"),"invalid operation "+op.key);
      const arg=v.args.length?expect(this.value(v.args[0],env),"String"):"";
      return {type,ts:op.key==="to_string"?base.ts:op.key==="is_empty"?"!"+base.ts:base.ts+"."+op.key+"("+arg+")"};
    }
    if(v.kind==="macro"&&path(v.path)==="format")return this.format(v.input,env);
    if(v.kind==="unary"&&v.op==="!")return {type:"bool",ts:"!"+expect(this.value(v.value,env),"bool")};
    if(v.kind==="block"){
      const seq=block(v),s=seq[0];
      ensure(seq.length===1&&!s.attrs.length&&s.kind==="expr"&&!s.semi,"invalid formatting block");return this.value(s.value,env);
    }
    if(v.kind==="if"&&v.no){
      const test=v.test,branch=new Map(env);
      let cond:string;
      if(test.kind==="bind"){
        const p=shape(test.pattern,"Some(@x)"),src=this.value(test.value,env);
        ensure(test.value.kind==="path"&&p&&["?Local","?usize"].includes(src.type),"expected Some binding");
        branch.set(typeName(p.x),{ts:src.ts,type:src.type.slice(1)});cond=src.ts+" !== null";
      }else cond=expect(this.value(test,env),"bool");
      return {type:"String",ts:cond+" ? "+expect(this.value(v.yes,branch),"String")+" : "+expect(this.value(v.no,env),"String")};
    }
    throw SyntaxError("unsupported output expression "+v.kind);
  }
  slices(v:Extract<Expr,{kind:"match"}>,env:Env,name:string){
    ensure(v.value.kind==="path"&&v.arms.length,"expected slice match");
    const slice=expect(this.value(v.value,env),"slice"),cases:Row=[],sizes=new Set<number>();
    for(const [i,arm] of v.arms.entries()){
      const scope=new Map(env),p=arm.pattern;
      ensure(!arm.guard&&!arm.attrs.length,"guarded slice pattern");
      if(i===v.arms.length-1){
        ensure(p.length===1,"missing catch-all");
        if(p[0]!=="_")scope.set(typeName(p[0]),{type:"slice",ts:slice});
        cases.push("default: "+name+" = "+expect(this.value(arm.body,scope),"String")+";");
      }else{
        ensure(p[0]==="["&&p.at(-1)==="]","unsupported slice pattern");
        const ids=parts(p.slice(1,-1)).map(r=>{ensure(r.length===1,"expected slice binding");return define(scope,r[0],"Value");});
        ensure(!sizes.has(ids.length),"duplicate slice length");sizes.add(ids.length);
        const vars=ids.length?"let ["+ids.join(", ")+"] = "+slice+"; ":"";
        const code=vars+name+" = "+expect(this.value(arm.body,scope),"String")+"; break;";
        cases.push("case "+ids.length+": "+(vars?"{ "+code+" }":code));
      }
    }
    return "let "+name+": string;\nswitch ("+slice+".length) {\n"+indent(cases.join("\n"))+"\n}";
  }
  statements(seq:Statement[],env:Env):string{
    const lines:Row=[];
    for(const [i,s] of seq.entries()){
      ensure(!s.attrs.length&&s.kind!=="item"&&s.value,"invalid formatting statement");
      const v=s.value;
      if(s.kind==="expr"){
        if(v.kind==="if"&&!v.no){
          const cond=expect(this.value(v.test,env),"bool");
          const code=this.statements(block(v.yes),new Map(env));
          lines.push("if ("+cond+") {\n"+indent(code)+"\n}");
        }else if(v.kind==="jump"&&v.op==="return"&&!v.label&&!v.value&&i===seq.length-1)lines.push("return;");
        else lines.push(expect(this.value(v,env),"unit")+";");
        continue;
      }
      ensure(!s.annotation&&!s.otherwise,"invalid formatting binding");
      const p=s.pattern;
      if(p.length===1){
        const key=typeName(p[0]),ts=(env.has(key)?"$":"")+key;
        ensure(!reserved.includes(key)&&![...env.values()].some(a=>a.ts===ts),"shadowed local");
        if(v.kind==="match")lines.push(this.slices(v,env,ts));
        else lines.push("let "+ts+" = "+expect(this.value(v,env),"String")+";");
        env.set(key,{type:"String",ts});
        continue;
      }
      const value=this.value(v,env),tuple=shape(p,"(@a,@b)");
      if(tuple&&value.type==="pair"){
        const keys=[tuple.a,tuple.b].map(k=>define(env,k,"String"));
        lines.push("let ["+keys.join(", ")+"] = "+value.ts+";");
      }else{
        const a=value.type==="TyAndLayout"&&shape(p,"TyAndLayout{@a,@b}"),b=value.type==="LayoutData"&&shape(p,"rustc_abi::LayoutData{@a,@b,..}");
        const vars=a||b;ensure(vars,"unsupported record pattern");
        const types=new Map(a?[["ty","Ty"],["layout","Layout"]]:[["size","Size"],["align","Align"]]);
        const keys=[vars.a,vars.b].map(k=>{
          const type=types.get(k);ensure(type,"unknown layout field");return define(env,k,type);
        });
        lines.push("let { "+keys.join(", ")+" } = "+value.ts+";");
      }
    }
    return lines.join("\n");
  }
}
export function widthItems(m:Model,view:View){
  const out=new Output(view),lines:Row=[],imports=new Set<string>(),seen=new Set(reserved);
  for(const d of m.items){
    const f=method(d);
    ensure(f?.body&&d.vis&&d.row[d.start]==="fn"&&!f.result.length&&!f.receiver&&!f.predicates.length&&f.generics.length<=1,"expected unit function");
    const life=f.generics[0],name=typeName(f.name);
    ensure(!seen.has(name)&&(!life||life.length===2&&life[0]==="'"),"unexpected function");seen.add(name);
    const g=life?"<$"+typeName(life[1])+">":"",r=life?life[1]:"_",env=new Map<string,Binding>();
    const types=new Map<string,[string,string,string?]>([
      ["&mutFunctionCx<'_,'_,'"+r+">",["FunctionCx","FunctionCx"+g,"FunctionCx"]],["&str",["String","string"]],
      ["Option<mir::Local>",["?Local","mir.Local | null","mir"]],["Option<usize>",["?usize","number | null"]],
      ["&[Value]",["slice","readonly Value[]","Value"]],["&PassMode",["PassMode","PassMode","PassMode"]],
      ["TyAndLayout<'"+r+">",["TyAndLayout","TyAndLayout"+(g||"<unknown>"),"TyAndLayout"]],
      ["CPlace<'"+r+">",["CPlace","CPlace"+(g||"<unknown>"),"CPlace"]],["Local",["Local","Local","Local"]]
    ]);
    const params=f.params.map(p=>{
      const t=types.get(p.type.join(""));
      ensure(t,"unknown formatting input");
      if(t[2])imports.add(t[2]);
      return define(env,p.name,t[0])+": "+t[1];
    });
    lines.push(...d.notes,"export function "+name+g+"("+params.join(", ")+") {",
      indent(out.statements(new BodyReader(f.body).read(),env)),"}","");
  }
  return {lines,imports,helpers:out.helpers};
}
export function widthFunctions(m:Model,ctx:RecordIndex){
  const s=ctx.scope,imports=new Set(["std::borrow::Cow","rustc_target::callconv::PassMode","crate::prelude::*"]);
  for(const u of m.uses)ensure(!u.vis&&!u.extern&&(u.glob||u.local===u.path.at(-1))&&
    imports.delete(u.path.join("::")+(u.glob?"::*":"")),"unresolved formatting import");
  ensure(!imports.size&&["Some","Option","String","ToString","Vec","format"].every(k=>s.prelude(k))&&s.primitive("usize"),"unresolved formatting helpers");
  const view=widthInput(ctx),output=widthItems(m,view);
  ensure(output.helpers.has("Cow")&&output.imports.has("PassMode"),"unused formatting imports");
  return [...m.header,'import { '+[...output.helpers].join(", ")+' } from "@rc2ts/host";',
    'import type { '+[...output.imports].join(", ")+' } from "'+view.publish()+'";',"",...output.lines,...m.footer].join("\n").trimEnd()+"\n";
}
