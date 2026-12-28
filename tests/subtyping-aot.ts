import {Subtyper} from "../output/rustc_mir_transform/src/add_subtyping_projections";
import type {TyCtxt,Body,Block,Place,Rvalue,LocalDecls} from "../output/rustc_mir_transform/src/add_subtyping_projections.api";
import {Assignment,Local,LocalDecl,SourceInfo,TerminatorKind} from "../output/rustc_mir_transform/src/patch.inputs";
import type * as p from "../output/rustc_mir_transform/src/patch.inputs";
import type * as m from "../output/rustc_middle/src/mir/mod.mut";
import {Cfg,Blocks,Instruction,Data} from "./patch-blocks";
import {span,ty} from "./mir-handles";

type T=unknown;
type Ty=m.Ty<T>;
const other={} as Ty,region={} as Ty;
const info=SourceInfo.outermost(span);
class Erase {
    calls=0;
    erase_and_anonymize_regions(value:Ty){
        this.calls++;
        return value===region?ty:value;
    }
}
class Lhs implements Place<T>{
    readonly local:m.Local;
    readonly projection=[];
    constructor(n:number){this.local=Local.new(n);}
    ty(locals:LocalDecls<T>){return {ty:locals[this.local>>>0].ty};}
    as_ref(){return {local:this.local,projection:this.projection};}
}
type Borrow=[Ty,Extract<m.Rvalue<T>,{kind:"Reborrow"}>["Reborrow"][1],Place<T>];
class Rhs{
    readonly CopyForDeref:Place<T>|undefined;
    readonly Reborrow:Borrow|undefined;
    constructor(readonly kind:"Reborrow"|"CopyForDeref",place:Place<T>){
        this.CopyForDeref=kind==="CopyForDeref"?place:undefined;
        this.Reborrow=kind==="Reborrow"?[ty,{} as Borrow[1],place]:undefined;
    }
    isValue():this is Rhs&Rvalue<T>{
        return this.kind==="Reborrow"?this.Reborrow!==undefined:this.CopyForDeref!==undefined;
    }
    static new(kind:"Reborrow"|"CopyForDeref",place:Place<T>):Rvalue<T>{
        const value=new Rhs(kind,place);
        if(!value.isValue())throw Error("invalid rvalue payload");
        return value;
    }
    is_generic_reborrow(){return this.kind==="Reborrow";}
    ty(locals:LocalDecls<T>,cx:TyCtxt<T>){
        if(this.Reborrow)return this.Reborrow[0];
        return this.CopyForDeref!.ty(locals,cx).ty;
    }
    clone():m.Rvalue<T>{
        const place=this.Reborrow?this.Reborrow[2]:this.CopyForDeref!;
        return Rhs.new(this.kind,place);
    }
}

function assign(i:number,j:number,reborrow=false){
    const rv=Rhs.new(reborrow?"Reborrow":"CopyForDeref",new Lhs(j));
    const k:{kind:"Assign";Intrinsic:undefined;Assign:{lhs:Place<T>,rvalue:Rvalue<T>};StorageLive:undefined,StorageDead:undefined}={
        kind:"Assign",Intrinsic:undefined,Assign:new Assignment(new Lhs(i),rv),StorageLive:undefined,StorageDead:undefined
    };
    return new Instruction(info,k);
}

function block(statements:ReturnType<typeof assign>[]):Block<T>{return new Data(statements,{source_info:info,kind:TerminatorKind.Return});}
export function run():{body:p.Body<T>;calls:number}{
    const cx=new Erase(),pass=new Subtyper<T>();
    const locals=[LocalDecl.new(ty,span),LocalDecl.new(other,span),LocalDecl.new(region,span),LocalDecl.new(ty,span)];
    locals[3].local_info.value={tag:"DerefTemp"};
    const blocks=new Blocks([
        block([assign(0,1),assign(0,2),assign(3,1),assign(1,0,true),assign(1,0)]),
        block([assign(1,1),assign(1,0)]),block([])
    ]);
    const body:Body<T>=new Cfg(blocks,locals);
    pass.run_pass(cx as Erase&TyCtxt<T>,body);
    return {body,calls:cx.calls};
}
export function trace(){
    const {body,calls}=run();
    console.log(JSON.stringify([calls,body.local_decls.length,body.basic_blocks.as_mut_preserves_cfg()]));
}
if(import.meta.main)trace();
