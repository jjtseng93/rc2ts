import {impl,implIterator,Pat} from "../output/rustc_hir/src/pat_util";
import {BindingMode,ExactSizeIterator,hir,Mutability,None,PatExprKind,PatKind,Some,type HirId,type Span} from "../output/rustc_hir/src/pat_util.api";
import {ArrayIter} from "../src/compat";

export class Position{
    constructor(readonly index:number|null){}
    as_opt_usize(){return this.index===null?None:Some(this.index)}
}
export function adjusted<T extends {}>(source:ArrayIter<T>,len:number,index:number|null){
    const xs=new ExactSizeIterator(source);
    return implIterator(impl<typeof xs>().enumerate_and_adjust(xs,len,new Position(index)));
}

export class Name{
    constructor(readonly value:string){}
}
export class LocalId{
    constructor(readonly value:number){}
    index(){return this.value}
}
const owner={def_id:{local_def_index:1}};
export function id(i:number){return {owner,local_id:new LocalId(i)}}
const location={} as Span;
// Keep a uniform set of fields in the Native caller. The callback
// must narrow by PatKind even if several variants share the same node shape.
export class Pattern implements hir.Pat{
    readonly span=location;
    readonly hir_id:HirId;
    constructor(i:number,readonly kind:hir.Pat["kind"]&Record<string,unknown>,readonly children:readonly Pattern[]=[],private readonly never=false){
        this.hir_id=id(i);
    }
    walk(it:hir.Predicate){
        if(hir.visit(it,this))for(const child of this.children)child.walk(it);
    }
    walk_always(it:(p:hir.Pat)=>void){
        it(this);
        for(const child of this.children)child.walk_always(it);
    }
    is_never_pattern(){return this.never}
}
export function binding(i:number,mode:BindingMode,text:string,inner:Pattern|null=null){
    const kind={ps:null,qpath:null,expr:null,tag:PatKind.Binding,binding_mode:mode,ident:{name:new Name(text)},hir_id:id(100+i),pat:inner} as const;
    return new Pattern(i,kind,inner===null?[]:[inner]);
}
export function or(i:number,ps:Pattern[]){return new Pattern(i,{ps,qpath:null,expr:null,tag:PatKind.Or,binding_mode:null,ident:null,hir_id:null,pat:null},ps)}
const path={};
export function sample(){
    const dead=new Pattern(1,{ps:null,qpath:null,expr:null,tag:PatKind.Never,binding_mode:null,ident:null,hir_id:null,pat:null},[],true);
    const sub=binding(3,BindingMode.REF,"🦀");
    const first=binding(2,BindingMode.NONE,"a",sub);
    const last=binding(4,BindingMode.REF_MUT,"b");
    const alt=or(5,[dead,first,last]);
    const assoc=new Pattern(6,{ps:null,qpath:null,expr:{hir_id:id(7),kind:{tag:PatExprKind.Path,qpath:path}},tag:PatKind.Expr,binding_mode:null,ident:null,hir_id:null,pat:null});
    const seq=new Pattern(8,{ps:null,qpath:path,expr:null,tag:PatKind.TupleStruct,binding_mode:null,ident:null,hir_id:null,pat:null},[alt,assoc]);
    return {seq,sub,dead,alt,first,last,assoc};
}
function main(){
    const {seq}=sample();
    let calls=0;
    Pat.each_binding_or_first(seq,(_mode,id,_span,ident)=>{
        if(!(ident.name instanceof Name))throw Error("not a name");
        if(!(id.local_id instanceof LocalId))throw TypeError("item");
        console.log(id.local_id.index(),ident.name.value);
        calls++;
    });
    Pat.each_necessary_variant(seq,(_qpath,id)=>{if(!(id.local_id instanceof LocalId))throw TypeError('item');console.log(id.local_id.index())});
    if(calls!==2||Pat.contains_explicit_ref_binding(seq).value!==Mutability.Mut)throw Error("binding");
    const pat=binding(9,BindingMode.MUT,"變數");
    if(Pat.simple_ident(pat).is_none())throw Error("simple");
    const iter=adjusted(new ArrayIter(["a","🦀","三"]),6,1);
    const n=iter.size_hint()[0];
    for(let i=0;i<n;i++){
        const item=iter.next().value;
        if(!item)throw Error("missing item");
        console.log(JSON.stringify(item));
    }
    if(!iter.next().is_none())throw Error("extra item");
}
if(import.meta.main)main();
