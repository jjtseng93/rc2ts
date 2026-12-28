import {CheckPackedRef} from "../output/rustc_mir_transform/src/check_packed_ref";
import type {Body, TyCtxt, Place, ty, diagnostics} from "../output/rustc_mir_transform/src/@check_packed_ref";
import type {AdtDef, PlaceRef, PlaceElem, Ty} from "../output/rustc_const_eval/src/util/@alignment";
import type {BasicBlock,BorrowKind,Local,Region,SourceInfo,Span,SourceScope} from "../output/rustc_middle/src/mir/mod.walk";
import {FakeBorrowKind} from "../output/rustc_middle/src/mir/syntax.FakeBorrowKind.enum";
import {MutBorrowKind} from "../output/rustc_middle/src/mir/syntax.MutBorrowKind.enum";
import type {DefId} from "../output/rustc_span/src/def_id.types";
import type {FieldIdx} from "../output/rustc_abi/src/layout.types";
import type {Ty as MirTy} from "../output/rustc_middle/src/mir/mod.walk";
import {DoubleEnded} from "../src/host-adaptors";
import {Align} from "../output/rustc_abi/src/lib.scalars";

function verify(v:boolean){if(!v)throw Error("invalid MIR borrow walk");}
export function runBorrow(derived:boolean,hasImpl:boolean,packed:boolean,span={lo:17} as Span & {lo:number}){
  const id={} as DefId,parent={} as DefId;
  const source_info:SourceInfo & {span:{lo:number}}={span,scope:0 as SourceScope};
  const errors:diagnostics.UnalignedPackedRef[]=[], log:string[]=[];
  const adt:AdtDef<1>={descr(){return "結構🦀";},repr(){return {pack:packed?Align.ONE:null};}};
  function makeType(tag:"Adt"|"Uint",def:AdtDef<1>|null):Ty<1>{
    return {ty_adt_def(){return def;},kind(){return {tag};}};
  }
  const aggregate=makeType("Adt",adt),type=makeType("Uint",null);
  const base:PlaceRef<1>={ty(d,t){verify(d===body&&t===tcx);return {ty:aggregate};}};
  const env:ty.TypingEnv<1>={as_query_input(value){return {typing_env:env,value};}};
  const place:Place<1>={
    local:1 as Local,projection:[{kind:"Field",Field:[0 as FieldIdx,{} as MirTy<1>]}],
    ty(d,t){verify(d===body&&t===tcx);return {ty:type};},
    iter_projections(){
      log.push("pull");
      let more=true;
      return new DoubleEnded<[PlaceRef<1>,PlaceElem]>({next_back(){
        if(!more)return null;
        more=false;
        return [base,{tag:"Field"}];
      }});
    },
  };
  const region={} as Region<1>;
  function block(bk:BorrowKind){
    const Ref:[Region<1>,BorrowKind,Place<1>]=[region,bk,place];
    const Assign:[Place<1>,{kind:"Ref";Ref:typeof Ref}]=[place,{kind:"Ref",Ref}];
    const stmt={source_info,debuginfos:[],kind:{kind:"Assign" as const,Assign}};
    return {statements:[stmt],after_last_stmt_debuginfos:[],terminator:{source_info,kind:{tag:"Return" as const}}};
  }
  const blocks=[block({tag:"Fake",data:FakeBorrowKind.Shallow}),block({tag:"Shared"}),block({tag:"Mut",kind:MutBorrowKind.Default})];
  const indexed:{v0:BasicBlock;v1:ReturnType<typeof block>}[]=[];
  for(let i=0;i<blocks.length;i++)indexed.push({v0:i as BasicBlock,v1:blocks[i]});
  const body:Body<1>={
    source:{instance:{def_id(){return id;}}},
    basic_blocks:{iter_enumerated(){return indexed;}},
    local_decls(){throw Error("unexpected local lookup");},
    typing_env(cx){verify(cx===tcx);log.push("env");return env;},
    source_info(location){log.push("span"+location.block+"."+location.statement_index);return source_info;},
  };
  const tcx:TyCtxt<1>={
    layout_of(input){
      verify(input.typing_env===env&&input.value===type);
      return {ok:true,value:{align:Align.FOUR,is_sized(){return true;}}};
    },
    struct_tail_for_codegen(){throw Error("unexpected tail");},
    trait_impl_of_assoc(item){verify(id===item);log.push("lookup");return hasImpl?parent:null;},
    is_builtin_derived(item){verify(parent===item);log.push("derive");return derived;},
    dcx(){return {emit_err(err){verify(err.span===span);errors.push(err);}};},
  };
  const lint=new CheckPackedRef<1>();
  verify(lint.name()==="CheckPackedRef");
  lint.run_lint(tcx,body);
  return {log,errors};
}
if(import.meta.main){
  for(const link of [false,true]){
    const {log,errors}=runBorrow(false,link,true);
    verify(log[0]==="env"&&log[1]==="pull"&&log[2]==="span1.0");
    verify(errors.length===2&&errors[1].ty_descr==="結構🦀"&&errors[1].align===1n);
    console.log(log.join(" "),errors.length);
  }
  const ok=runBorrow(false,true,false);
  verify(ok.log.join(",")==="env,pull,pull"&&ok.errors.length===0);
  let aborted=false;
  try{runBorrow(true,true,true);}catch{aborted=true;}
  verify(aborted);
}
