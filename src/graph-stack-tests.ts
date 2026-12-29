import {basename} from "node:path";
import {inside,print,read} from "./choice-head";
import {definition,distinct} from "./expansion-bridge";
import {benchCase,componentCase} from "./graph-stack-cases";
import type {Row} from "./item-syntax";
import {readFileSync} from "node:fs";
import {typeName} from "./record-fields";
import {configuredItems,itemEnd,rustTokens} from "./rust";
import {need} from "./traversal-model";
import type {ResolveUse} from "./use";
import {visitorSource} from "./visitor-source";

function grammar(t:Row){
  const start=t.findIndex((k,i)=>k==="#"&&["test","bench"].includes(t[i+2]));
  need(start>0,"graph cases");
  const a=read(t.slice(0,start),`extern crate test;
use super::*;
use crate::graph::tests::TestGraph;
#[derive(Copy, Clone, Debug)]
struct @Max(usize);
struct @Maxes(IndexVec<usize, @Max>, fn(usize) -> usize);
type @Alias = Sccs<usize, usize>;
impl Annotations<usize> for @Maxes {
    fn new(&self, element: usize) -> @Max {
        @Max(self.1(element))
    }
    fn annotate_scc(&mut self, scc: usize, annotation: @Max) {
        let i = self.0.push(annotation);
        assert!(i == scc);
    }
    type Ann = @Max;
    type SccIdx = usize;
}
impl @Maxes {
    fn annotation(&self, scc: usize) -> @Max {
        self.0[scc]
    }
    fn new(mapping: fn(usize) -> usize) -> Self {
        Self(IndexVec::new(), mapping)
    }
}
impl Annotation for @Max {
    fn update_scc(&mut self, other: &Self) {
        self.0 = self.0.max(other.0);
    }
    fn update_reachable(&mut self, other: &Self) {
        self.0 = self.0.max(other.0);
    }
}
impl PartialEq<usize> for @Max {
    fn eq(&self, other: &usize) -> bool {
        &self.0 == other
    }
}
#[derive(Copy, Clone, Debug)]
struct @MinMax {
    min: usize,
    max: usize,
}
struct @Bounds(IndexVec<usize, @MinMax>, fn(usize) -> @MinMax);
impl @Bounds {
    fn annotation(&self, scc: usize) -> @MinMax {
        self.0[scc]
    }
}
impl Annotations<usize> for @Bounds {
    fn new(&self, element: usize) -> @MinMax {
        self.1(element)
    }
    fn annotate_scc(&mut self, scc: usize, annotation: @MinMax) {
        let i = self.0.push(annotation);
        assert!(i == scc);
    }
    type Ann = @MinMax;
    type SccIdx = usize;
}
impl Annotation for @MinMax {
    fn update_scc(&mut self, other: &Self) {
        self.min = self.min.min(other.min);
        self.max = self.max.max(other.max);
    }
    fn update_reachable(&mut self, _other: &Self) {}
}`);
  const cases:{name:string;bench:boolean;body:Row}[]=[];
  for(let i=start;i<t.length;){
    const bench=t[i+2]==="bench";
    const end=itemEnd(t,i+4);
    const f=read(t.slice(i,end),bench?"#[bench]fn @caseName(b:&mut test::Bencher)@@body":"#[test]fn @caseName()@@body");
    cases.push({name:typeName(f.caseName[0]),bench,body:inside(f.body)});
    i=end;
  }
  return {a,cases};
}

// Keep the diagrams next to the graph literals. Interior block comments
// can contain nested comments, so quote the original lines separately.
function sourceTokens(source:string,cfg:ReadonlySet<string>){
  const offsets:number[]=[],tokens=rustTokens(source,true,offsets),out:Row=[];
  let pos=0;
  for(let i=0;i<=tokens.length;i++){
    const end=offsets[i]??source.length,gap=source.slice(pos,end).trim();
    if(gap){
      need(gap.startsWith("/*")&&gap.endsWith("*/"),"invalid graph trivia");
      for(const line of gap.split(/\r?\n/))out.push(("// "+line).trimEnd());
    }
    if(i<tokens.length){
      out.push(tokens[i]);pos=end+tokens[i].length;
    }
  }
  return configuredItems(out,cfg).tokens;
}

