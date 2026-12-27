// Owned diagnostic implementations with conditional notes. Use the
// declaration translator for field types and verify every operation against
// the resolved builder or a method supplied by an input record.
import {BodyReader,type Expr,type Statement} from "./body-syntax";
import {diagnosticState} from "./diagnostic-state";
import {binding} from "./flow-bindings";
import {type Row,parts} from "./item-syntax";
import {signature} from "./lint-handler";
import {api} from "./linked-schema";
import {indent,stringToken} from "./record-code";
import {recordFields,typeName} from "./record-fields";
import type {Declaration,RecordIndex} from "./record-index";
import {shape,type Capture} from "./record-repetitions";
import {decl,members,method} from "./receiver-types";
import {need} from "./traversal-model";

export type Owned=string|((fields:ReadonlyMap<string,string>)=>string);
type Local={type:string;value:string};

function builder(ctx:RecordIndex,d:Declaration,m:Declaration,head:Capture,constants:Map<string,string>){
  const {scope}=ctx,span=binding(scope,"Span","struct");
  const {row,start}=d;
  need(row[start+2]==="{"&&d.vis&&!d.attrs.length,"named diagnostic");
  const fields=recordFields(row.slice(start+3,-1));
  const fn=method(m);
  need(fn?.body&&m.attrs.length===1&&m.attrs[0].join("")==="track_caller"&&!m.vis&&
    shape(m.row.slice(m.start,m.row.indexOf("{")),
      "fn into_diag(self,@cx:DiagCtxtHandle<'@life>,@level:Level)->Diag<'@life>",head),"diagnostic signature");
  const body:Row=[],notes=new Map<number,Row>();
  for(const token of fn.body){
    if(token.startsWith("//"))notes.set(body.length,[...notes.get(body.length)??[],token]);
    else body.push(token);
  }
  const steps=new BodyReader(body).read();
  const first=steps.shift(),last=steps.pop();
  const tokens=(e:Expr)=>body.slice(e.at,e.end);
  const local=first&&first.kind==="let"&&!first.annotation&&!first.otherwise&&first.value&&
    !first.attrs.length&&shape(first.pattern,"mut @name");
  need(local&&first?.kind==="let"&&first.value?.kind==="call"&&tokens(first.value.callee).join("")==="Diag::new"&&
    first.value.args.length===3&&tokens(first.value.args[0]).join("")===head.cx&&tokens(first.value.args[1]).join("")===head.level&&
    last?.kind==="expr"&&!last.attrs.length&&!last.semi&&tokens(last.value).join("")===local.name,"diagnostic constructor and return");
  const name=typeName(local.name),locals=new Map<string,Local>(),reserved=new Set([name,head.cx,head.level,"Diag","msg"]);
  need(reserved.size===5,"shadowed diagnostic input");
  const find=(id:string)=>fields.get(id)?.type.join("");
  const extra=new Map<string,string>();
  const referenced=new Set<string>();
  const vars=new Set<string>();
  function message(e:Expr){
    if(e.kind==="path"){
      const item=locals.get(tokens(e).join(""));
      need(item?.type==="DiagMessage","message argument");
      return item.value;
    }
    const literal=e.kind==="macro"&&e.input.length===1&&stringToken(e.input[0]);
    need(e.kind==="macro"&&tokens(e)[0]==="msg"&&e.path.segments.length===1&&typeof literal==="string","inline diagnostic message");
    for(const ref of literal.matchAll(/\{\$(\w+)/g))referenced.add(ref[1]);
    return "msg("+JSON.stringify(literal)+")";
  }
  function value(e:Expr):Local{
    const r=tokens(e);
    const known=locals.get(r.join(""));if(known)return known;

    if(r.length===1){
      const b=scope.find(r);
      need(b?.kind==="const"&&b.name===r[0]&&b.owner.local&&!reserved.has(b.name),"diagnostic constant");
      if(b.owner===span.owner){
        signature(b.owner,"pub const "+b.name+":Span=InlineCtxt::try_new_span(0,0,0).unwrap();");
        signature(b.owner,"impl InlineCtxt{const PREFIX_VALUE:u32=0b0;");
        constants.set(b.name,"0n as 0n & Span");
        return {type:"Span",value:b.name};
      }
      const code=/^E(\d{4})$/.exec(b.name);
      need(code&&b.owner.id==="rustc_errors::codes"&&scope.find(["rustc_errors","ErrCode"])?.owner===b.owner,"error code definition");
      signature(b.owner,'pub const ${concat(E,$num)}:$crate::ErrCode=$crate::ErrCode::from_u32($num);');
      constants.set(b.name,Number(code[1])+" as ErrCode");
      return {type:"ErrCode",value:b.name};
    }
    if(r.length===3&&r[0]==="self"&&r[1]==="."){
      const type=find(r[2]);need(type,"diagnostic field "+r[2]);
      return {type,value:"this."+typeName(r[2])};
    }
    const shorter=shape(r,"self.@field.@method()");
    if(shorter&&find(shorter.field)==="Span"){
      const q=shorter.method;
      need(scope.find(["rustc_span","Span"])?.owner===span.owner,"span origin");
      const owner=span.owner.parent?.();
      signature(owner,"pub fn "+q+"(self)->Span{let span=self.data_untracked();span.with_lo(span.hi)}");
      extra.set(shorter.field,"Span & { "+q+"(): Span }");
      return {type:"Span",value:"this."+shorter.field+"."+q+"()"};
    }
    throw SyntaxError("unsupported diagnostic argument "+r.slice(0,6).join(""));
  }
  function arg(e:Expr,type:string){
    if(type==="DiagMessage")return message(e);
    const v=value(e);
    if(type==="IntoDiagArg"){
      if(v.type==="PathBuf"){
        need(scope.find(["PathBuf"])?.owner===scope.find(["std","path","PathBuf"])?.owner&&
          scope.find(["PathBuf"])?.name==="PathBuf","standard path argument");
        extra.set(tokens(e)[2],"PathBuf & { display(): string }");
        return v.value+".display()";
      }
      need(v.type==="bool"&&scope.primitive("bool")||v.type==="Symbol"&&scope.find(["Symbol"])?.symbolType,"string or boolean argument");
    }else need(v.type===type,"expected "+type);
    return v.value;
  }
  function condition(e:Expr){
    const r=tokens(e),nonempty=shape(r,"!self.@field.is_empty()");
    if(nonempty){
      need(find(nonempty.field)==="Vec<Span>"&&scope.prelude("Vec"),"diagnostic vector");
      return "this."+nonempty.field+".length !== 0";
    }
    const val=value(e);
    need(val.type==="bool"&&scope.primitive("bool"),"diagnostic condition");
    return val.value;
  }
  function branch(e:Expr,target?:string):string{
    need(e.kind==="if"&&(!target||e.no),"conditional diagnostic");
    if(e.test.kind==="binary"&&e.test.op==="&&"&&e.test.lhs.kind==="bind"){
      const lhs=e.test.lhs,pat=shape(lhs.pattern,"Some(@id)"),field=shape(tokens(lhs.value),"self.@key");
      const form=pat&&shape(tokens(e.test.rhs),"@id.@method().is_none()",pat);
      const raw=field&&fields.get(field.key)?.type,opt=raw&&shape(raw,"Option<@ty>");
      need(form&&field&&opt&&scope.prelude("Some")&&scope.prelude("Option")&&!target&&!e.no,"optional binding");
      const b=binding(scope,opt.ty,"struct"),d=decl(b),properties=recordFields(d.row.slice(d.start+3,-1));
      const op=api(b,form.method),out=shape(op.slice(0,op.indexOf("{")),"fn @method(self)->Option<@id>",{method:form.method});
      need(out&&b.owner.prelude("Option")&&b.owner.find([out.id])&&d.attrs.some(a=>a[0]==="derive"&&a.includes("Copy"))&&
        properties.get("span")?.type.join("")==="Span"&&b.owner.find(["Span"])?.owner===span.owner&&
        scope.accessible(b.owner,properties.get("span")!.vis),"optional method or field");
      const result=b.owner.find([out.id])!,spec=ctx.typeImport(result.owner,[result.name]);
      extra.set(field.key,"Option<"+opt.ty+" & { "+form.method+"(): Option<import("+JSON.stringify(spec)+")."+result.name+">; span: Span }>");
      const id=typeName(form.id);
      need(!reserved.has(id)&&!locals.has(id),"shadowed conditional value");
      locals.set(id+".span",{type:"Span",value:id+".span"});
      const yes=block(e.yes);
      locals.delete(id+".span");
      return "{\n"+indent("let "+id+" = this."+field.key+";\nif ("+id+" !== null && "+id+"."+form.method+"() === null) "+yes)+"\n}";
    }
    return "if ("+condition(e.test)+") "+block(e.yes,target)+
      (e.no?" else "+(e.no.kind==="if"?branch(e.no,target):block(e.no,target)):"");
  }
  function block(e:Expr,target?:string){
    need(e.kind==="block"&&!e.label&&!e.modifier&&(!target||e.statements.length),"diagnostic block");
    return "{\n"+indent(e.statements.map((s,i)=>statement(s,i===e.statements.length-1?target:undefined,true)).join("\n"))+"\n}";
  }
  function statement(s:Statement,target?:string,nested=false):string{
    return [...notes.get(s.at)??[],emit(s,target,nested)].join("\n");
  }
  function emit(s:Statement,target?:string,nested=false):string{
    need(!s.attrs.length&&s.kind!=="item","diagnostic statement");
    if(s.kind==="let"){
      need(!nested&&!s.annotation&&!s.otherwise&&s.pattern.length===1&&s.value?.kind==="if","conditional message binding");
      const id=typeName(s.pattern[0]);
      need(!reserved.has(id)&&!locals.has(id),"shadowed message binding");
      const check=branch(s.value,id);
      locals.set(id,{type:"DiagMessage",value:id});
      return "let "+id+": DiagMessage;\n"+check;
    }
    const e=s.value;
    if(e.kind==="if")return branch(e,target);
    if(target){
      need(!s.semi,"conditional value");
      return target+" = "+message(e)+";";
    }
    if(e.kind==="loop"){
      const item=e.pattern&&shape(e.pattern,"&@id"),collection=e.input&&shape(tokens(e.input),"&self.@key");
      need(item&&collection&&e.op==="for"&&!e.label&&find(collection.key)==="Vec<Span>"&&scope.prelude("Vec")&&
        !locals.has(item.id)&&!reserved.has(item.id),"borrowed diagnostic iterator");
      const id=typeName(item.id);
      locals.set(id,{type:"Span",value:id});
      const inner=block(e.body);
      locals.delete(id);
      return "for (const "+id+" of this."+typeName(collection.key)+") "+inner;
    }
    need(s.semi&&e.kind==="call"&&e.callee.kind==="field"&&tokens(e.callee.base).join("")===name&&
      !e.callee.types.length,"diagnostic effect");
    const key=e.callee.key;
    const signatures=new Map([["span",["Span"]],["code",["ErrCode"]],["arg",["str","IntoDiagArg"]],
      ["note",["DiagMessage"]],["help",["DiagMessage"]],["span_note",["Span","DiagMessage"]],["span_label",["Span","DiagMessage"]]]);
    const signature=signatures.get(key);
    need(signature&&e.args.length===signature.length,"unknown diagnostic operation "+key);
    const args=signature.map((type,i)=>{
      if(type!=="str")return arg(e.args[i],type);
      const v=tokens(e.args[i]),text=v.length===1&&stringToken(v[0]);
      need(typeof text==="string"&&!vars.has(text)&&!nested,"diagnostic argument name");
      vars.add(text);
      return JSON.stringify(text);
    });
    return name+"."+key+"("+args.join(", ")+");";
  }
  const args=first.value.args;
  const initial="let "+name+" = Diag.new("+head.cx+", "+head.level+", "+message(args[2])+", $at);";
  // Field paths introduced by pattern bindings are valid only inside
  // the true arm, so don't expose them in the surrounding record.
  const lines=[initial,...steps.map(s=>statement(s)),"return "+name+";"];
  need([...referenced].every(id=>vars.has(id)),"unbound message argument");
  const life="$"+head.life;
  return (types:ReadonlyMap<string,string>)=>{
    const params=[...types].map(([key,t])=>"public "+typeName(key)+": "+(extra.get(key)??t));
    return ["export class "+head.name+" {","    constructor(\n"+indent(indent(params.join(",\n")))+"\n    ) {}",
      "    into_diag<"+life+">("+head.cx+": DiagCtxtHandle<"+life+">, "+head.level+": Level, $at: Loc): Diag<"+life+"> {",
      indent(indent(lines.join("\n"))),"    }","}"].join("\n");
  };
}

export function builderModule(ctx:RecordIndex,rows:Declaration[],comments:Map<Declaration,Row>,
  pending:Row,impls:Declaration[],render:(row:Row,classes:ReadonlyMap<string,Owned>)=>string){
  if(impls.length!==1)return;
  const {scope}=ctx,e=impls[0],open=e.row.indexOf("{"),a:Capture=Object.create(null);
  if(!shape(e.row.slice(e.start,open),"impl<'@life> Diagnostic<'@life> for @name",a))return;
  const [m,...rest]=members(e.row,open);
  const d=rows.find(v=>v.row[v.start]==="struct"&&v.row[v.start+1]===a.name);
  if(!d||!m||rest.length||e.attrs.length||e.vis||!m.attrs.some(t=>t[0]==="track_caller"))return;
  const runtime=binding(scope,"Diag","struct").owner,mac=scope.macro(["msg"]);
  need(mac?.owner.local&&mac.name==="msg"&&binding(scope,"Diagnostic","trait").owner===runtime,"diagnostic builder origin");
  signature(runtime,"pub trait Diagnostic<'a>{#[must_use] #[track_caller] fn into_diag(self,dcx:DiagCtxtHandle<'a>,level:Level)->Diag<'a>;}");
  signature(mac.owner,"#[proc_macro] pub fn msg(input:TokenStream)->TokenStream{diagnostics::msg_macro(input)}");
  const group=mac.owner.child("diagnostics");
  signature(group?.child("msg_macro"),"let inline=parse_macro_input!(input as LitStr);");
  signature(group?.child("message"),"quote!{rustc_errors::DiagMessage::Inline(std::borrow::Cow::Borrowed(#message))}");
  const constants=new Map<string,string>();
  const method=builder(ctx,d,m,a,constants);
  const raw:Row=[],seen=new Set<string>(),values=new Map([
    ["Diag","rustc_errors"],["Level","rustc_errors"],["DiagCtxtHandle","rustc_errors"],["msg","rustc_errors"],
    ...[...constants].filter(([,value])=>value.startsWith("0n")).map(([name])=>[name,"rustc_span"] as [string,string])
  ]);
  for(const row of rows){
    raw.push(...comments.get(row)!);
    if(row===e)continue;
    const r=row.row;
    if(r[row.start]==="use"&&r.some(id=>values.has(id))){
      need(row.start===0&&r[2]==="::"&&r[3]==="{"&&r.at(-2)==="}","grouped diagnostic imports");
      const keep:Row=[];
      for(const part of parts(r.slice(4,-2))){
        need(part.length===1,"named diagnostic import");
        const name=part[0],from=values.get(name);
        if(!from)keep.push(name,",");
        else{
          need(!seen.has(name)&&r[1]===from,"diagnostic import origin");
          seen.add(name);
        }
      }
      if(keep.length)raw.push(...r.slice(0,4),...keep,"}",";");
    }else raw.push(...r);
  }
  need(seen.size===values.size,"unresolved diagnostic use");
  const data=render([...raw,...pending],new Map([[a.name,method]]));
  const {origin,provider}=diagnosticState(ctx);
  const imports=['export {Diag} from '+JSON.stringify(provider)+';',
    'export type {DiagCtxtHandle,Level} from '+JSON.stringify(origin)+';',
    'export type {Location as Loc, DiagMessage} from "@rc2ts/host";',
    'export function msg(inline: string) { return { inline }; }'];
  if([...constants.values()].some(t=>t.includes("ErrCode")))
    imports.push('import type {ErrCode} from '+JSON.stringify(origin)+';');
  if([...constants.values()].some(t=>t.includes("Span")))
    imports.push('import type {Span} from '+JSON.stringify(ctx.typeImport(scope,["rustc_span","Span"],true))+';');
  for(const [name,code] of constants)imports.push("export const "+name+" = "+code+";");
  ctx.provide(scope,"imports",imports.join("\n")+"\n");
  const names=["Diag","DiagCtxtHandle","Level","msg","DiagMessage","Loc",...constants.keys()];
  return 'import { '+names.join(", ")+' } from '+JSON.stringify(ctx.relative(scope,"imports"))+';\n'+data;
}
