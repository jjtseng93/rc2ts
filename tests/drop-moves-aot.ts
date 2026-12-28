import {Cfg,Blocks,Data,TypingEnv} from "./patch-blocks";
import {span} from "./mir-handles";
import {AddMovesForPackedDrops} from "../output/rustc_mir_transform/src/add_moves_for_packed_drops";
import {BasicBlock,Local,LocalDecl,SourceInfo,Statement,StatementKind,TerminatorKind} from "../output/rustc_mir_transform/src/patch.inputs";
import * as api from "../output/rustc_mir_transform/src/add_moves_for_packed_drops.api";
import type * as layout from "../output/rustc_const_eval/src/util/@alignment";
import type {FieldIdx} from "../output/rustc_abi/src/layout.types";
import {Align} from "../output/rustc_abi/src/lib.scalars";
import {WithRetag} from "../output/rustc_middle/src/mir/syntax.WithRetag.enum";

type T=unknown;
type Kind=api.Terminator<T>["kind"];
type Drop=api.Drop<T>;
const source_info=SourceInfo.outermost(span);
const unwind={} as Drop["unwind"];
function ensure(ok:boolean){if(!ok)throw Error("bad packed drop");}
function block(kind:Kind,is_cleanup=false):api.Block<T>{
    const block=new Data([], {source_info,kind}); block.is_cleanup=is_cleanup; return block;
}
function decl(ty:api.Ty<T>){
    const local=LocalDecl.new(ty,span);
    return local as LocalDecl<T>&{ty:api.Ty<T>};
}

class Prefix{
    constructor(private readonly value:api.Ty<T>){}
    ty(){return {ty:this.value};}
}
export function run(packed:boolean,sized:boolean,aligned:boolean){
    const pack:layout.AdtDef<T>={descr(){return "結構🦀";},repr(){return {pack:packed?Align.ONE:null};}};
    function makeType(tag:"Adt"|"Uint",def:layout.AdtDef<T>|null):api.Ty<T>{
        return {kind(){return {tag};},ty_adt_def(){return def;}} as api.Ty<T>;
    }
    const aggregate=makeType("Adt",pack),field=makeType("Uint",null);
    const base=new Prefix(aggregate);
    const env=new TypingEnv();
    let queries=0;
    const context:layout.TyCtxt<T>={
        layout_of(input:Parameters<layout.TyCtxt<T>["layout_of"]>[0]){
            ensure(input.typing_env===env&&input.value===field);
            queries++;
            return {ok:true as const,value:{align:aligned?Align.ONE:Align.FOUR,is_sized(){return sized;}}};
        },
        struct_tail_for_codegen(){return field;}
    };
    const tcx=context as api.TyCtxt<T>;
    const place=api.Place.input<T>({
        local:Local.new(0),projection:[{kind:"Field",Field:[0 as FieldIdx,field]}],
        ty(d,c){ensure(d===body&&c===tcx);return {ty:field};},
        iter_projections(){
            let more=true;
            return ():[layout.PlaceRef<T>,layout.PlaceElem]|null=>{
                if(!more)return null;
                more=false;
                return [base,{tag:"Field"}];
            };
        }
    });
    const target=BasicBlock.new(1),drop=BasicBlock.new(0);
    const before=api.TerminatorKind.Drop<T>({place,target,unwind,replace:true,drop});
    const first=block(before,true);
    const prior=Statement.new<T>(source_info,StatementKind.Nop);
    first.statements.push(prior);
    const blocks=new Blocks([first,block(TerminatorKind.Return,true)]);
    const body:api.Body<T>=new Cfg(blocks,[decl(aggregate)],tcx,env);
    const pass=new AddMovesForPackedDrops<T>();
    pass.run_pass(tcx,body);
    const changed=packed&&(!aligned||!sized);
    ensure(queries===(packed?1:0));
    const after=first.terminator.kind;
    if(after.tag!=="Drop")throw Error("drop gone");
    ensure(first.statements[0]===prior);
    if(!changed){
        ensure(after===before&&first.statements.length===1&&blocks.len()===2);
        return queries;
    }
    ensure(blocks.changes===1&&body.local_decls[1].ty===field&&body.local_decls.length===2);
    ensure(after!==before&&after.unwind===unwind&&after.replace&&after.drop===drop&&blocks.len()===3);
    if(!(after.place instanceof api.Place))throw Error("missing cleanup place");
    ensure(first.statements.length===3&&after.place.local===Local.new(1)&&!after.place.projection.length);
    const live=first.statements[1],move=first.statements[2];
    ensure(live.kind.kind==="StorageLive"&&live.kind.StorageLive===after.place.local&&live.source_info===source_info);
    if(move.kind.kind!=="Assign")throw Error("missing move");
    const assignment=move.kind.Assign;
    ensure(assignment.lhs.local===after.place.local&&move.source_info===source_info);
    const rv=assignment.rvalue;
    if(!("Use" in rv)||rv.kind!=="Use"||rv.Use[0].tag!=="Move")throw Error("bad operand");
    ensure(rv.Use[0].payload===place&&rv.Use[1]===WithRetag.Yes);
    const dest=blocks.at(after.target),dead=dest.statements[0].kind,go=dest.terminator.kind;
    ensure(dest.is_cleanup&&dead.kind==="StorageDead"&&dead.StorageDead===after.place.local);
    ensure(go.tag==="Goto"&&go.target===target&&go.loop_hint_attrs.length===0);
    pass.run_pass(tcx,body);
    ensure(blocks.len()===3&&queries===1&&after.place.ty(body,tcx).ty===field);
    return queries+blocks.len();
}
if(import.meta.main)console.log(run(true,true,false),run(true,true,true),run(false,true,false),run(true,false,true));
