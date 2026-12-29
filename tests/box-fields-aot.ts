import {Derefer} from "../output/rustc_mir_transform/src/deref_separator";
import {Projected} from "./place-prefixes";
import {ElaborateBoxDerefs} from "../output/rustc_mir_transform/src/elaborate_box_derefs";
import {PlaceElem,FieldIdx,PatternKind,CastKind,type Body,type TyCtxt,type AdtDef,type LocalDecls,type Elem,type Ty} from "../output/rustc_mir_transform/src/elaborate_box_derefs.api";
import {Mutability,type GenericArgs,type DefId,type Pattern} from "../output/rustc_middle/src/ty/sty.intern";
import {Statement,SourceInfo,TerminatorKind,LocalDecl,Local} from "../output/rustc_mir_transform/src/patch.inputs";
import {Cfg,Blocks,Data} from "./patch-blocks";
import {span,Kind} from "./mir-handles";
import {PlaceInterner} from "./deref-aot";

interface Id extends DefId{}
let nextDef=0;
class Id{readonly index=nextDef++;}
type T=unknown;
type Value=Ty<T>;
type Variant=ReturnType<AdtDef<T>["non_enum_variant"]>;
type Decl=LocalDecls<T>[number];
const info=SourceInfo.outermost(span);
function check(test:boolean){if(!test)throw Error("box projection");}
class Def implements AdtDef<T>{
    constructor(readonly fields:readonly Field[]){}
    readonly #id=new Id();
    did(){return this.#id;}
    non_enum_variant(){return {fields:this.fields,name:{} as Variant["name"]};}
    variant(i:number){check(i===0);return this.non_enum_variant();}
    is_enum(){return false;}
}
class Field{
    constructor(readonly did:DefId,readonly type:Kind){}
    ty(cx:unknown,args:GenericArgs<T>){check(args[0].ty===inner);return this.type;}
}
const leaf=new Kind();
const pair=new Def([new Field(new Id(),leaf)]);
const inner=new Kind(pair,leaf.asTy()).asTy(),nonnull=new Def([]),nonnull_ty=new Kind(nonnull,inner);
const nonnull_id=new Id(),unique_id=new Id();
const unique=new Def([new Field(nonnull_id,nonnull_ty)]),unique_ty=new Kind(unique,inner);
const box=new Def([new Field(unique_id,unique_ty)]),boxed=new Kind(box,inner,true).asTy();
const ptr=new Kind(null,inner).asTy(),pat=new Kind(null,ptr).asTy();
const outer=new Kind(new Def([new Field(new Id(),new Kind(box,inner,true))]),boxed).asTy();
class Context extends PlaceInterner{
    constructor(public mode:number){super();}
    lang_items(){return this;}
    owned_box(){return this.mode===1?null:box.did();}
    adt_def(id:DefId){check(id===box.did());return box;}
    type_of(id:DefId){
        if(id===unique_id)return this.mode===2?new Kind():unique_ty;
        check(id===nonnull_id);
        return this.mode===3?new Kind():nonnull_ty;
    }
    def_span(id:DefId){check(id===unique_id||id===nonnull_id);return span;}
    mk_args(args:GenericArgs<T>){check(args.length===1&&args[0].ty===inner);return args;}
    mk_pat(pattern:typeof PatternKind.NotNull){check(pattern===PatternKind.NotNull);return {pattern};}
    debug_assert_args_compatible(id:DefId,args:GenericArgs<T>){check(args[0].ty===inner&&(id===unique.did()||id===nonnull.did()));}
    debug_assert_adt_def_kind_compatible(def:AdtDef<T>){check(def===unique||def===nonnull);}
    get interners(){return this;}
    intern_pat(base:Value,p:Pattern<T>){check(p.pattern===PatternKind.NotNull&&base===ptr);return pat;}
    intern_adt(def:AdtDef<T>,args:GenericArgs<T>){check(args[0].ty===inner);return (def===unique?unique_ty:nonnull_ty).asTy();}
    intern_raw_ptr(ty:Value,mut:Mutability){check(ty===inner&&mut===Mutability.Not);return ptr;}
}
class Prefix{
    local=Local.new(2);
    constructor(public projection:readonly Elem<T>[]){}
    ty(decls:LocalDecls<T>){return {ty:this.projection.length?inner:decls[this.local>>>0].ty};}
}
class DebugPlace{
    local=Local.new(2);
    constructor(public projection:readonly Elem<T>[]){}
    iter_projections(){
        const pairs:{base:Prefix;elem:Elem<T>}[]=[];
        for(let i=0;i<this.projection.length;i++)pairs.push({base:new Prefix(this.projection.slice(0,i)),elem:this.projection[i]});
        return pairs;
    }
}
type Mention={kind:"PlaceMention";PlaceMention:Projected};
class Stmt extends Statement<T>{
    constructor(public override kind:Mention,public override debuginfos:[]=[]){super(info,kind,debuginfos);}
}
class DebugInfo{
    constructor(readonly value:Body<T>["var_debug_info"][number]["value"]){}
}
export function run(mode:number){
    const locals:(LocalDecl<T>&Decl)[]=[];
    for(const ty of [outer,ptr,boxed])locals.push(LocalDecl.new(ty,span) as LocalDecl<T>&Decl);
    const chain=[PlaceElem.Deref,PlaceElem.Field(FieldIdx.ZERO,leaf.asTy())];
    const p=new Projected([PlaceElem.Field(FieldIdx.ZERO,boxed),...chain]);
    const ordinary=new Projected([PlaceElem.Deref]);
    ordinary.local=Local.new(1);
    const mention=new Stmt({kind:"PlaceMention",PlaceMention:p});
    const plain=new Stmt({kind:"PlaceMention",PlaceMention:ordinary});
    const block=new Data([mention,plain],{source_info:info,kind:TerminatorKind.Return});
    const debug=new DebugPlace(chain);
    const var_debug_info:Body<T>["var_debug_info"]=[new DebugInfo({kind:"Place",Place:debug})];
    const body=new Cfg(new Blocks([block]),locals,undefined,undefined,var_debug_info);
    const cx=new Context(mode);
    new Derefer<T>().run_pass(cx as Context&TyCtxt<T>,body);
    new ElaborateBoxDerefs<T>().run_pass(cx as Context&TyCtxt<T>,body);
    const temp=locals[3];
    check(ordinary.local===1&&p.projection.length===chain.length&&temp!==undefined&&temp.ty===boxed);
    if(mode===1){check(p.local===3&&debug.projection===chain&&block.statements.length===3);return 0;}
    check(p.local===4&&locals[4]?.ty===ptr&&block.statements.length===4&&block.statements[2]===mention);
    const statements:Statement<T>[]=block.statements;
    const stmt=statements[1].kind;
    if(stmt.kind!=="Assign")throw Error("missing assignment");
    const {lhs,rvalue}=stmt.Assign;
    check(lhs.local===4&&!lhs.projection.length);
    if(rvalue.kind!=="Cast")throw Error("missing cast");
    const [cast,op,ty]=rvalue.Cast;
    if(op.tag!=="Copy")throw Error("missing copy");
    check(cast===CastKind.BoxDerefTransmute&&ty===ptr&&op.payload.local===3);
    const first=op.payload.projection[0];
    check(first.kind==="Field"&&first.Field[0]===0&&first.Field[1]===unique_ty.asTy());
    const expected=[unique_ty.asTy(),nonnull_ty.asTy(),pat,ptr];
    for(let i=0;i<expected.length;i++){
        const field=debug.projection[i>>>0];
        check(field.kind==="Field"&&field.Field[0]===0&&field.Field[1]===expected[i]);
    }
    check(debug.projection[4].kind==="Deref"&&debug.projection[5]===chain[1]);
    return debug.projection.length;
}
if(import.meta.main)console.log(run(1),run(0));