export function graphStackTests(source:string,tokens:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!resolve.cfg?.has("test")||
    !["extern","test","TestGraph","Sccs","new_with_annotation","IndexVec","Annotations"].every(k=>tokens.includes(k)))return;
  const {a,cases,notes,emit}=visitorSource(sourceTokens(source,resolve.cfg),grammar);
  distinct([...cases.map(c=>c.name),...Object.values(a).map(v=>v[0]),"Sccs","Annotation","Annotations","assert","IndexVec",
    "Adapter","TestGraph","usize","Usize","assert_eq","mapping","TypeError","Math","Array"]);
  const ctx=resolve.recordIndex(),s=ctx.scope,parent=s.parent?.(),collections="@rc2ts/collections";
  need(parent&&s.find(["Sccs"])?.owner===parent&&["Annotation","Annotations"].every(n=>s.find([n])?.owner===parent)&&
    ctx.load(parent)?.includes("export class Sccs<"),"component provider");
  definition(s,"IndexVec","struct","rustc_index::vec");
  const graph=definition(s,"TestGraph","struct","rustc_data_structures::graph::tests");
  need(ctx.load(graph)?.includes("export class TestGraph "),"graph fixture");
  const bench=s.find(["test","Bencher"]);
  need(bench?.kind==="struct"&&bench.owner.id==="test::bench","test harness");
  const benchTokens=rustTokens(readFileSync(bench.owner.file,"utf8"));
  const signature=rustTokens("pub fn iter<T,F>(&mut self,mut inner:F)where F:FnMut()->T,");
  need(benchTokens.some((t,i)=>t==="pub"&&signature.every((word,j)=>benchTokens[i+j]===word)),"test::Bencher.iter");
  const base=basename(s.file,".rs");
  // Only the generic dictionary packing and dispatch live in the adapter.
  // Type-only imports keep the test module out of the runtime dependency graph.
  ctx.provide(s,"inputs",print(a,`import type {@Maxes,@Bounds,@Max,@MinMax} from "./${base}"
import type {Key} from "#collections"
export class IndexVec<K extends number,V>{
    private data:V[]=[]
    constructor(private key:Key<K>){}
    static new<K extends number,V>(key:Key<K>){return new IndexVec<K,V>(key)}
    push(v:V){let n=this.key.new(this.data.length);this.data.push(v);return n}
    at(i:K){let x=this.data.at(i);if(x===undefined)throw RangeError();return x}
}
class TaggedMetric {
    constructor(readonly first:@Max|null,readonly second:@MinMax|null){}
    copy(){return new TaggedMetric(this.first?.copy()??null,this.second?.copy()??null) as this}
    update_scc(other:TaggedMetric){
        if(!(other instanceof TaggedMetric))throw TypeError()
        if(this.first!==null&&other.first!==null)this.first.update_scc(other.first)
        else if(this.second!==null&&other.second!==null)this.second.update_scc(other.second)
        else throw TypeError()
    }
    update_reachable(other:TaggedMetric){
        if(!(other instanceof TaggedMetric))throw TypeError()
        if(this.first!==null&&other.first!==null)this.first.update_reachable(other.first)
        else if(this.second!==null&&other.second!==null)this.second.update_reachable(other.second)
        else throw TypeError()
    }
}
export class Adapter {
    constructor(readonly left:@Maxes|null,readonly right:@Bounds|null){}
    declare Ann:TaggedMetric
    declare SccIdx:number
    new(n:number){return this.left?new TaggedMetric(this.left.new(n),null):new TaggedMetric(null,this.right!.new(n))}
    annotate_scc(i:number,x:TaggedMetric){
        if(!(x instanceof TaggedMetric))throw TypeError()
        if(this.left!==null&&x.first!==null)this.left.annotate_scc(i,x.first)
        else if(this.right!==null&&x.second!==null)this.right.annotate_scc(i,x.second)
        else throw TypeError()
    }
}
`).replace("#collections",collections));
  let code=emit`${notes(0,"extern")}import {Sccs, type Annotation, type Annotations} from "${ctx.relative(parent)}"
import {assert} from "${ctx.relative(parent,"inputs")}"
import {IndexVec,Adapter} from "./${base}.inputs"
import {TestGraph} from "${ctx.relative(graph)}"
import {Usize,usize,checkIndexed as assert_eq} from "${collections}"

function mapping(entries:[usize,usize][],otherwise?:usize){
    return (n:usize)=>{
        for(let [key,value] of entries)if(n===key)return value
        return otherwise??n
    }
}
${notes(0,"struct","Max")}export class @Max implements Annotation{
    constructor(public value:usize){}
    copy(){return new @Max(this.value) as this}
    update_scc(other:@Max){if(!(other instanceof @Max))throw TypeError();this.value=Math.max(this.value,other.value)}
    update_reachable(other:@Max){if(!(other instanceof @Max))throw TypeError();this.value=Math.max(this.value,other.value)}
    eq(other:usize){return this.value===other}
}
${notes(0,"struct","Maxes")}export class @Maxes implements Annotations<usize>{
    constructor(readonly data:IndexVec<usize,@Max>,readonly mapping:(n:usize)=>usize){}
    new(element:usize){return new @Max(this.mapping(element))}
    annotate_scc(scc:usize,annotation:@Max){
        let i=this.data.push(annotation)
        assert(i===scc)
    }
    declare Ann:@Max
    declare SccIdx:usize
    annotation(scc:usize){const a=this.data.at(scc);if(!(a instanceof @Max))throw TypeError();return new @Max(a.value)}
    static new(mapping:(n:usize)=>usize){return new @Maxes(IndexVec.new(Usize),mapping)}
}
${notes(0,"type","Alias")}type @Alias=Sccs<usize,usize>
${notes(0,"struct","MinMax")}export class @MinMax implements Annotation{
    constructor(public min:usize,public max:usize){}
    copy(){return new @MinMax(this.min,this.max) as this}
    update_scc(other:@MinMax){if(!(other instanceof @MinMax))throw TypeError();
        this.min=Math.min(this.min,other.min)
        this.max=Math.max(this.max,other.max)
    }
    update_reachable(_other:@MinMax){}
}
${notes(0,"struct","Bounds")}export class @Bounds implements Annotations<usize>{
    constructor(readonly data:IndexVec<usize,@MinMax>,readonly mapping:(n:usize)=>@MinMax){}
    annotation(scc:usize){const a=this.data.at(scc);if(!(a instanceof @MinMax))throw TypeError();return new @MinMax(a.min,a.max)}
    new(element:usize){return this.mapping(element)}
    annotate_scc(scc:usize,annotation:@MinMax){
        let i=this.data.push(annotation)
        assert(i===scc)
    }
    declare Ann:@MinMax
    declare SccIdx:usize
}
`;
  for(const c of cases){
    code+=notes(0,"fn",c.name)+"export function "+c.name+(c.bench?"(b:{iter(body:()=>void):void})":"()")+" {\n";
    const lines=c.bench?benchCase(c.body,a):componentCase(c.body,a);
    code+=notes(4,c.body[0])+lines.map(l=>"    "+l+"\n").join("")+"}\n";
  }
  return code+notes(0);
}
