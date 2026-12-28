// A renderer can use associated node/edge types and trait defaults without
// erasing the source implementations of style selection or label escaping.
import {implementationItems,type Entry} from "./associated-impl-syntax";
import {sameBinding} from "./input-shapes";
import type {Row} from "./item-syntax";
import {labelApi,styleMethods,variants} from "./labelled-graph-code";
import {aliases,graphWalk,identifierClass,labeller,labelMethods,labelVariants,replaceCharacters,type Notes} from "./labelled-graph-text";
import {renderer} from "./labelled-graph-render";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";

export function labelledGraphs(tokens:Row,get:()=>RecordIndex){
  if(!["Labeller","GraphWalk","LabelText","Style","RenderOption","render_opts"].every(k=>tokens.includes(k)))return;
  const plan=implementationItems(tokens,["enum","trait","type","struct","fn","impl"]);
  if(!plan||plan.items.length!==15)return;
  const [labels,styling,colors,style,id,ctor,defaults,escape,methods,nodes,edges,walk,options,render,custom]=plan.items;
  const ctx=get(),s=ctx.scope,names=new Set(["std::borrow::Cow","std::io","std::io::prelude::*","LabelText::*"]);
  for(const u of plan.groups.flat()){
    need(names.delete(u.path.join("::")+(u.glob?"::*":"")),"graph import");
    if(!u.glob){
      const b=s.find([u.local]);
      need(b&&u.local===u.path.at(-1)&&sameBinding(s.find(u.path),b),"graph name");
    }
  }
  const writer=s.find(["Write"]);
  need(!names.size&&s.find(["Cow"])?.external==="alloc::borrow::Cow"&&s.find(["io"])?.external==="std::io"&&
    writer&&writer.kind==="trait"&&sameBinding(s.find(["std","io","Write"]),writer)&&s.find(["LabelText"])?.owner===s,"graph bindings");
  need(["write","writeln","format"].every(k=>!s.macro([k]))&&s.primitive("str")&&s.primitive("char")&&["Option","Some","None","Result","Ok","Err","Vec","String","Clone","FnMut","Into"].every(x=>s.prelude(x)),"graph prelude");
  const styleTags=variants(styling,"Style",true,"FillColor"),fill=variants(colors,"FillColor",true);
  const opts=variants(options,"RenderOption",false,"String");
  const {names:tags,life}=labelVariants(labels),api=JSON.stringify(ctx.relative(s,"api"));
  const out=[...plan.notes(1),
    "import { Cow, io, Result, Ok, Err, Write, Vec, write, writeln, escape_default, impl, char, str, Option, None, format, "+tags.join(", ")+" } from "+api];
  const commentsByIndex:string[]=[];
  function before(e:Entry){
    out.push("",...plan!.notes(e.at+1));
    let pos=0;
    const notes:Notes=(token,depth=0)=>{
      const i=e.d.row.indexOf(token,pos);
      need(i>=0,"comment position "+token);
      pos=i+1;
      return plan!.notes(e.at+pos).map(c=>{
        commentsByIndex.push("    ".repeat(depth)+c+"\n");
        return "\0"+(commentsByIndex.length-1)+"\0";
      }).join("");
    };
    return notes;
  }
  const comments=before(labels);
  out.push("export type LabelText<"+life+"> = impl.Label<{");
  for(const tag of tags)out.push(comments(tag,1)+"    "+tag+": Cow<"+life+",str>,");
  out.push("}>");
  before(styling);out.push("export enum Styles { "+styleTags.tags.join(", ")+" }");
  before(colors);out.push("export enum FillColor { "+fill.tags.join(", ")+" }");
  before(style);out.push(styleMethods(style,styleTags));
  before(id);out.push(identifierClass(id,ctor,before(ctor)));
  out.push(labeller(defaults,before(defaults),tags,styleTags));
  before(escape);out.push(replaceCharacters(escape));
  out.push(labelMethods(methods,tags,before(methods)));
  before(nodes);out.push(aliases(nodes,"Nodes"));
  before(edges);out.push(aliases(edges,"Edges"));
  out.push(graphWalk(walk,before(walk)));
  before(options);
  out.push("export type RenderOption = impl.Enum<"+opts.unit.map(t=>JSON.stringify(t)).join(" | ")+", { "+opts.data+": string }>",
    "export const RenderOption = impl.RenderOption");
  out.push(renderer(render,false,styleTags,fill,opts,before(render)));
  out.push(renderer(custom,true,styleTags,fill,opts,before(custom)));
  ctx.provide(s,"api",labelApi(ctx.relative(s),styleTags,opts,tags,fill));
  return [...out,...plan.notes(Infinity),""].join("\n").replace(/\0(\d+)\0/g,(_,n)=>commentsByIndex[Number(n)]);
}
