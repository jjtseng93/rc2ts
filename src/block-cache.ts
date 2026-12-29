// Per-instance, lazily populated graph indices. Match each implementation
// independently so a new method or changed invalidation policy fails closed.
import {implementationItems,type Entry} from "./associated-impl-syntax";
import {graphInputs} from "./block-cache-inputs";
import type {Row} from "./item-syntax";
import type {RecordIndex} from "./record-index";
import {methodRows,requireShape,shape,type Capture} from "./record-repetitions";
import {typeName,memberName} from "./record-fields";
import {need} from "./traversal-model";
import {substitute} from "./visitor-walker";

const results=new Map([
  ["dominators",["Dominators<BasicBlock>","Dominators<BasicBlock>"]],
  ["reverse_postorder",["[BasicBlock]","BasicBlock[]"]],
  ["predecessors",["@pred","@pred"]],
]);
const rows="IndexVec<BasicBlock,BasicBlockData<'@t>>",tsRows="IndexVec<BasicBlock,BasicBlockData<@t>>";
function cacheMethod(name:string,method:Row,a:Capture){
  const result=results.get(name);
  need(result,"unsupported cache entry "+name);
  const [rust,ts]=result;
  const start=`fn ${name}(self:&Arc<Self>,@blocks:&@owner<'_>)->&${rust}{
    debug_assert!(Arc::ptr_eq(self,&@blocks.@cache)); self.${name}.get_or_init(||`;
  const head=`    static ${name}(self:Arc<@state>,@blocks:@owner<_>): ${ts} {
        debug_assert(Arc.ptr_eq(self,@blocks.@cache));
        return self.value.${name}.get_or_init(()=>`;
  let call:string;
  if(name==="dominators"){
    requireShape(method,start+"dominators(@blocks))}",a);
    call="dominators(graph.view(@blocks,impl)))";
  }else if(name==="reverse_postorder"){
    requireShape(method,start+`{
      let mut @order:Vec<_>=Postorder::new(&@blocks.@storage,START_BLOCK,None).collect();
      @order.reverse();@order
    })}`,a);
    call=`{
            let @order = Vec.collect(Postorder.new(@blocks.@storage,START_BLOCK,None));
            @order.reverse();
            return @order;
        }).deref()`;
  }else{
    requireShape(method,start+`{
      let mut @preds=IndexVec::from_elem(SmallVec::new(),&@blocks.@storage);
      for (@bb,@data) in @blocks.@storage.iter_enumerated(){
        for @succ in @data.terminator.successors(){@preds[@succ].push(@bb);}
      }
      @preds
    })}`,a);
    call=`{
            let @preds:@pred=IndexVec.from_elem(SmallVec.new(),@blocks.@storage);
            for(let {index:@bb,value:@data} of @blocks.@storage.iter_enumerated()){
                for(let @succ of @data.terminator.successors()){
                    @preds.at(@succ).push(@bb);
                }
            }
            return @preds;
        })`;
  }
  return substitute(head+call+"\n    }",a);
}

function blockMethod(name:string,method:Row,a:Capture){
  const result=results.get(name);
  let code:string;
  if(result){
    requireShape(method,`fn ${name}(&self)->&${result[0]}{self.@cache.${name}(self)}`,a);
    code=`public ${name}():${result[1]} {
        return @state.${name}(this.@cache,this)
    }`;
  }else if(name==="new"){
    requireShape(method,`fn new(@storage:${rows})->Self{@owner{@storage,@cache:Arc::new(@state::default())}}`,a);
    code=`static new<@t>(@storage:${tsRows}):@owner<@t> {
        return Object.assign(new @owner(),{@storage,@cache:Arc.new(@state.default())});
    }`;
  }else if(name==="cfg_cache"){
    requireShape(method,"fn cfg_cache(&self)->Arc<@state>{Arc::clone(&self.@cache)}",a);
    code=`public cfg_cache():Arc<@state> {
        return Arc.clone(this.@cache);
    }`;
  }else if(name==="as_mut"||name==="as_mut_preserves_cfg"){
    const invalidate=name==="as_mut";
    requireShape(method,`fn ${name}(&mut self)->&mut ${rows}{
      ${invalidate?"self.invalidate_cfg_cache();":""} &mut self.@storage}`,a);
    code=`public ${name}():${tsRows} {
        ${invalidate?"this.invalidate_cfg_cache();\n        ":""}return this.@storage;
    }`;
  }else{
    requireShape(method,`fn invalidate_cfg_cache(&mut self){
      if let Some(@slot)=Arc::get_mut(&mut self.@cache){*@slot=@state::default();}
      else{self.@cache=Arc::new(@state::default());}
    }`,a);
    code=`public invalidate_cfg_cache() {
        let @slot=Arc.get_mut(this.@cache);
        if(@slot) {
            @slot.value=@state.default();
        }else{
            this.@cache=Arc.new(@state.default(),this.@cache)
        }
    }`;
  }
  return "    "+substitute(code,a);
}

