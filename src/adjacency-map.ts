// Project the type of a supplied graph partition and a supplied integer
// iterator. Sorting, group boundaries, traversal and filtering remain in
// the caller. The graph and search implementation are translated modules.
import {bind,print,type Captures} from "./choice-head";
import {binding} from "./flow-bindings";
import {indexedConstModel} from "./indexed-const";
import {members} from "./receiver-types";
import {collections} from "./collection-types";
import {signature} from "./lint-handler";
import {same} from "./query-contract";
import {testProviderTokens,type RecordScope,type RecordIndex} from "./record-index";
import type {Row} from "./item-syntax";
import {typeName} from "./record-fields";
import {traversalAdapter} from "./traversal-forward";
import {need} from "./traversal-model";
import {readDirective,type Directives} from "./use";

function inputMethod(ctx:RecordIndex,owner:RecordScope,header:string,method:string){
  const found=owner.source().implementations.filter(({row,start})=>{
    const open=row.indexOf("{",start);
    if(!bind(row.slice(start,open),header))return false;
    return [...members(row,open)].some(({row,start,vis})=>ctx.scope.accessible(owner,vis)&&
      bind(row.slice(start,row.indexOf("{",start)),method));
  });
  need(found.length===1,"unresolved graph input "+method);
}

function resolve(ctx:RecordIndex,d:Directives,a:Captures){
  const {scope}=ctx;
  const names=new Set(["Range","FxIndexMap","FxIndexSet",a.module[0],a.graphType[0],a.value[0],a.key[0],a.partition[0],a.values[0]]);
  for(const u of d.uses){
    need(!u.vis&&!u.glob&&!u.extern&&u.local===u.path.at(-1)&&names.delete(u.local),"grouped adjacency import");
    if(u.local==="Range"){
      need([u.path,[u.local]].every(path=>scope.find(path)?.external==="core::ops::range::Range"),"range type");
    }else same(scope,u.path.join("::"),binding(scope,u.local));
  }
  need(!names.size&&!d.modules.length&&scope.primitive("usize")&&["Iterator","Vec","Default"].every(k=>scope.prelude(k)),"storage prelude");
  signature(binding(scope,"FxIndexMap","type").owner,"pub type FxIndexMap<K,V>=indexmap::IndexMap<K,V,FxBuildHasher>;");
  signature(binding(scope,"FxIndexSet","type").owner,"pub type FxIndexSet<V>=indexmap::IndexSet<V,FxBuildHasher>;");
  const node=binding(scope,a.value[0],"struct"),key=binding(scope,a.key[0],"struct");
  need(node.indexType&&key.indexType&&scope.orderedIndex?.([key.name]),"ordered index pair");
  const v=binding(scope,a.values[0],"struct"),alias=binding(scope,a.partition[0],"type"),owner=alias.owner;
  const g=binding(scope,a.graphType[0],"struct");
  const def=owner.source().items.get(alias.name)!;
  const info=bind(def.row.slice(def.start),"type @partition=@groups<@value,@key>;",a);
  need(info,"partition alias");
  const groups=binding(owner,info.groups[0],"struct");
  same(owner,node.name,node);same(owner,key.name,key);same(groups.owner,g.name,g);same(v.owner,node.name,node);
  const header=print(info,"impl<N:Idx,S:Idx+Ord> @groups<N,S>");
  inputMethod(ctx,groups.owner,header,print(a,"fn @lookup(&self,")+"@arg:N)->S");
  inputMethod(ctx,groups.owner,header,print(a,"fn @reverse(&self)->@graphType<S>"));
  inputMethod(ctx,v.owner,print(a,"impl<'tcx> @values<'tcx>"),print(a,"fn @iter(&self)->impl Iterator<Item=@value>+'static"));
  const mod=binding(scope,a.module[0],"mod"),parent=mod.owner.child(mod.name);
  need(parent&&g.owner.parent?.()===parent&&groups.owner.parent?.()===parent,"graph crate");
  const {forward,bound}=traversalAdapter(ctx,parent,a.search[0]);
  const {layout,contracts}=indexedConstModel(testProviderTokens(g.owner),g.owner);
  need(layout.type===g.name&&bound==="Successors"&&contracts.bindings.has(bound)&&
    ctx.load(g.owner)?.includes("export class "+bound+"<"),"graph successor adapter");
  const path=ctx.relative(g.owner);
  const spec=ctx.inputs(scope,`import type { Index, IndexStream } from "@rc2ts/collections";
import type { ${g.name} } from ${JSON.stringify(path)};
`+print(a,`export type @value = Index<"@value">;
export type @key = Index<"@key">;
export interface @partition {
    @lookup(region: @value): @key;
    @reverse(): @graphType<@key>;
}
export interface @values {
    @iter(): IndexStream<@value>;
}
`));
  forward.publish();
  return {path,spec,adapter:forward.path};
}

