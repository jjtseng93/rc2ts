import {read,print} from "./choice-head";
import {find,same} from "./query-contract";
import {signature} from "./lint-handler";
import {decl} from "./receiver-types";
import type {RecordIndex,RecordScope} from "./record-index";
import {need} from "./traversal-model";
import {checkSimilarity} from "./similarity";
import {source,requireCode} from "./jit-lanes";
import {basename} from "node:path";

// A data declaration uses an ordered work list as well as a cache. In
// particular a hit still appends to the list and does not call the module.
export function clifAllocations(ctx:RecordIndex,name:string){
    const s=ctx.scope,b=find(s,name),o=b.owner;
    same(s,"crate::constant::"+name,b);
    const resolver=decl(b).row;
    const a=read(resolver,`pub(crate) fn @resolve<'@l>(
        @tcx: TyCtxt<'@l>, @cx:&mut ConstantCx,@module:&mut dyn Module,
        @ty:Ty<'@l>,@trait_ref:Option<ExistentialTraitRef<'@l>>,
    )->DataId{
        let @id=@tcx.vtable_allocation((@ty,@trait_ref));
        @allocate(@cx,@module,@id,Mutability::Not)
    }`);
    const allocate=find(o,a.allocate[0]);
    need(allocate.owner===o,"anonymous allocation owner");
    const cache=decl(allocate).row,p=read(cache,`pub(crate) fn @allocate(
        @cx:&mut ConstantCx,@module:&mut dyn Module,@id:AllocId,@mutability:rustc_hir::Mutability,
    )->DataId{
        @cx.todo.push(TodoItem::Alloc(@id));
        *@cx.anon_allocs.entry(@id).or_insert_with(||@module.declare_anonymous_data(@mutability.is_mut(),false).unwrap())
    }`,{allocate:a.allocate});
    const decls=[
        "pub(crate) struct ConstantCx{todo:Vec<TodoItem>,anon_allocs:FxHashMap<AllocId,DataId>,}",
        "enum TodoItem{Alloc(AllocId),Static(DefId),}",
        "impl ConstantCx{pub(crate) fn new()->Self{ConstantCx{todo:vec![],anon_allocs:FxHashMap::default()}}",
    ];
    for(const piece of decls)signature(o,piece);
    need(o.prelude("Vec")&&o.prelude("Option")&&!o.macro(["vec"]),"constant operands");
    const map=o.find(["FxHashMap"]);
    need(map?.hashMap||map?.external==="rustc_hash::FxHashMap","allocation map");
    const mut=find(o,"rustc_hir::Mutability");
    same(o,"Mutability",mut);
    signature(mut.owner,"pub enum Mutability{Not,Mut,}");
    signature(mut.owner,"pub fn is_mut(self)->bool{matches!(self,Self::Mut)}");
    need(ctx.load(mut.owner)?.includes("export const MutabilityImpl"),"missing Mutability");
    const module=o.find(["Module"]),id=o.find(["DataId"]);
    need(module&&id?.owner===module.owner&&module.owner.registry==="cranelift-module-0.138.0","unlinked module");
    same(s,"Module",module);
    const external=source(module.owner);
    requireCode(external,"pub struct DataId(u32);");
    requireCode(external,"fn declare_anonymous_data(&mut self,writable:bool,tls:bool)->ModuleResult<DataId>;");
    requireCode(external,"fn declare_data_in_func(&self,data:DataId,func:&mut ir::Function)->ir::GlobalValue");
    same(o,"Ty",find(s,"Ty"));
    same(o,"ExistentialTraitRef",find(s,"ty::ExistentialTraitRef"));
    const al=find(o,"AllocId");
    signature(al.owner,"pub struct AllocId(pub NonZero<u64>);");
    const api="./"+basename(s.file,".rs")+".api";
    const ts=`import { AllocId, DataId, Mutability, MutabilityImpl, FxHashMap, Module, TyCtxt, Ty, ExistentialTraitRef, Option, DefId, Vec, Variant, single } from "${api}";

export interface ConstantCx {
    todo: Vec<TodoItem>,
    anon_allocs: FxHashMap<AllocId, DataId>,
}

type TodoItem = Variant<typeof TodoItem>;
const TodoItem = {Alloc:single(0)<AllocId>,Static:single(1)<DefId>};

export const ConstantCx = {
    new(): ConstantCx {
        return {todo:[], anon_allocs:FxHashMap.default()};
    }
};

${print(p,`export function @allocate(
    @cx: ConstantCx,
    @module: Module,
    @id: AllocId,
    @mutability: Mutability,
): DataId {
    @cx.todo.push(TodoItem.Alloc(@id));
    return @cx.anon_allocs
        .entry(@id)
        .or_insert_with(() => @module.declare_anonymous_data(MutabilityImpl.is_mut(@mutability), false).unwrap());
}`)}

${print(a,`export function @resolve<@l>(
    @tcx: TyCtxt<@l>,
    @cx: ConstantCx,
    @module: Module,
    @ty: Ty<@l>,
    @trait_ref: Option<ExistentialTraitRef<@l>>,
): DataId {
    const @id = @tcx.vtable_allocation([@ty, @trait_ref]);
    return @allocate(@cx, @module, @id, Mutability.Not);
}`)}
`;
    const uses="use cranelift_module::*; use rustc_middle::mir::interpret::AllocId; use rustc_middle::ty::ExistentialTraitRef; use crate::prelude::*;";
    checkSimilarity(o.id,uses+decls.join(" ")+"} "+[...cache,...resolver].join(" "),ts);
    ctx.provide(o,"vtable",ts);
    return {constant:ctx.relative(o,"vtable"),mutability:ctx.link(mut.owner)};
}

// Read each referenced metadata slot from its declaration. Do not import
// the full vtable-allocation backend into a crate that only uses the slots.
export function tableEntries(ctx:RecordIndex,fields:Set<string>){
    const rs:string[]=[],ts:string[]=[];
    let owner:RecordScope|undefined;
    for(const field of fields){
        const b=find(ctx.scope,"ty::"+field);
        need(b.kind==="const"&&(!owner||owner===b.owner),"unrelated dispatch slot");
        owner=b.owner;
        const tokens=owner.source().tokens;
        const start=tokens.findIndex((x,i)=>x==="pub"&&tokens[i+1]==="const"&&tokens[i+2]===field);
        need(start>=0,"missing slot declaration");
        const row=tokens.slice(start,tokens.indexOf(";",start)+1);
        const {value}=read(row,"pub const @name:usize=@@value;");
        need(/^(0|[1-9][0-9]*)$/.test(value[0])&&BigInt(value[0])<1n<<64n,"invalid slot");
        rs.push(row.join(" "));
        ts.push("export const "+field+" = "+value[0]+"n;");
    }
    need(owner,"missing metadata");
    const code=ts.join("\n")+"\n";
    checkSimilarity(owner.id,rs.join("\n"),code);
    return ctx.provide(owner,"entries",code);
}
