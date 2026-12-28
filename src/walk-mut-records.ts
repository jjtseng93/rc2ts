// Public MIR data reached by the two mutable callbacks. Derive the payload
// and its replacement independently, including the constructor arguments.
import {placeExtensions} from "./owned-projections";
import {moduleSpec} from "./collection-graph";
import {binding} from "./flow-bindings";
import {indexedMethod} from "./graph-compact";
import {sameBinding} from "./input-shapes";
import {requireShape,type Capture} from "./record-repetitions";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";
import {variantMap} from "./variant-map";
import {publicField} from "./visitor-body";
import {substitute} from "./visitor-walker";
import type {WalkBody} from "./walk-body";
import {mutableRecords,type WalkExtension} from "./walk-render";
import {enumChoices} from "./walk-types";

export function mutationInputs(c:WalkBody,a:Capture,route:Capture){
  const {ctx,w}=c,{root}=w;
  const rs=(s:string)=>substitute(s,a);
  const match=(row:string[],pattern:string)=>requireShape(row,pattern,a);
  const local=binding(root,a.locals,"struct"),values=binding(root,a.values,"enum");
  need(c.roles.get(local.name)==="struct"&&c.roles.get(values.name)==="enum"&&
    w.a.localDecl===a.locals&&w.life===a.life,"unavailable mutable inputs");
  const field=publicField(w.body,route.field);
  match(field.type,"@blocks<'@life>");
  const blocks=binding(root,a.blocks,"struct");
  need(c.roles.get(a.blocks)==="wrapper","expected mutable index wrapper");
  const get=indexedMethod(blocks,route.borrow);
  requireShape(get,"pub fn @borrow(&mut self)->&mut IndexVec<@block,@data<'@life>>{&mut self.@field}",{...route,life:a.life});
  const choices=enumChoices(values);
  const from=choices.get(a.source),to=choices.get(a.target);
  need(from?.tuple?.length===1&&to?.tuple?.length===2&&from!==to,"unexpected variant assignment");
  match(from.tuple[0],"@placeType<'@life>");
  match(to.tuple[0],"@operands<'@life>");
  match(to.tuple[1],"@mode");
  const operands=binding(root,a.operands,"enum"),mode=binding(root,a.mode,"enum");
  const ctor=enumChoices(operands).get(a.copy),unit=enumChoices(mode).get(a.flag);
  need(ctor?.tuple?.length===1&&unit&&!unit.tuple&&!unit.fields,"invalid operand construction");
  match(ctor.tuple[0],"@placeType<'@life>");
  for(const k of [a.placeType,a.operands,a.mode]){
    need(sameBinding(values.owner.find([k]),binding(root,k)),"unresolved tuple field");
  }
  need(c.roles.get(a.operands)==="enum"&&binding(root,a.placeType,"struct")&&(c.roles.get(a.placeType)==="struct"||w.schema.defs.has(a.placeType)),"unexpected variant layout");

  const info=publicField(local,a.storage);
  match(info.type,"@wrapper<Box<@infoType<'@life>>>");
  const wrapper=binding(root,a.wrapper,"enum"),b=binding(root,a.infoType,"enum");
  const test=indexedMethod(local,a.test),borrow=indexedMethod(wrapper,a.borrow),unwrap=indexedMethod(wrapper,a.unwrap);
  match(test,"pub fn @test(&self)->bool{match self.@get(){@infoType::@old=>true,_=>false,}}");
  const read=indexedMethod(local,a.get);
  match(read,"pub fn @get(&self)->&@infoType<'@life>{self.@storage.as_ref().@unwrap()}");
  match(borrow,`pub fn @borrow(&mut self)->@wrapper<&mut @t>{match self{
    @wrapper::@empty=>@wrapper::@empty,@wrapper::@some(@v)=>@wrapper::@some(@v),}}`);
  match(unwrap,`pub fn @unwrap(self)->@t{match self{
    @wrapper::@empty=>bug!("unwrapping cross-crate data"),@wrapper::@some(@v)=>@v,}}`);
  const projected=variantMap(ctx,b,{values:new Map([[a.infoType,new Set([a.unit])]]),units:true});
  need(projected.conditions.get(a.old)==="unit","invalid input discriminant");
  const spec=moduleSpec(b.owner)+"/"+b.name;
  checkSimilarity(b.owner.id+"::"+b.name,projected.source,projected.ts);
  ctx.provide(b.owner,"units."+b.name,projected.ts,spec);
  const flags=ctx.typeImport(mode.owner,[mode.name]);
  need(flags.startsWith("enum:")||flags===mode.owner.id+"::"+mode.name,"missing numeric flag");
  const extension:WalkExtension={
    bases:new Map([[w.a.bodyType,'import("'+moduleSpec(root)+'").'+w.a.bodyType+"<$"+w.life+">"]]),
    fields:new Map([[a.locals,[rs("@test(): bool;"),
      rs("@storage: { @borrow(): { @unwrap(): { value: @infoType<$@life> } } };")]]]),
    suffix:new Map([[a.values,rs(" & { @source?: @placeType<$@life> }")]]),
    wrappers:new Map([[a.blocks,route.borrow]]),
    source:[get.join(" "),["pub",a.storage,":",...info.type].join(" "),test.join(" "),borrow.join(" "),unwrap.join(" ")],
    imports(imports){
      imports.add(a.mode,flags);
      imports.add(a.infoType,spec);
      imports.compat("bool");
    },
    code:[rs("export { @mode, @infoType };"),rs(`export const @values = {
    @target<$@life>(operand: @operands<$@life>, mode: @mode): { kind: "@target", @target: [@operands<$@life>, @mode] } {
        return { kind: "@target", @target: [operand, mode] };
    },
    set<$@life>(target: { kind: string, @source?: @placeType<$@life>, @target?: [@operands<$@life>, @mode] },
        next: { kind: "@target", @target: [@operands<$@life>, @mode] }) {
        target.kind = next.kind;
        target.@source = undefined;
        target.@target = next.@target;
    },
};`),rs(`export const @operands = {
    @copy<$@life>(place: @placeType<$@life>): @operands<$@life> {
        return { tag: "@copy", payload: place };
    },
};`)]
  };
  // Extra owned-place constructors are optional for readers. A consumer
  // that requires them checks the same method group without a fallback.
  if([a.placeType,"PlaceRef","PlaceElem"].every(k=>c.roles.has(k)||w.schema.defs.has(k))){
    try{
      const group=placeExtensions(root);
      extension.source.push(group.source);
      extension.code.push(group.code);
    }catch(error){if(!(error instanceof SyntaxError))throw error;}
  }
  const data=mutableRecords(c,extension);
  checkSimilarity(root.id+"::mut",data.source,data.ts);
  const path=moduleSpec(root).slice(2)+"/mut";
  ctx.provide(root,"mut",data.ts,path);
  return path;
}