function methods(item:Entry,a:Capture,cache:boolean,notes:(at:number)=>Row){
  const row=item.d.row,open=row.indexOf("{");
  requireShape(row.slice(0,open),cache?"impl @state":"impl<'@t> @owner<'@t>",a);
  const out:Row=[];
  let cursor=open+1;
  const impls=methodRows(row.slice(open+1,-1),memberName);
  need(impls.size===results.size+(cache?0:5),"incomplete graph implementation");
  for(const [name,method] of impls){
    cursor=row.indexOf("fn",cursor)+method.length;
    out.push(...notes(item.at+cursor).map(t=>"    "+t),(cache?cacheMethod:blockMethod)(name,method,{...a}));
  }
  return out.concat("}").join("\n");
}

function delegate(row:Row,a:Capture){
  const start="impl<'@t> ",t=" for @owner<'@t>{",i="#[inline]fn ";
  const slice="IndexSlice<BasicBlock,BasicBlockData<'@t>>";
  let trait:string,fn:string,body:string;
  if(shape(row,start+"std::ops::Deref"+t+"type Target="+slice+";"+i+"deref(&self)->&"+slice+"{&self.@storage}}",a)){
    trait="Deref";fn="deref(self):IndexSlice<BasicBlock,BasicBlockData<@t>>";body="self.@storage";
  }else if(shape(row,start+"graph::DirectedGraph"+t+"type Node=BasicBlock;"+i+"num_nodes(&self)->usize{self.@storage.len()}}",a)){
    trait="DirectedGraph";fn="num_nodes(self):usize";body="self.@storage.len()";
  }else if(shape(row,start+"graph::StartNode"+t+i+"start_node(&self)->Self::Node{START_BLOCK}}",a)){
    trait="StartNode";fn="start_node(self):BasicBlock";body="START_BLOCK";
  }else{
    const pred=row.includes("Predecessors");
    trait=pred?"Predecessors":"Successors";
    const name=trait.toLowerCase();
    const indexed=pred?"self.predecessors()[@node].iter().copied()":"self.@storage[@node].terminator.successors()";
    requireShape(row,start+"graph::"+trait+t+i+name+"(&self,@node:Self::Node)->impl Iterator<Item=Self::Node>{"+indexed+"}}",a);
    fn=name+"(self,@node:BasicBlock):Iterator<BasicBlock>";
    body=indexed.replace("[@node]",".at(@node)");
  }
  return {trait,code:substitute(`impl${trait}<@t>():graph.${trait}<@owner<@t>> { return {
    ${fn} {
        return ${body}
    }
}}`,a)};
}

