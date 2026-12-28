// Lookup by derived Eq for a tagged pair of scalar words. Capture the
// complete key shape, including Hash/Eq derivation. In particular two
// different JS objects may denote the same Rust key.
import {bind,print,type Captures} from "./choice-head";
import {binding} from "./flow-bindings";
import type {Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {same} from "./query-contract";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";

export function fingerprintInputs(ctx:RecordIndex,a:Captures){
  const {scope}=ctx;
  const hash=scope.find(["FxHashMap"]);
  need(hash&&(hash.hashMap||hash.external==="rustc_hash::FxHashMap"),"hash storage");
  const key=binding(scope,a.key[0],"struct"),node=binding(scope,a.node[0],"struct"),s=node.owner;
  same(scope,"super::"+key.name,key);same(scope,"super::"+node.name,node);
  need(key.indexType&&key.indexMax,"index value");
  signature(s,`#[derive(Clone,Copy,PartialEq,Eq,Hash)]
    pub struct ${node.name}{ pub kind:DepKind,pub key_fingerprint:PackedFingerprint, }`);
  signature(s,`#[derive(Clone,Copy,Debug,PartialEq,Eq,Hash)]
    #[allow(non_camel_case_types)]#[repr(u16)]pub enum DepKind{
      $($(#[$nq_attr])* $nq_name,)* $($(#[$q_attr])* $q_name,)*
    }`);
  signature(s,"crate::queries::rustc_with_all_queries!{define_dep_nodes!}");
  signature(s,"impl fmt::Debug for "+node.name+"{");
  const packed=binding(s,"PackedFingerprint","struct");
  signature(packed.owner,`#[repr(packed)]#[derive(Eq,PartialEq,Ord,PartialOrd,Debug,Clone,Copy,Hash)]
    pub struct PackedFingerprint(Fingerprint);`);
  signature(binding(packed.owner,"Fingerprint","struct").owner,
    "#[derive(Eq,PartialEq,Ord,PartialOrd,Debug,Clone,Copy)]#[repr(C)]pub struct Fingerprint(u64,u64);");
  return 'import type { Fingerprinted } from "@rc2ts/linked";\n'+
    `export type ${key.name} = import("@rc2ts/collections").Index<"${key.name}">;
export interface ${node.name} extends Fingerprinted { debug(): string; }
`;
}

function graphInputs(ctx:RecordIndex,a:Captures){
  const {scope}=ctx,b=binding(scope,"LinkedGraph","struct"),s=b.owner;
  for(const name of ["LinkedGraph","Direction","NodeIndex",a.direction[0]]){
    const item=binding(scope,name);
    same(scope,[a.package[0],"graph",a.group[0],name].join("::"),item);
    need(item.owner===s,"mixed graph declarations");
  }
  need(scope.primitive("usize")&&["Iterator","Vec","Some","Default","Clone","vec"].every(k=>scope.prelude(k)),
    "storage prelude");
  const ts=ctx.load(s);
  need(ts?.includes("export class LinkedGraph<")&&ts.includes("export const "+a.direction[0]+": Direction =")&&
    ["add_node_with_idx","add_edge","all_nodes","all_edges","node_data","depth_traverse"].every(method=>ts.includes("public "+method+"(")),
    "missing adjacency implementation");
  signature(s,"pub struct NodeIndex(pub usize);");
  const inputs=fingerprintInputs(ctx,a);
  ctx.provide(scope,"imports",`export { type Direction, ${a.direction[0]}, LinkedGraph, NodeIndex } from ${JSON.stringify(ctx.relative(s))};
export { FingerprintMap as FxHashMap, type Unit, unit, type usize } from "@rc2ts/linked";
export type { Vec } from "@rc2ts/collections";
`+inputs);
}

export function fingerprintStore(tokens:Row,get:()=>RecordIndex){
  if(!["LinkedGraph","with_capacity","depth_traverse","filter_map","FxHashMap"].every(t=>tokens.includes(t)))return;
  const comments=new Map<number,Row>(),row:Row=[];
  for(const t of tokens){
    if(t.startsWith("//")){
      const c=comments.get(row.length)??[];c.push(t);comments.set(row.length,c);
    }else row.push(t);
  }
  const a=bind(row,`
    use @package::fx::FxHashMap;
    use @package::graph::@group::{Direction,@direction,LinkedGraph,NodeIndex};
    use super::{@node,@key};
    #[derive(Clone)]pub struct @store{
      pub @data:LinkedGraph<@node,()>,pub @ids:FxHashMap<@node,NodeIndex>,
    }
    impl @store{
      pub fn new(@size:usize)->Self{
        let @vertices=@size+@size/@@divisor;
        let @links=@@factor*@vertices;
        let @data=LinkedGraph::with_capacity(@vertices,@links);
        let @ids=FxHashMap::default();
        Self{@data,@ids}
      }
      pub fn @push(&mut self,@id:@key,@item:@node,@edges:&[@key]){
        let @source=NodeIndex(@id.as_usize());
        self.@data.add_node_with_idx(@source,@item);
        self.@ids.insert(@item,@source);
        for &@target in @edges.iter(){
          self.@data.add_edge(@source,NodeIndex(@target.as_usize()),());
        }
      }
      pub fn @nodes(&self)->Vec<&@node>{
        self.@data.all_nodes().iter().filter_map(|@entry|@entry.data.as_ref()).collect()
      }
      pub fn @pairs(&self)->Vec<(&@node,&@node)>{
        self.@data.all_edges().iter()
          .map(|@edge|(@edge.source(),@edge.target()))
          .map(|(@from,@to)|(self.@data.node_data(@from),self.@data.node_data(@to)))
          .collect()
      }
      fn @walk(&self,@start:&@node,@dir:Direction)->Vec<&@node>{
        if let Some(&@index)=self.@ids.get(@start){
          self.@data.depth_traverse(@index,@dir).map(|@idx|self.@data.node_data(@idx)).collect()
        }else{vec![]}
      }
      pub fn @reach(&self,@input:&@node)->Vec<&@node>{
        self.@walk(@input,@direction)
      }
    }
  `);
  if(!a)return;
  const ctx=get();
  graphInputs(ctx,a);
  const emit=(strings:TemplateStringsArray,...values:string[])=>strings.map((s,i)=>print(a,s)+(values[i]??"")).join("");
  const note=(name?:string)=>{
    const n=name?row.findIndex((t,i)=>t==="fn"&&row[i+1]===(name==="new"?name:a[name][0])):row.indexOf("impl");
    const pad=name?"    ":"";
    let out="";
    for(const [i,notes] of comments)if(i<=n){
      out+=notes.map(t=>pad+t+"\n").join("");comments.delete(i);
    }
    return out;
  };
  const [divisor,factor]=[a.divisor[0],a.factor[0]];
  need([divisor,factor].every(n=>/^[1-9][0-9]*$/.test(n)&&Number.isSafeInteger(Number(n))),"reservation factor");
  const ts=emit`import { FxHashMap, Direction, @direction, LinkedGraph, NodeIndex, @node, @key, usize, Vec, Unit, unit } from ${JSON.stringify(ctx.relative(ctx.scope,"imports"))};

${note()}export class @store {
    constructor(public @data: LinkedGraph<@node, Unit>, public @ids: FxHashMap<@node, NodeIndex>) {}

${note("new")}    static new(@size: usize): @store {
        const @vertices = @size + Math.floor(@size / ${divisor});
        const @links = ${factor} * @vertices;
        const @data = LinkedGraph.with_capacity<@node, Unit>(@vertices, @links);
        const @ids = FxHashMap.default<@node, NodeIndex>();
        return new @store(@data, @ids);
    }

${note("push")}    @push(@id: @key, @item: @node, @edges: readonly @key[]) {
        const self = this;
        const @source = new NodeIndex(@id);
        self.@data.add_node_with_idx(@source, @item);
        self.@ids.insert(@item, @source);
        for (const @target of @edges) {
            self.@data.add_edge(@source, new NodeIndex(@target), unit);
        }
    }

${note("nodes")}    @nodes(): Vec<@node> {
        const self = this;
        return self.@data.all_nodes().iter().filter_map(@entry => @entry.data.as_ref()).collect();
    }

${note("pairs")}    @pairs(): Vec<[@node, @node]> {
        const self = this;
        return self.@data.all_edges().iter()
            .map(@edge => [@edge.source(), @edge.target()])
            .map<[@node, @node]>(([@from, @to]) => [self.@data.node_data(@from), self.@data.node_data(@to)])
            .collect();
    }

${note("walk")}    private @walk(@start: @node, @dir: Direction): Vec<@node> {
        const self = this;
        const @index = self.@ids.get(@start);
        if (@index !== undefined) {
            return self.@data.depth_traverse(@index, @dir).map(@idx => self.@data.node_data(@idx)).collect();
        } else {
            return [];
        }
    }

${note("reach")}    @reach(@input: @node): Vec<@node> {
        return this.@walk(@input, @direction);
    }
}
`;
  return ts+[...comments.values()].flat().map(t=>t+"\n").join("");
}
