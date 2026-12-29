import {binding} from "./flow-bindings";
import {signature,variantTags} from "./lint-handler";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";
import type {Directives} from "./use";

// Resolve each name through its original use tree. The map and enum
// adapters concern only the representations actually read by the impls.
export function resolutionInputs(ctx:RecordIndex,d:Directives){
  const s=ctx.scope,paths=new Map<string,string[]>();
  for(const u of d.uses){
    need(!u.vis&&!u.extern&&!u.glob&&!paths.has(u.local),"named resolution input");
    const b=u.local==="ast"&&u.path.join("::")==="rustc_ast"?s.find(["ast"]):s.find(u.path);
    need(b&&s.find([u.local])?.owner===b.owner,"resolution import "+u.local);
    paths.set(u.local,u.path);
  }
  const type=(name:string)=>ctx.typeImport(s,paths.get(name)??name.split("::"),true);
  const def=binding(s,"DefKind","enum").owner;
  need(def.id==="rustc_hir::def"&&binding(s,"Res","enum").owner===def,"definition tags");
  const tags=ctx.provide(def,"DefKind",variantTags(def,"DefKind")+"\n");
  signature(def,`pub enum Res<Id=HirId>{
    Def(DefKind,DefId),PrimTy(hir::PrimTy),SelfTyParam{trait_:DefId,},
    SelfTyAlias{alias_to:DefId,is_trait_impl:bool,},SelfCtor(DefId),Local(Id),
    ToolMod,OpenMod(Symbol),NonMacroAttr(NonMacroAttrKind),Err,
  }`);
  signature(def,"Static{safety:hir::Safety,mutability:ast::Mutability,nested:bool,},");
  signature(def,"Ctor(CtorOf,CtorKind),");
  signature(def,"Macro(MacroKinds),");
  signature(def,"Impl{of_trait:bool,},");
  const q=JSON.stringify;
  const named=(name:string,header:string)=>{
    const b=binding(s,name,"struct"),body=ctx.load(b.owner);
    need(body?.includes(header),"translated "+name);
    return ctx.relative(b.owner);
  };
  const ids=binding(s,"NodeId","struct").owner;
  need(ids.id==="rustc_ast::node_id"&&binding(s,"NodeMap","type").owner===ids,"NodeId map");
  signature(ids,"rustc_data_structures::define_id_collections!(NodeMap,NodeSet,NodeMapEntry,NodeId);");
  const ast=s.find(["ast","Item"]);
  need(ast?.owner.id==="rustc_ast::ast"&&ast.name==="Item","AST module import");
  const steal=named("Steal","export class Steal<T extends Typed>");
  const lang=named("LanguageItems","export class LanguageItems ");
  const buffer=named("LintBuffer","export class LintBuffer ");
  const primitive=new Set(["NodeId","NodeMap","ast","Res","DefKind","SmallVec","Steal","LanguageItems",
    "LintBuffer","TyDecodable","TyEncodable","StableHash"]);
  const exports=[...paths.keys()].filter(n=>!primitive.has(n)).map(n=>{
    const path=q(type(n));
    return (n==="Symbol"||n==="DefId"?"import type {"+n+"} from "+path+"\n":"")+
      "export type {"+n+"} from "+path;
  });
  const imports=["rustc_hir::PrimTy","rustc_hir::def::NonMacroAttrKind","rustc_hir::Safety",
    "rustc_ast::Mutability","rustc_hir::def::CtorOf","rustc_hir::def::CtorKind","rustc_hir::def::MacroKinds"]
    .map(k=>"import type {"+k.split("::").at(-1)+"} from "+q(type(k)));
  ctx.provide(s,"api",`${imports.join("\n")}
${exports.join("\n")}
import {DefKind} from ${q(tags)}
import type {Steal as Cell} from ${q(steal)}
export type {LanguageItems} from ${q(lang)}
export type {LintBuffer} from ${q(buffer)}
export {DefKind}
export namespace ast{
    export type Item=import(${q(type("ast::Item"))}).Item
    export type AssocItem=import(${q(type("ast::AssocItem"))}).AssocItem
    export type ForeignItem=import(${q(type("ast::ForeignItem"))}).ForeignItem
    export type Crate=import(${q(type("ast::Crate"))}).Crate
}
export type Steal<T>=Cell<T&{readonly type_name:string}>
export type SmallVec<T>=T[]
export type Vec<T>=T[]
export type Box<T>=T
export type bool=boolean
export type NodeId=number
export type usize=number
export type u32=number
export type Option<T>=T|null
export function Some<T>(v:T){return v}
export const None=null
export function expect<T>(v:Option<T>,message:string):T{
    if(v===null)throw Error(message)
    return v
}
export const u32={
    try_into(n:usize){
        return {expect(message:string){
            if(!Number.isSafeInteger(n)||n<0||n>0xffffffff)throw RangeError(message)
            return n
        }}
    }
}
type Definition=
    |{kind:DefKind.Static,safety:Safety,mutability:Mutability,nested:bool}
    |{kind:DefKind.Ctor,of:CtorOf,ctor:CtorKind}
    |{kind:DefKind.Macro,macros:MacroKinds}
    |{kind:DefKind.Impl,of_trait:bool}
    |{kind:Exclude<DefKind,DefKind.Static|DefKind.Ctor|DefKind.Macro|DefKind.Impl>}
export type Res<Id>=
    |({tag:"Def",def_id:DefId}&Definition)
    |{tag:"PrimTy",ty:PrimTy}
    |{tag:"SelfTyParam",trait_:DefId}
    |{tag:"SelfTyAlias",alias_to:DefId,is_trait_impl:bool}
    |{tag:"SelfCtor",def_id:DefId}
    |{tag:"Local",id:Id}
    |{tag:"ToolMod"}
    |{tag:"OpenMod",name:Symbol}
    |{tag:"NonMacroAttr",kind:NonMacroAttrKind}
    |Failure
export class Failure{
    readonly tag="Err" as const
    private readonly error=true
}
export type NodeMap<T>=Map<NodeId,T>
`);
  return ctx.relative(s,"api");
}
