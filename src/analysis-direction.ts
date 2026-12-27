import {directionInputs} from "./direction-inputs";
import {effectSteps} from "./direction-steps";
import {indexedEffect} from "./effect-types";
import {top} from "./fragment";
import {members} from "./receiver-types";
import {indent} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {shape,requireShape,type Capture} from "./record-repetitions";
import {groupEnd} from "./rust";
import {substitute} from "./visitor-walker";

function signature(i:number,impl:boolean){
  const effectArgs=`@analysis:&@generic,${i===2?"@body:&@module::@bodyType<'@life>,":""}
    @state:&mut @generic::@domain,@block:@index,@entryArg:&'@borrow @module::@entry<'@life>,`;
  return [
    "fn @first(@input:&@module::@entry<'_>)->@key",
    "fn @next(@idx:@key)->@key",
    ...["@apply","@visit"].map((fn,j)=>`fn ${fn}<'@borrow,'@life,@generic>(
      ${effectArgs}${j?"@vis:&mut impl @visitor<'@life,@generic>":(impl?"mut ":"")+"@send:impl FnMut(@index,&@generic::@domain)"},
    )where @generic:@analysisType<'@life>${impl?",":""}`)
  ][i];
}

function head(i:number,n:Capture){
  const args=`@analysis: @generic,${i===2?"\n    @body: @module.@bodyType<$@life>,":""}
    @state: @generic["@domain"],
    @block: @index,
    @entryArg: @module.@entry<$@life>,`;
  return substitute([
    n.statements?'@first(@input: Pick<@module.@entry<unknown>, "@statements">): @key':"@first(@input: unknown): @key",
    "@next(@idx: @key): @key",
    ...["@apply","@visit"].map((fn,j)=>`${fn}<$@borrow, $@life, @generic extends @analysisType<$@life>>(
    ${args}
    ${j?'@vis: @visitor<$@life, @generic>':'@send: (block: @index, state: @generic["@domain"]) => void'},
): void`)
  ][i],n);
}

function initial(row:string[],n:Capture){
  if(shape(row,"@tag::@early.@build(0)",n))return substitute("return @build(@tag.@early, 0);",n);
  requireShape(row,"@tag::@early.@build(@input.@statements.len())",n);
  return substitute("return @build(@tag.@early, @input.@statements.length);",n);
}

function advance(row:string[],n:Capture){
  const op=row.at(-5);
  if(op!=="+"&&op!=="-")throw SyntaxError("expected unit stride");
  requireShape(row,`match @idx.@field{
    @tag::@early=>@tag::@primary.@build(@idx.@offset),
    @tag::@primary=>@tag::@early.@build(@idx.@offset${op}1),
  }`,n);
  return substitute(`switch (@idx.@field) {
    case @tag.@early: return @build(@tag.@primary, @idx.@offset);
    case @tag.@primary: return @build(@tag.@early, usize(@idx.@offset ${op} 1));
}`,n);
}

