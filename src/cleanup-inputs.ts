import {moduleSpec} from "./collection-graph";
import {binding} from "./flow-bindings";
import {indexedMethod} from "./graph-compact";
import {type checkedGraph,type UnitPass} from "./index-pass";
import {sameBinding} from "./input-shapes";
import type {RecordBinding} from "./record-index";
import {decl,formals} from "./receiver-types";
import {variants} from "./record-fields";
import {requireShape} from "./record-repetitions";
import {checkSimilarity} from "./similarity";
import {variantMap} from "./variant-map";
import {publicField} from "./visitor-body";
import {requireOp as check} from "./visitor-index-ops";
import {substitute} from "./visitor-walker";

export function cleanupInputs(pass:UnitPass,view:ReturnType<typeof checkedGraph>){
  const {ctx,a,scope}=pass,{api,p,options}=view;
  const syntax=p.graph.tags.root.owner,code=(s:string)=>substitute(s,a);
  const field=(name:string,tag:string)=>{
    const b=binding(scope,name,"enum"),v=scope.variant([name,tag]);
    check(sameBinding(b,binding(syntax,name))&&v?.owner===b.owner&&v.name===name&&v.variant===tag,"pattern "+name+"::"+tag);
    const result=variants(decl(b).row.slice(formals(b).end+1,-1),t=>
      ["type_foldable(identity)","type_visitable(ignore)"].includes(t.join(""))).get(tag);
    check(result,"variant "+tag);
    return result;
  };
  const unit=(name:string,tag:string)=>{
    const v=field(name,tag);
    check(!v.tuple&&!v.fields,"unit variant "+tag);
  };
  check(sameBinding(p.graph.tags.root,binding(scope,a.actions))&&scope.prelude("None"),"statement type");
  check(new Set([a.one,a.two,a.hint,a.coverage,a.assign]).size===5&&a.first!==a.second&&a.left!==a.right,
    "overlapping match");
  check(field(a.actions,a.one).tuple&&field(a.actions,a.two).tuple&&field(a.actions,a.hint).fields,"ignored patterns");
  const assign=field(a.actions,a.assign).tuple,ref=field(a.rvalue,a.reference).tuple,cast=field(a.rvalue,a.cast).tuple;
  check(assign?.length===1&&ref?.length===3&&cast?.length===3,"rvalue tuples");
  requireShape(assign[0],"Box<(@place<'@life>,@rvalue<'@life>)>",a);
  requireShape(ref[1],"@borrowKind",a);
  check(field(a.borrowKind,a.fake).tuple?.length===1,"nested borrow");
  requireShape(cast[0],"@castKind",a);
  const conversion=field(a.castKind,a.conversion).tuple;
  check(conversion?.length===2&&conversion[0].join("")===a.coercion,"coercion type");
  unit(a.castKind,a.replace);unit(a.coercion,a.first);unit(a.coercion,a.second);
  check(!p.graph.tags.pairs.has(a.castKind+"::"+a.conversion),"coercion representation");
  const covered=field(a.actions,a.coverage).tuple;
  check(covered?.length===1,"coverage field");
  const resolver=binding(syntax,covered[0].at(-1)!,"enum");
  const method=(b:RecordBinding,name:string,pattern:string)=>{
    const row=indexedMethod(b,name);
    requireShape(row.slice(0,row.indexOf("{")),pattern,a);
  };
  requireShape(publicField(p.graph.info.b,a.kind).type,"@actions<'@life>",a);
  method(resolver,a.removed,"pub fn @removed(&self)->bool");
  method(p.graph.info.b,a.nop,"pub fn @nop(&mut self,@dropInfo:bool)");
  for(const key of [a.left,a.right]){
    check(options.get(key)?.fields?.get(a.real)?.type.join("")===p.index.name,"branch target");
  }
  const factory=p.tags.constructors.get(a.goto);
  check(factory,"no verified branch constructor");
  // The matched arms must bind the index consumed by the constructor.
  check(factory.parameter===p.index.name,"index type");
  const blocks=binding(p.root.owner,publicField(p.root,a.field).type[0],"struct");
  requireShape(indexedMethod(blocks,a.borrow),"pub fn @borrow(&mut self)->&mut IndexVec<@index,@entry<'@life>>{&mut self.@field}",a);
  method(blocks,a.invalidate,"pub fn @invalidate(&mut self)");
  requireShape(publicField(p.root,a.locals).type,"IndexVec<@local,@localDecl<'@life>>",a);
  const local=binding(p.root.owner,a.localDecl,"struct");
  requireShape(publicField(local,a.user).type,"Option<Box<@projections>>",a);
  requireShape(publicField(p.root,a.annotations).type,"@ty::@annotationType<'@life>",a);
  const alias=p.root.owner.find([a.ty,a.annotationType]);
  check(alias?.kind==="type"&&alias.owner.local,"annotation storage");
  const d=decl(alias);
  requireShape(d.row.slice(d.start),"type @annotationType<'@life>=IndexVec<@key,@ann<'@life>>;",a);
  const vec=binding(alias.owner,"IndexVec","struct");
  check(a.raw==="raw"&&publicField(vec,a.raw).type[0]==="Vec"&&alias.owner.prelude("Vec"),"annotation vector");

  // Supply numeric tags in declaration order. Matched payloads of the
  // outer variants remain in full, including ignored operands and types.
  const choice=binding(scope,a.coercion,"enum"),coercion=decl(choice);
  const tags=variants(coercion.row.slice(formals(choice).end+1,-1));
  const tagCode="export enum "+a.coercion+" { "+[...tags.keys()].join(", ")+", }\n";
  const tagSpec=moduleSpec(choice.owner)+"/"+a.coercion;
  checkSimilarity(choice.owner.id+"::"+a.coercion+" tags",coercion.row.join(" "),tagCode);
  ctx.provide(choice.owner,"tags."+a.coercion,tagCode,tagSpec);
  const values=new Map([[a.borrowKind,new Set([a.fake])],
      [a.castKind,new Set([a.conversion,a.replace])]]);
  const actions=variantMap(ctx,p.graph.tags.root,{values,triples:new Set([a.rvalue+"::"+a.cast]),fields:new Set([a.actions,a.rvalue])});
  checkSimilarity(syntax.id+"::"+a.actions,actions.source,actions.ts);
  const actionSpec=moduleSpec(syntax)+"/"+a.actions+"/observed";
  ctx.provide(syntax,"observed."+a.actions,actions.ts,actionSpec);
  const input=ctx.inputs(scope,[
    'import type * as mir from "'+moduleSpec(p.root.owner)+'";',
    'import type { '+a.choices+' } from "'+p.tagSpec+'";',
    'import type { '+a.actions+' } from "'+actionSpec+'";',
    code(`type Coverage<$@life> = Extract<@actions<$@life>, {tag: "@coverage"}>;
type Kind<$@life> = Exclude<@actions<$@life>, Coverage<$@life>> |
    Coverage<$@life> & { @coverage: { @removed(): boolean } };
type Block<$@life> = {
    @items: { iter_mut(): { @kind: Kind<$@life>; @nop(drop: boolean): void }[] };
    @header: { @kind: @choices<$@life> };
};
export type @bodyType<$@life> = {
    @field: { @borrow(): Block<$@life>[]; @invalidate(): void };
    @annotations: { @raw: { clear(): void } };
    @locals: { @user: object | null }[];
} & mir.@bodyType<$@life>;`),""
  ].join("\n"));
  ctx.provide(scope,"imports",[
    'export type { '+a.bodyType+' } from "'+input+'";',
    'export type { '+a.receiver+' } from "'+p.model.inputs+'";',
    'export { '+a.coercion+' } from "'+tagSpec+'";',
    'export { '+a.policy+' } from "'+api+'";',
    'export { '+[a.actions,a.castKind,a.borrowKind].join(", ")+' } from "'+actionSpec+'";',
    'export { '+a.choices+' } from "'+p.tagSpec+'";',
    'export { None, matches } from "@rc2ts/flow";',""
  ].join("\n"));
}
