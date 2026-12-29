import {implementationItems} from "./associated-impl-syntax";
import {inside,read} from "./choice-head";
import {definition} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {pointerExpansion,pointerMembers} from "./pointer-expansion";
import {indent,stringToken} from "./record-code";
import {typeName} from "./record-fields";
import type {Declaration,RecordScope} from "./record-index";
import {requireShape,shape} from "./record-repetitions";
import {need} from "./traversal-model";
import type {ResolveUse} from "./use";

// This is a restricted macro_rules transducer: the entire matcher, receiver,
// forwarding expression, table, default closure and Copy/Clone must match.
// Names of the macro, table, fallback and all actual callbacks are captures.
const rule=`macro_rules! @macro {
    ($($(#[$attr:meta])* hook $name:ident($( $arg:ident: $K:ty ),* $(,)?) -> $V:ty;)*) => {
        impl<'tcx> TyCtxt<'tcx> {
            $(
                $(#[$attr])*
                #[inline(always)]
                pub fn $name(self, $($arg:$K,)*) -> $V { (self.hooks.$name)(self, $($arg,)*) }
            )*
        }
        pub struct @provider {
            $(pub $name: for<'tcx> fn(TyCtxt<'tcx>, $($arg:$K,)*) -> $V,)*
        }
        impl Default for @provider {
            fn default() -> Self {
                #[allow(unused)]
                @provider { $($name: |_, $($arg,)*| @fallback(stringify!($name))),* }
            }
        }
        impl Copy for @provider {}
        impl Clone for @provider { fn clone(&self)->Self { *self } }
    };
}`;

function providerClass(provider:string,fallback:string){
  return `export class ${provider} extends Hooks {
    static default(): ${provider} {
        return new ${provider}(${fallback})
    }
    clone(): ${provider} {
        return new ${provider}(${fallback}, this)
    }
}`;
}

// When a whole callback table is available, its consumers must refer to
// the real class. Check the macro definition, expansion fields and every
// public signature before replacing a previously opaque field type.
export function pointerProvider(s:RecordScope,d:Declaration,id:string,ts:string,header:(ts:string,h:string)=>boolean){
  const tokens=s.source().tokens;
  if(!tokens.includes("hook")||!tokens.includes("stringify"))return false;
  const plan=implementationItems(tokens,["macro_rules","!","fn"],false);
  if(!plan||plan.items.length!==3)return false;
  const [macro,call,fn]=plan.items;
  const matches=shape(macro.d.row,rule);
  if(!matches||matches.provider!==id)return false;
  const {macro:name,fallback}=matches;
  need(header(ts,providerClass(id,fallback)),"callback provider class "+id);
  read(fn.d.row,"#[cold]fn "+fallback+"(@id:&str)->!{bug!(@@message)}");
  const input=inside(read(call.d.row,name+"!@@body").body);
  const {signatures,rust}=pointerMembers(fallback,input);
  const decl=d.row.slice(d.start).join("");
  need(decl==="struct"+id+"{"+rust.fields.join("").replaceAll(" ","")+"}","callback fields "+id);
  const iface="export interface "+name+"<$tcx> {\n"+indent(signatures.join("\n"))+"\n}";
  need(header(ts.replace(/^\s*\/\/[^\n]*\n/gm,""),iface),"callback signatures "+id);
  return true;
}

