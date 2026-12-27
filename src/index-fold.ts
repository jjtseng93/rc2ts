// Fold a one-edge branch to a unit terminator when its target has no
// statements. The cleanup is a separately checked Rust function projection.
import {compactGraph,indexedMethod} from "./graph-compact";
import {checkedGraph,renderPass,unitPass} from "./index-pass";
import type {Row} from "./item-syntax";
import type {RecordIndex} from "./record-index";
import {shape,requireShape} from "./record-repetitions";
import {requireOp as check} from "./visitor-index-ops";
import {substitute} from "./visitor-walker";

export function indexFold(tokens:Row,get:()=>RecordIndex){
  if(!tokens.includes("iter_enumerated")||!tokens.includes("DenseBitSet")||!tokens.includes("contains"))return;
  const pass=unitPass(tokens,get);
  if(!pass)return;
  const {ctx,scope,a,impl}=pass;
  if(!shape(impl.run.body!,`let mut @set=DenseBitSet::new_empty(@body.@field.len());
    let @table=@body.@mutable();
    for (@i,@entryVar) in @table.iter_enumerated(){
      if @entryVar.@items.is_empty() && @entryVar.@header.@kind==@choices::@outcome{
        @set.insert(@i);
      }
    }
    for @elem in @table{
      if let @choices::@branch{@target,..}=@elem.@header.@kind && @set.contains(@target){
        @elem.@header.@kind=@choices::@outcome;
      }
    }
    @module::@compact(@body)`,a))return;
  check(impl.run.params[0].name==="_","unused context");
  const view=checkedGraph(pass,["DenseBitSet",a.module]),{p,options,api}=view;
  const compact=scope.find([a.module,a.compact]);
  check(scope.find(["DenseBitSet"])?.owner.id==="rustc_index::bit_set"&&
    compact?.kind==="fn"&&compact.name===a.compact&&compact.owner.parent?.()===scope.parent?.()&&
    compact.owner.local,"fold imports");
  requireShape(indexedMethod(p.root,a.mutable),`pub fn @mutable(&mut self)->&mut IndexVec<@index,@entry<'@life>>{
    self.@field.as_mut()
  }`,a);
  const result=options.get(a.outcome),branch=options.get(a.branch);
  check(result&&!result.tuple&&!result.fields&&branch?.fields?.get(a.target)?.type.join("")===a.index,"fold variant");
  const helper=compactGraph(ctx,compact,p,a);
  ctx.provide(scope,"imports",[
    'export { '+a.policy+' } from "'+api+'";',
    'export { DenseBitSet, type '+a.index+', type '+a.bodyType+', '+a.choices+' } from "'+helper.api+'";',
    'export type { '+a.receiver+' } from "'+p.model.inputs+'";',
    'export * as '+a.module+' from "'+helper.spec+'";',""
  ].join("\n"));
  const code=(s:string)=>substitute(s,a);
  return renderPass(pass,view,"DenseBitSet, @index, @bodyType, @choices, @receiver, @policy, @module",
    before=>[code(`    @run(_: @receiver<$@life>, @body: @bodyType<$@life>) {`),
      ...before(a.set).map(s=>"        "+s),code(`        let @set = DenseBitSet.new_empty<@index>(@body.@field.len());
        let @table = @body.@field.as_mut();
        for (let [@i, @entryVar] of @table.entries()) {
            if (@entryVar.@items.is_empty() && @entryVar.@header.@kind.tag === @choices.@outcome) {
                @set.insert(@i as @index);
            }
        }
        for (let { @header } of @table) {
            if (@header.@kind.tag === @choices.@branch && @set.contains(@header.@kind.@target)) {
                @header.@kind = { tag: @choices.@outcome };
            }
        }
        @module.@compact(@body);
    }`)].join("\n"));
}
