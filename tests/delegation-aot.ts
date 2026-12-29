import {add_attrs_if_needed} from "../output/rustc_ast_lowering/src/delegation/attributes";

import {AttributeKind as A,InlineAttr as I,rustc_attr_ir as ir,hir, type DefId,type Span} from "../output/rustc_ast_lowering/src/delegation/attributes.api";
const span={lo:0,hi:4} as Span & {lo:number;hi:number};
const old={lo:3,hi:15} as Span & {lo:number;hi:number};
const id={krate:1,index:5};
type Attrs=readonly ir.Attribute[];
class Table {
    values:Attrs|null=null;
    get(id:hir.ItemLocalId){if(id.index()!==0)throw Error("key");return this.values;}
    insert(id:hir.ItemLocalId,attrs:Attrs){const before=this.get(id);this.values=attrs;return before}
}
const attrs=new Table();
const pinned=ir.Attribute.Parsed(A.Inline(I.Always,old));
const cx={curr_owner:{attrs},arena:{alloc_from_iter(a:ir.Attribute[]){return a}},tcx:{
    get_all_attrs(sig:DefId){
        if(sig.index!==5)throw Error("key");
        return [pinned,ir.Attribute.Parsed(A.MustUse({span:old,reason:"想法 🦀"}))];
    }
}};
const resolution={span,sig_id:id};
function render(a:ir.Attribute){
    if(a.tag!==0)return;
    const value=a.v0;
    if(typeof value==="number")return;
    if("reason" in value&&value.tag===57)console.log(value.span===span,value.reason);
    else if("v1" in value&&value.tag===31)console.log(value.v1===span,value.v0===I.Hint);
}
function show(){
    add_attrs_if_needed(cx,resolution);
    attrs.values?.forEach(render);
}
show();
show();
attrs.values=[pinned];
show();
attrs.values=[ir.Attribute.Parsed(A.Inline(I.Force({attr_span:old,reason:"強制"}),old))];
show();