function codec(row:Row,a:Capture){
  let body:string;
  if(shape(row,`impl<@s:Encoder>Encodable<@s> for @state{#[inline]fn encode(&self,@arg:&mut @s){}}`,a)){
    body="Encodable = {\n    encode<@s extends Encoder>(self:@state,@arg:@s) {}";
  }else if(shape(row,`impl<@d:Decoder>Decodable<@d> for @state{
    #[inline]fn decode(_:&mut @d)->Self{Default::default()}}`,a)){
    body="Decodable = {\n    decode<@d extends Decoder>(_:@d):@state{return @state.default()}";
  }else{
    requireShape(row,`impl StableHash for @state{#[inline]
      fn stable_hash<@h:StableHashCtxt>(&self,_:&mut @h,_:&mut StableHasher){}}`,a);
    body="StableHash = {\n    stable_hash<@h extends StableHashCtxt>(self:@state,_:@h,_hasher:StableHasher){}";
  }
  return substitute("export const "+body+"\n}",a);
}

export function blockCache(tokens:Row,get:()=>RecordIndex){
  if(!["OnceLock","invalidate_cfg_cache","ptr_eq","iter_enumerated","Postorder"].every(t=>tokens.includes(t)))return;
  const plan=implementationItems(tokens,["struct","type","impl","!"]);
  if(!plan||plan.items.length!==14)return;
  const {items,notes}=plan,[record,pred,state,fill,blocks]=items,a:Capture=Object.create(null);
  if(!shape(record.d.row,`#[derive(Clone,TyEncodable,TyDecodable,Debug,StableHash,TypeFoldable,TypeVisitable)]
    pub struct @owner<'@t>{@storage:${rows},@cache:Arc<@state>,}`,a))return;
  requireShape(pred.d.row,"pub type @pred=IndexVec<BasicBlock,SmallVec<[BasicBlock;4]>>;",a);
  requireShape(state.d.row,`#[derive(Clone,Default,Debug)]pub struct @state{
    predecessors:OnceLock<@pred>,reverse_postorder:OnceLock<Vec<BasicBlock>>,
    dominators:OnceLock<Dominators<BasicBlock>>,}`,a);
  const traverse=items[10];
  requireShape(traverse.d.row,"@macro!{@state}",a);
  const ctx=get(),{dom,walk,graph}=graphInputs(ctx,plan.groups.flat(),typeName(a.owner),typeName(a.state),typeName(a.macro));
  const code=(t:string)=>substitute(t,a);
  const before=(e:Entry)=>notes(e.at+e.d.row.length);
  const out=[`import { Arc, OnceLock } from "@rc2ts/collections";
import * as graph from "${graph}";
import { Dominators, dominators } from "${dom}";
import { StableHashCtxt, StableHasher } from "${graph}";
import { IndexSlice, IndexVec } from "${graph}";
import { Decoder, Encoder, SmallVec, Vec, None, usize, debug_assert, Iterator, ${typeName(a.macro)}, _ } from "${graph}";
import { Postorder } from "${walk}";
import { BasicBlock, BasicBlockData, START_BLOCK } from "${graph}";`,"",
    ...before(record),code(`export interface @owner<@t> {
    @storage: ${tsRows},
    @cache:Arc<@state>,
}`),...before(pred),code("export type @pred = IndexVec<BasicBlock,SmallVec<[BasicBlock,4]>>;"),"",
    ...before(state),code(`export class @state {
    predecessors = new OnceLock<@pred>();
    reverse_postorder = new OnceLock<Vec<BasicBlock>>();
    dominators = new OnceLock<Dominators<BasicBlock>>();
    static default(){return new @state()}`),"",
    methods(fill,a,true,notes),"",...notes(blocks.at+1),code("export class @owner<@t> {\n    private constructor(){}"),
    methods(blocks,a,false,notes),"export const impl={"];
  const seen=new Set<string>();
  for(const item of items.slice(5,10)){
    const step=delegate(item.d.row,{...a});
    need(!seen.has(step.trait),"duplicate graph operation");
    seen.add(step.trait);
    out.push(...before(item),step.code+(seen.size===5?"":","));
  }
  out.push("}","",...before(traverse),code("export const traversal = @macro(@state);"),"");
  for(const item of items.slice(11)){
    const text=codec(item.d.row,{...a}),name=text.split(" ")[2];
    need(!seen.has(name),"duplicate cache operation");
    seen.add(name);
    out.push(...before(item),text);
  }
  return out.concat(...notes(Infinity),"").join("\n");
}
