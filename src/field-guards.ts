import {find,same} from "./query-contract";
import type {RecordIndex,RecordScope} from "./record-index";
import {signature} from "./lint-handler";
import {need} from "./traversal-model";
import {checkSimilarity} from "./similarity";

// Expand the thread-local scoped print guards. Bun workers each own a
// module instance. These guards wrap synchronous, non-suspending queries.
function flags(pretty:RecordScope){
  signature(pretty,`macro_rules! define_helper {
    ($($(#[$a:meta])* fn $name:ident($helper:ident, $tl:ident);)+) => {
        $(
            #[must_use]
            pub struct $helper(bool);

            impl $helper {
                pub fn new() -> $helper {
                    $helper($tl.replace(true))
                }
            }

            $(#[$a])*
            pub macro $name($e:expr) {
                {
                    let _guard = $helper::new();
                    $e
                }
            }

            impl Drop for $helper {
                fn drop(&mut self) {
                    $tl.set(self.0)
                }
            }

            pub fn $name() -> bool {
                $tl.get()
            }
        )+
    }
}`);
  const guards=[];
  for(const [name,guard,cell] of [["with_crate_prefix","CratePrefixGuard","SHOULD_PREFIX_WITH_CRATE"],
    ["with_no_trimmed_paths","NoTrimmedGuard","NO_TRIMMED_PATH"]]){
    signature(pretty,"static "+cell+":Cell<bool>=const{Cell::new(false)};");
    signature(pretty,"fn "+name+"("+guard+","+cell+");");
    guards.push(`let ${cell}=false;
export function ${name}():boolean;
export function ${name}(e:()=>string):string;
export function ${name}(e?:()=>string){
    if(!e)return ${cell};
    const previous=${cell};
    ${cell}=true;
    try{return e();}finally{${cell}=previous;}
}`);
  }
  return guards.join("\n");
}

export function restrictions(ctx:RecordIndex,ty:RecordScope){
  const pretty=ty.child("print")?.child("pretty"),ids=find(ty,"DefId").owner;
  need(ty.id==="rustc_middle::ty"&&ids.id==="rustc_span::def_id"&&pretty,"restriction providers");
  same(ty,"rustc_hir::def_id::DefId",find(ty,"DefId"));
  same(ty,"self::context::TyCtxt",find(ty,"TyCtxt"));
  same(ty,"rustc_span::Span",find(ty,"Span"));
  signature(ty,"use crate::ty::print::{with_crate_prefix,with_no_trimmed_paths};");
  signature(ty,"pub fn is_descendant_of(self,descendant:impl Into<DefId>,ancestor:impl Into<DefId>,)->bool");
  signature(pretty,"pub fn def_path_str(self,def_id:impl IntoQueryKey<DefId>)->String");
  signature(ids,"pub const LOCAL_CRATE:CrateNum=CrateNum::ZERO;");
  signature(ids,"pub fn as_mod_id(self)->ModId");
  const uses="use rustc_hir::def_id::DefId;use rustc_span::{Span,bug};pub use self::context::TyCtxt;use crate::ty::print::{with_crate_prefix,with_no_trimmed_paths};";
  const source=`pub enum RestrictionKind {
    Unrestricted,
    Restricted(DefId, Span),
}

impl RestrictionKind {
    pub fn is_allowed_in(self, module: DefId, tcx: TyCtxt<'_>) -> bool {
        match self {
            RestrictionKind::Unrestricted => true,
            RestrictionKind::Restricted(restricted_to, _) => {
                tcx.is_descendant_of(module, restricted_to)
            }
        }
    }

    pub fn expect_span(self) -> Span {
        match self {
            RestrictionKind::Unrestricted => {
                bug!("called \`expect_span\` on an unrestricted item")
            }
            RestrictionKind::Restricted(_, span) => span,
        }
    }

    pub fn restriction_path(self, tcx: TyCtxt<'_>) -> String {
        match self {
            RestrictionKind::Unrestricted => String::new(),
            RestrictionKind::Restricted(restricted_to, _) => {
                if restricted_to.krate == rustc_hir::def_id::LOCAL_CRATE {
                    with_crate_prefix!(with_no_trimmed_paths!(tcx.def_path_str(restricted_to)))
                } else {
                    tcx.def_path_str(restricted_to.krate.as_mod_id())
                }
            }
        }
    }

    pub fn stricter_of(self, rhs: Self, tcx: TyCtxt<'_>) -> Self {
        match (self, rhs) {
            (RestrictionKind::Unrestricted, r) | (r, RestrictionKind::Unrestricted) => r,
            (
                RestrictionKind::Restricted(left_did, _),
                RestrictionKind::Restricted(right_did, _),
            ) => {
                if left_did.krate != right_did.krate {
                    bug!("stricter_of: left and right restriction do not reference the same crate");
                }
                if tcx.is_descendant_of(left_did, right_did) { self } else { rhs }
            }
        }
    }
}
`;
  signature(ty,source);
  const code=`import {DefId,Span,bug,TyCtxt,rustc_hir,with_crate_prefix,with_no_trimmed_paths} from "./mod.flags";
export enum RestrictionKind { Unrestricted,Restricted }
export class Rule{
    constructor(readonly tag:RestrictionKind,readonly data:[DefId,Span]|null){}
    is_allowed_in(module:DefId,tcx:TyCtxt){
        let self=this;
        switch(self.tag){case RestrictionKind.Unrestricted:return true;
        case RestrictionKind.Restricted:let [restricted_to,_]=self.data!;
        return tcx.is_descendant_of(module,restricted_to);
    }}
    expect_span(){
        let self=this;
        switch(self.tag){case RestrictionKind.Unrestricted:bug("called \`expect_span\` on an unrestricted item");
        case RestrictionKind.Restricted:let [_,span]=self.data!;
        return span;
    }}
    restriction_path(tcx:TyCtxt){
        let self=this;
        switch(self.tag){case RestrictionKind.Unrestricted:return "";
        case RestrictionKind.Restricted:let [restricted_to,_]=self.data!;
        if(restricted_to.krate.id===rustc_hir.def_id.LOCAL_CRATE){
            return with_crate_prefix(()=>with_no_trimmed_paths(()=>tcx.def_path_str(restricted_to)));
        }else{
            return tcx.def_path_str(restricted_to.krate.as_mod_id());
        }
    }}
    stricter_of(rhs:Rule,tcx:TyCtxt){
        let self=this;
        if(self.tag===RestrictionKind.Unrestricted)return rhs;
        if(rhs.tag===RestrictionKind.Unrestricted)return self;
        let [left_did,_]=self.data!;
        let [right_did,__]=rhs.data!;
        if(left_did.krate.id!==right_did.krate.id){
            bug("stricter_of: left and right restriction do not reference the same crate");
        }
        if(tcx.is_descendant_of(left_did,right_did)){return self}else{return rhs}
    }
}
`;
  checkSimilarity(ty.id+"::RestrictionKind",uses+"\n"+source,code);
  const inputs=ctx.provide(ty,"flags",`export type {Span} from "types/rustc_span";
import type { DefId as Id } from "types/rustc_span/def_id";
export type DefId=Id&{readonly krate:{readonly id:number;as_mod_id():Id}};
export const rustc_hir={def_id:{LOCAL_CRATE:0}} as const;
export interface TyCtxt{
    is_descendant_of(module:Id,ancestor:Id):boolean;
    def_path_str(id:Id):string;
}
export function bug(message:string):never{throw Error(message);}
${flags(pretty)}
`);
  return {inputs,projection:ctx.provide(ty,"restrictions",code)};
}