export function pointerTables(tokens:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!["TyCtxt","macro_rules","hook","hooks","stringify","Clone"].every(t=>tokens.includes(t)))return;
  const plan=implementationItems(tokens,["macro_rules","!","fn"],false);
  need(plan&&plan.items.length===3,"standalone function table");
  const {notes,items:[macro,call,fn],groups}=plan,ctx=resolve.recordIndex(),s=ctx.scope;
  const captures:Record<string,string>=Object.create(null);
  requireShape(macro.d.row,rule,captures);
  const [name,provider,fallback]=[captures.macro,captures.provider,captures.fallback].map(typeName);
  const input=inside(read(call.d.row,name+"!@@body").body);
  const f=read(fn.d.row,"#[cold]fn "+fallback+"(@id:&str)->!{bug!(@@message)}");
  const id=typeName(f.id[0]),message=stringToken(f.message[0]),hole="{"+id+"}";
  need(message&&message.includes(hole)&&!/[{}]/.test(message.replaceAll(hole,"")),"fallback capture");
  const paths=["std::io","rustc_hir::def_id::DefId","rustc_hir::def_id::DefPathHash","rustc_index::bit_set::DenseBitSet",
    "rustc_session::StableCrateId","rustc_span::def_id::CrateNum","rustc_span::def_id::LocalDefId","rustc_span::ExpnHash",
    "rustc_span::ExpnId","rustc_span::bug","crate::mir","crate::query::on_disk_cache::CacheEncoder","crate::ty","crate::ty::Ty","crate::ty::TyCtxt"];
  const imports=groups.flat();
  need(imports.length===paths.length&&imports.every((u,j)=>!u.glob&&u.local===u.path.at(-1)&&u.path.join("::")===paths[j])&&
    ["Option","Box","Clone","Copy","Default","stringify"].every(k=>s.prelude(k))&&["u32","bool","str"].every(k=>s.primitive(k)),"hook inputs");
  for(const [owner,names] of [
    ["rustc_span::def_id",["DefId","DefPathHash","StableCrateId","CrateNum","LocalDefId"]],
    ["rustc_index::bit_set",["DenseBitSet"]],["rustc_span::hygiene",["ExpnHash","ExpnId"]],
    ["rustc_middle::query::on_disk_cache",["CacheEncoder"]],["rustc_middle::ty",["Ty","ty::TypingEnv"]],
    ["rustc_middle::ty::consts::int",["ty::ScalarInt"]],["rustc_middle::ty::instance",["ty::Instance"]],
    ["rustc_middle::mir",["mir::BasicBlock","mir::Body"]],["rustc_middle::mir::query",["mir::DestructuredConstant"]],
    ["rustc_span::symbol",["rustc_span::Symbol"]],
  ] as const)for(const key of names)definition(s,key,"struct",owner);
  definition(s,"mir::ConstValue","enum","rustc_middle::mir::consts");
  definition(s,"mir::PassWhere","enum","rustc_middle::mir::pretty");
  const ctxt=definition(s,"TyCtxt","struct","rustc_middle::ty::context");
  signature(ctxt,"pub(crate) hooks:crate::hooks::"+provider+",");
  const bug=s.macro(["bug"]);
  need(bug?.name==="bug"&&bug.owner.id==="rustc_span::macros","default callback bug");
  signature(bug.owner,"$crate::macros::bug_impl(None,std::format_args!($($arg)+),Location::caller())");
  const spec=(p:string)=>ctx.typeImport(s,p.split("::"),true);
  const groupsByModule=[
    [1,2],[3],[4],[5,6],[7,8],[11],[13],
  ].map(indexes=>{
    const pathsForGroup=indexes.map(i=>spec(paths[i]));
    need(new Set(pathsForGroup).size===1,"type export scope");
    return pathsForGroup[0];
  });
  const [hir,bits,session,span,ids,encoder,types]=groupsByModule;
  const mir=spec("mir::ConstValue");
  for(const k of ["DestructuredConstant","Body","BasicBlock","PassWhere"])need(spec("mir::"+k)===mir,"mir type "+k);
  for(const k of ["Instance","ScalarInt","TypingEnv"])need(spec("ty::"+k)===types,"ty input "+k);
  need(spec("rustc_span::Symbol")===ids,"symbol input");
  const api=ctx.relative(s,"api");
  const fields=["io","DefId","DefPathHash","DenseBitSet","StableCrateId","CrateNum","LocalDefId","ExpnHash","ExpnId",
    "rustc_span","Option","u32","bool","Box","mir","CacheEncoder","ty","Ty"];
  need(new Set([...fields,provider,fallback,name,"bug","Hooks","TyCtxt"]).size===fields.length+6,"distinct table bindings");
  const pre=notes(macro.at+1);
  const signatures=pointerExpansion(ctx,name,provider,fallback,input,call.at+3,notes,fields.join(", "));
  ctx.provide(s,"api",`import type * as mir from "${mir}"
import type * as ty from "${types}"
import type * as rustc_span from "${ids}"
export type {mir, ty, rustc_span}
export type {Ty} from "${types}"
export type {DefId, DefPathHash} from "${hir}"
export type {DenseBitSet} from "${bits}"
export type {StableCrateId} from "${session}"
export type {CrateNum, LocalDefId} from "${span}"
export type {ExpnHash, ExpnId} from "${ids}"
export type {CacheEncoder} from "${encoder}"
export type {u32, bool, Box, Option} from "@rc2ts/compat"
export namespace io {
    export type Result<T> = import("@rc2ts/compat").Result<T, Error>
    export interface Write { write_all(bytes: Uint8Array): Result<void> }
}
export function bug(message: string, name: string): never {
    throw Error(message.replaceAll(${JSON.stringify(hole)}, () => name))
}
`);
  return [...pre,`import {io} from "${api}"
import {DefId, DefPathHash} from "${hir}"
import {DenseBitSet} from "${bits}"
import {StableCrateId} from "${session}"
import {CrateNum, LocalDefId} from "${span}"
import {ExpnHash, ExpnId, bug, rustc_span, Option, u32, bool, Box} from "${api}"
import * as mir from "${mir}"
import {CacheEncoder} from "${encoder}"
import {ty, Ty} from "${api}"
import {Hooks, TyCtxt} from "${ctx.relative(s,"expand")}"
export {TyCtxt}

${providerClass(provider,fallback)}

export interface ${name}<$tcx> {
${indent(signatures.join("\n"))}
}
`,...notes(fn.at+1),`function ${fallback}(${id}: string): never {
    return bug(${JSON.stringify(message)}, ${id})
}`,...notes(Infinity),""].join("\n");
}
