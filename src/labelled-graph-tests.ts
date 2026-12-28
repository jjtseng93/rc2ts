import {implementationItems} from "./associated-impl-syntax";
import {print,read,type Captures} from "./choice-head";
import {distinct} from "./expansion-bridge";
import {sameBinding} from "./input-shapes";
import type {Row} from "./item-syntax";
import {graphCase} from "./labelled-graph-cases";
import {literal} from "./labelled-graph-code";
import {graphConstructors,graphView,labelLists} from "./labelled-graph-impl";
import {need} from "./traversal-model";
import type {ResolveUse} from "./use";

// Use actual slots for the two concrete GraphWalk receivers. The dispatcher
// only selects a receiver. Method bodies and defaults stay with their impls.
function adapter(a:Captures,base:string,current:string){
  const forwards=["graph_id","node_id","node_label","edge_label","node_style","edge_style","nodes","edges","source","target"].map(name=>{
    const arg=name.startsWith("node_")?"n":name.startsWith("edge_")||name==="source"||name==="target"?"e":"";
    return `    ${name}(${arg==="n"?"n: Node":arg?"e: Edge":""}) { return this.a ? this.a.${name}(${arg}) : this.b!.${name}(${arg}) }`;
  });
  return `export { assert_eq } from "@rc2ts/host"
import { Labeller } from ${JSON.stringify(base)}
import type { ${a.trivial[0]}, Node, Edge, Walk, EscWalk } from ${JSON.stringify(current)}

export type Choice<T> = { [K in keyof T]: {tag: K} & (T[K] extends number ? {len: T[K]} : {value: T[K]}) }[keyof T]
class Variant<K,T> {
    constructor(readonly tag: K, readonly value: T, readonly len: number) {}
}
${print(a,`export function @empty(len: number): @trivial { return new Variant("@empty" as const, [], len) }
export function @all(value: string[]): @trivial { return new Variant("@all" as const, value, 0) }
export function @some(value: (string|null)[]): @trivial { return new Variant("@some" as const, value, 0) }`)}
export function Some<T>(x: T) { return x }
export class Pair extends Labeller<unknown,Node,Edge> {
    constructor(readonly a: Walk<unknown>|null, readonly b: EscWalk<unknown>|null) {
        super()
        if ((a === null) === (b === null)) throw Error("one graph receiver required")
    }
${forwards.join("\n")}
}
`;
}