export function analysisDirection(tokens:string[],get:()=>RecordIndex){
  if(!tokens.includes("FnMut")||!tokens.includes("trait")||!tokens.includes("predecessors"))return;
  const t:string[]=[],notes=new Map<number,string[]>();
  for(const x of tokens)if(x.startsWith("//")){
    const lines=notes.get(t.length)??[];
    lines.push(x);
    notes.set(t.length,lines);
  }else t.push(x);
  const open=top(t,"{",top(t,"trait"));
  const n=shape(t.slice(0,open),`use rustc_middle::@module::{self,@index,@location,@edgeType};
    use rustc_span::bug;
    use super::@path::@visitor;
    use super::{@analysisType,@tag,@key,@targetIndex};
    pub trait @direction`);
  if(!n)return;
  const ctx=get(),effect=indexedEffect(ctx,n.tag,n.key);
  Object.assign(n,effect.n);
  const code=(s:string)=>substitute(s,n);
  const out=[code('import { @module, @index, @location, @edgeType, bug, @visitor, @analysisType, @tag, @key, @targetIndex, @build, usize } from ')+
    JSON.stringify(ctx.relative(ctx.scope,"imports"))+';',"",code("export class @direction {")];
  let at=open+1,end=groupEnd(t,open);
  const implementations=new Map<string,string>();
  const declarations:(()=>string)[]=[];
  const defs=[...members(t.slice(0,end),open)];
  if(defs.length!==6)throw SyntaxError("unsupported directional trait members");
  requireShape(defs[0].row,"const @forward:bool;",n);
  requireShape(defs[1].row,"const @backward:bool=!Self::@forward;",n);
  for(const [i,{row}] of defs.entries()){
    if(i>=2)requireShape(row,signature(i-2,false)+";",n);
    const docs=notes.get(at)??[];
    declarations.push(()=>{
      // One dispatch type avoids a polymorphic call site when a single
      // client uses both strategies. Each concrete impl is still static.
      const fn=[n.first,n.next,n.apply,n.visit][i-2];
      const args=[[n.input],[n.idx],[n.analysis,n.body,n.state,n.block,n.entryArg,n.send],
        [n.analysis,n.state,n.block,n.entryArg,n.vis]][i-2];
      const invoke=(flag:string)=>implementations.get(flag)+"Impl."+fn+"("+args.join(", ")+")";
      const decl=i===0?code("constructor(readonly @forward: boolean) {}"):
        i===1?code("get @backward() { return !this.@forward; }"):
        head(i-2,n)+" {\n    return this."+n.forward+"\n        ? "+invoke("true")+"\n        : "+invoke("false")+";\n}";
      return indent([...docs,decl].join("\n"));
    });
    at+=row.length;
  }
  const startOfMethods=out.length;
  const seen=new Set<string>();
  while(end<t.length){
    const start=top(t,"{",end);
    const impl=shape(t.slice(end,start),"pub struct @name; impl @direction for @name",{...n});
    if(!impl||seen.has(impl.name))throw SyntaxError("unsupported direction implementation");
    seen.add(impl.name);
    out.push("",...notes.get(end)??[],"class "+typeName(impl.name)+"Impl {");
    at=start+1;
    end=groupEnd(t,start);
    const methods=[...members(t.slice(0,end),start)];
    const flag=methods.shift()?.row;
    if(!flag||!shape(flag,"const @forward:bool=@value;",impl)||!["true","false"].includes(impl.value))
      throw SyntaxError("expected directional constants");
    at+=flag.length;
    if(implementations.has(impl.value))throw SyntaxError("direction flag does not identify the implementation");
    implementations.set(impl.value,impl.name);
    out.push(code("    static get @forward() { return ")+impl.value+"; }");
    const names=new Set<string>();
    for(const {row} of methods){
      const name=typeName(row[1]),i=[n.first,n.next,n.apply,n.visit].indexOf(name);
      if(i<0||names.has(name))throw SyntaxError("invalid directional method "+name);
      names.add(name);
      const q={...n};
      delete q.input;
      const j=top(row,"{");
      requireShape(row.slice(0,j),signature(i,true),q);
      const body=row.slice(j+1,-1);
      const ts=i===0?initial(body,q):i===1?advance(body,q):effectSteps(body,q,i===3);
      for(const key of ["header","statements","blocks"])if(q[key])n[key]=q[key];
      out.push("",indent([...notes.get(at)??[],"static "+head(i,q)+" {",indent(ts),"}"].join("\n")));
      at+=row.length;
    }
    if(names.size!==4)throw SyntaxError("incomplete direction implementation");
    out.push("}");
  }
  if(seen.size!==2||!n.blocks||!n.statements||!n.header)throw SyntaxError("incomplete dataflow implementation");
  out.splice(startOfMethods,0,...declarations.map(render=>render()),"}");
  out.push("");
  for(const name of seen)out.push("export const "+name+" = new "+n.direction+"("+name+"Impl."+n.forward+");");
  directionInputs(ctx,n,effect.spec);
  return [...out,""].join("\n");
}
