import {dirname} from "node:path";
// A private sibling helper is executable only after its real macro arms
// and dependencies have been resolved. Publish it as a measured slice.
import {choiceDiagnostics} from "./choice-diagnostics";
import {bind,inside,print,read} from "./choice-head";
import {binding} from "./flow-bindings";
import {parts} from "./item-syntax";
import {listedPatterns} from "./lint-find";
import {signature} from "./lint-handler";
import {typeName} from "./record-fields";
import type {RecordScope} from "./record-index";
import {projectionUses} from "./record-projection";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";
import type {Values} from "./trait-values";

export function listLookup(v:Values,id:string,expected:RecordScope|undefined,context:RecordScope){
  const {ctx}=v;
  const b=binding(ctx.scope,id,"fn"),owner=b.owner,d=owner.source().items.get(id);
  need(d&&!d.attrs.length&&ctx.scope.accessible(owner,d.vis),"sibling helper visibility");
  const a=read(d.row.slice(d.start),`fn @fn(@cx:&FinalizeCheckContext<'_, '_>,@span:Span){
    if @cx.target==Target::@target&&!find_attr!@@args{
      @cx.emit_err(@issue{@span,span:@cx.target_span});
    }
  }`,{fn:[id]});
  const message=binding(owner,a.issue[0],"struct"),target=binding(owner,"Target","enum");
  const targetModel=v.graph.lookup(target).model?.members.get(a.target[0]);
  need(targetModel&&!targetModel.args.length&&target.owner===ctx.scope.find(["Target"])?.owner,"target case");
  const diag=message.owner;
  need((!expected||expected===diag)&&owner.find(["FinalizeCheckContext"])?.owner===context&&
    owner.find(["Span"])?.owner===context.find(["Span"])?.owner,"checked helper inputs");
  signature(diag,print(a,"pub(crate) struct @issue{#[primary_span]pub @span:Span,"));
  const args=inside(a.args,"("),pattern=read(args,"@cx.parsed_attrs,@@@patterns",a).patterns;
  const kinds=listedPatterns(owner,"find_attr",args,print(a,"@cx.parsed_attrs"),pattern.join(" "),"()");
  const names:string[]=[],values:string[]=[];
  for(const row of parts(pattern.map(t=>t==="|"?",":t))){
    const record=bind(row,"@key{..}"),key=typeName((record??read(row,"@key")).key[0]);
    const variant=kinds.get(key);
    need(variant&&!variant.tuple&&!!record===!!variant.fields&&!names.includes(key)&&!owner.find([key]),"attribute match");
    names.push(key);
    values.push("export const "+key+" = "+[...kinds.keys()].indexOf(key)+";");
  }
  const imported=["find_attr","Target","Span","FinalizeCheckContext",message.name];
  const uses=projectionUses(owner,new Map(imported.map(id=>[id,{id,value:true}])),undefined,u=>
    imported.filter(key=>{const found=owner.find([...u.path,key]);return !!found&&found.owner===owner.find([key])?.owner;}));
  need(uses.order.length===imported.length&&imported.every(k=>uses.order.includes(k)),"attribute helper imports");
  ctx.provide(owner,id+".imports",`import { Target } from ${JSON.stringify(v.imports.get("Target")!.spec)};
export { Target };
type Span = import(${JSON.stringify(v.imports.get("Span")!.spec)}).Span;
export type { Span };
${choiceDiagnostics(diag.source().items,[message.name])}
type Attribute = { readonly tag: 0; readonly v0: number | { readonly tag: number } } | { readonly tag: 1 | 2 };
export type FinalizeCheckContext = import(${JSON.stringify(v.imports.get("FinalizeCheckContext")!.spec)}).FinalizeCheckContext & {
    readonly target: Target;
    readonly target_span: Span;
    readonly parsed_attrs: readonly Attribute[];
    emit_err(diag: Event): import(${JSON.stringify(ctx.typeImport(binding(context,"AttrErrorGuaranteed").owner,["AttrErrorGuaranteed"]))}).AttrErrorGuaranteed;
};
${values.join("\n")}
export function find_attr(attrs: readonly Attribute[], ...kinds: number[]) {
    for (const item of attrs) {
        if (item.tag !== 0) continue;
        const value = item.v0;
        const kind = typeof value === "object" ? value.tag : value;
        if (kinds.includes(kind)) return true;
    }
    return false;
}
`);
  need(dirname(owner.file)===dirname(ctx.scope.file),"sibling scope");
  const ts="import { "+[...uses.order,...names].join(", ")+" } from "+JSON.stringify(ctx.relative(owner,id+".imports"))+";\n"+
    print(a,`export function @fn(@cx: FinalizeCheckContext, @span: Span) {
    if (@cx.target === Target.@target && !find_attr(@cx.parsed_attrs, ${names.join(", ")})) {
        @cx.emit_err(@issue({ @span, span: @cx.target_span }));
    }
}
`);
  checkSimilarity(id,[...uses.lines,d.row.join(" ")].join("\n"),ts);
  if(ctx.scope!==owner)ctx.provide(owner,id,ts);
  return {spec:ctx.relative(owner,id+".imports"),fn:ctx.relative(owner,id),message,body:ts.slice(ts.indexOf("\n")+1).trimEnd(),
    imports:["find_attr",message.name,...names]};
}