export function graphTests(input:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!resolve.cfg?.has("test")||
    !["GraphWalk","Labeller","LabelText","node_styles","render","test","Id","graph_id"].every(t=>input.includes(t)))return;
  const plan=implementationItems(input,["fn","impl","struct","enum","type"]);
  if(!plan||plan.items.length<=16)return;
  const ctx=resolve.recordIndex(),s=ctx.scope,parent=s.parent?.(),uses=plan.groups.flat();
  const [node,edge,make,data,wrapper,choices,alias,methods,init,wrap,id,labels,esc,walk,wrapped,output,...cases]=plan.items;
  read(node.d.row,"type Node=usize;");
  read(edge.d.row,"struct Edge{from:usize,to:usize,label:&'static str,style:Style,}");
  const makeFn=read(make.d.row,"fn @make(from:usize,to:usize,label:&'static str,style:Style)->Edge{Edge{from,to,label,style}}");
  const fields=read(data.d.row,`struct @graph{
    name:&'static str,node_labels:Vec<Option<&'static str>>,node_styles:Vec<Style>,edges:Vec<Edge>,
  }`,makeFn);
  const w=read(wrapper.d.row,"struct @wrapper{graph:@graph,}",fields);
  const labelsEnum=read(choices.d.row,`enum @labels<@L>{
    @all(Vec<@L>),@empty(usize),@some(Vec<Option<@L>>),
  }`,w);
  const a=read(alias.d.row,"type @trivial=@labels<&'static str>;",labelsEnum);
  const idFn=read(id.d.row,"fn @id<'@life>(@arg:&Node)->Id<'@life>{Id::new(format!(@@fmt,*@arg)).unwrap()}");
  const fmt=literal(idFn.fmt);
  need(fmt.split("{}").length===2&&!/[{}]/.test(fmt.replace("{}","")),"node index format");
  const testFn=read(output.d.row,`fn @testInput(@g:@graph)->io::Result<String>{
    let mut @writer=Vec::new();render(&@g,&mut @writer).unwrap();
    let mut @result=String::new();Read::read_to_string(&mut &*@writer,&mut @result)?;
    Ok(@result)
  }`,a);
  const names={...a,id:idFn.id,testInput:testFn.testInput};
  const imports=new Set(["std::io","std::io::prelude::*",a.labels[0]+"::*","super::LabelText",
    ...["EscStr","HtmlStr","LabelStr"].map(k=>"super::LabelText::"+k),
    ...["Edges","GraphWalk","Id","Labeller","Nodes","Style","render"].map(k=>"super::"+k)]);
  for(const u of uses){
    need(imports.delete(u.path.join("::")+(u.glob?"::*":""))&&(u.glob||u.local===u.path.at(-1)),"graph import");
    if(!u.glob&&u.path.length===2){
      const b=s.find([u.local]);
      need(b&&sameBinding(s.find(u.path),b),"graph binding");
    }
  }
  const reader=s.find(["Read"]);
  need(parent&&!imports.size&&reader?.kind==="trait"&&sameBinding(s.find(["std","io","Read"]),reader)&&
    s.find(["io"])?.external==="std::io"&&s.find([a.labels[0]])?.owner===s&&s.find(["LabelText"])?.owner===parent,"graph providers");
  need(s.primitive("str")&&s.primitive("usize")&&["String","Vec","Option","Some","None","Ok","Err"].every(x=>s.prelude(x))&&
    ["format","panic","assert_eq","test","vec"].every(x=>!s.macro([x])),"test prelude");
  const ts=ctx.load(parent);
  need(ts&&ts.includes("export abstract class Labeller<")&&ts.includes("export function render<")&&ts.includes("export const LabelText = impl.LabelText("),"translated graph provider");
  const selected=[...ts.matchAll(/^\s+(\w+): Cow<\w+,str>,/gm)].map(m=>m[1]).sort();
  need(selected.join()==="EscStr,HtmlStr,LabelStr"&&ts.includes("case Styles.None:"),"label coverage");
  const base=ctx.relative(parent);
  const lines=[
    print(a,'import { Some, Choice, @empty, @all, @some, Pair, assert_eq } from ')+JSON.stringify(ctx.relative(s,"api")),
    'import { Vec, format, str, Option, None, EscStr, HtmlStr, LabelStr } from '+JSON.stringify(ctx.relative(parent,"api")),
    'import { LabelText, Edges, GraphWalk, Id, Labeller, Nodes, Style, render } from '+JSON.stringify(base),
    "type usize = number"
  ];
  function add(e:typeof node,code:string){lines.push("",...plan!.notes(e.at+1),code);}
  add(node,"export type Node = usize");
  add(edge,`export interface Edge {
    from: usize,
    to: usize,
    label: str,
    style: Style,
}`);
  add(make,print(a,`function @make(from: usize, to: usize, label: str, style: Style): Edge {
    return { from, to, label, style }
}`));
  add(data,"class Record {");
  lines.push("    constructor(");
  for(const [name,t] of [["name","str"],["node_labels","Option<str>[]"],["node_styles","Style[]"],["edges","Edge[]"]]){
    lines.push(...plan.notes(data.at+data.d.row.indexOf(name)+1).map(x=>"        "+x),"        readonly "+name+": "+t+",");
  }
  lines.push("    ) {}","}");
  add(wrapper,print(a,`class Wrapper {
    constructor(readonly graph: @graph) {}
}`));
  add(choices,print(a,`interface @labels<@L> {
    @all: Array<@L>,
    @empty: usize,
    @some: Array<Option<@L>>,
}`));
  add(alias,print(a,"export type @trivial = Choice<@labels<str>>"));
  const {convert,code}=labelLists(methods.d.row,a);
  add(methods,code);
  add(init,graphConstructors(init.d.row,false,{...a,convert}));
  add(wrap,graphConstructors(wrap.d.row,true,a));
  add(id,print(idFn,`function @id<@life>(@arg: Node): Id<@life> {
    return Id.new(format(${JSON.stringify(fmt).replaceAll("@","\\u0040")}, String(@arg))).unwrap()
}`));
  for(const e of [labels,esc,walk,wrapped])add(e,graphView(e.d.row,names,e===walk||e===wrapped,e===esc||e===wrapped));
  add(output,print(testFn,`function @testInput(@g: @graph) {
    let @writer = Vec.new()
    render(new Pair(new Walk(@g), null), @writer).unwrap()
    let @result = @writer.str
    return { unwrap() { return @result } }
}`));
  const tests=cases.map(e=>{
    const trial=graphCase(e.d.row,names,ts);
    add(e,trial.code);return trial.test;
  });
  distinct([...tests,...Object.values(names).map(x=>x[0]),"Vec","Id","Style","Walk","EscWalk","Node","Edge","Pair","Some","None","render","assert_eq"]);
  ctx.provide(s,"api",adapter(a,base,ctx.relative(s)));
  return [...lines,...plan.notes(Infinity),"","if (import.meta.main) {",...tests.map(x=>"    "+x+"()"),"}",""].join("\n");
}