export function adjacencyMap(tokens:Row,get:()=>RecordIndex){
  if(!["chunk_by","flat_map","map_or","FxIndexSet","FxIndexMap","sort"].every(t=>tokens.includes(t)))return;
  const d:Directives={uses:[],modules:[]},clean:Row=[],comments=new Map<string,string[]>();
  let pending:Row=[];
  for(const t of tokens){
    if(t.startsWith("//")){pending.push(t);continue;}
    if(pending.length){
      const notes=comments.get(t)??[];
      notes.push(...pending);comments.set(t,notes);pending=[];
    }
    clean.push(t);
  }
  let pos=0;
  while(clean[pos]==="use"){
    const end=readDirective(clean,pos,d);
    need(end>pos,"invalid collection import");pos=end;
  }
  const a=bind(clean.slice(pos),`
    pub(crate) struct @name{
      @graph:@graphType<@key>,
      @ranges:FxIndexMap<@key,Range<usize>>,
      @data:Vec<@value>,
    }
    impl @name{
      pub(super) fn @build(@input:&@partition,@data:&@values<'_>,)->Self{
        let @graph=@input.@reverse();
        let mut @pairs=@data.@iter().map(|@item|(@input.@lookup(@item),@item)).collect::<Vec<_>>();
        @pairs.sort();
        let @data=@pairs.iter().map(|&(_,@item)|@item).collect();
        let mut @ranges=FxIndexMap::default();
        let mut @start=0;
        for @chunk in @pairs.chunk_by(|&(@left,_),&(@right,_)|@left==@right){
          let (@k,_)=@chunk[0];
          @ranges.insert(@k,@start..@start+@chunk.len());
          @start+=@chunk.len();
        }
        @name{@graph,@ranges,@data}
      }
      pub(super) fn @walk(&self,@first:@key)->impl Iterator<Item=@value>{
        let mut @seen=FxIndexSet::default();
        @module::@search(&self.@graph,@first)
          .flat_map(move |@id|{
            self.@ranges.get(&@id).map_or(&[][..],|@bounds|&self.@data[@bounds.clone()])
          }).copied().filter(move |@v|@seen.insert(*@v))
      }
    }`);
  if(!a)return;
  const {path,spec,adapter}=resolve(get(),d,a);
  a.storage=[typeName(a.name[0])+"Data"];
  a.param=[typeName(a.data[0])+"_"];
  const note=([id]:Row)=>{
    const group=comments.get(id)??[];
    comments.delete(id);
    return group.map(line=>"    "+line+"\n").join("");
  };
  const render=(strings:TemplateStringsArray,...args:string[])=>strings.map((s,i)=>print(a,s)+(args[i]??"")).join("");
  const code=render`import { Range, Lookup as FxIndexMap, Unique as FxIndexSet, Vec, usize } from ${JSON.stringify(collections)};
import * as @module from ${JSON.stringify(adapter)};
import { @graphType, Successors } from ${JSON.stringify(path)};
import type { @value, @key, @partition, @values } from ${JSON.stringify(spec)};

interface @storage {
    @graph: @graphType<@key>,
${note(a.ranges)}    @ranges: FxIndexMap<@key, Range<usize>>,
${note(a.data)}    @data: Vec<@value>,
}

export class @name {
    constructor(private self: @storage) {}
    static @build(
        @input: @partition,
        @param: @values,
    ) {
        let @graph = @input.@reverse();
        let @pairs = @param.@iter()
            .map(@item => [@input.@lookup(@item), @item] as const).collect();
        @pairs.sort();
        let @data = @pairs.iter().map(([_, @item]) => @item).collect();
        let @ranges = FxIndexMap.default<@key, Range<usize>>();
        let @start = 0;
        for (const @chunk of @pairs.chunk_by(([@left, _], [@right, _2]) => @left === @right)) {
            let [@k, _] = @chunk.at(0)!;
            @ranges.insert(@k, Range(@start, @start + @chunk.length));
            @start += @chunk.length;
        }
        return new @name({ @graph, @ranges, @data });
    }

${note(["pub"])}    @walk(@first: @key) {
        const { self } = this;
        let @seen = FxIndexSet.default<@value>();
        return @module.@search(new Successors(self.@graph), @first)
            .flat_map(@id => {
                return self.@ranges
                    .get(@id)
                    .map_or([], @bounds => self.@data.slice(@bounds.start, @bounds.end));
            })
            .copied()
            .filter(@v => @seen.insert(@v));
    }
}`;
  return [code,...[...comments.values()].flat(),...pending].join("\n").trimEnd()+"\n";
}
