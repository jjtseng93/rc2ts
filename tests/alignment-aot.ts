import {place_unalignment} from "../output/rustc_const_eval/src/util/alignment";
import type {AdtDef,Place,PlaceRef,PlaceElem,HasLocalDecls,Ty,TyCtxt,ty} from "../output/rustc_const_eval/src/util/@alignment";
import {Align} from "../output/rustc_abi/src/lib.scalars";
import {DoubleEnded} from "../src/host-adaptors";

function verify(v:boolean){if(!v)throw Error("invalid layout query");}
export function runLayout(log:string[],items:(Align|null|"Deref"|"NoAdt")[],align:Align|null,tail:"Slice"|"Str"|"Bool"|"Sized"){
  const decls:HasLocalDecls<1>={local_decls(){throw Error("unexpected access");}};
  function makeType(adt:AdtDef<1>|null):Ty<1>{
    return {ty_adt_def(){return adt;},kind(){return {tag:tail==="Sized"?"Bool":tail};}};
  }
  const type=makeType(null),env:ty.TypingEnv<1>={as_query_input(value){return {typing_env:env,value};}};
  const tcx:TyCtxt<1>={
    layout_of(input){
      verify(input.value===type&&input.typing_env===env);log.push("layout");
      return align?{ok:true,value:{align,is_sized(){log.push("sized");return tail==="Sized";}}}:{ok:false,error:{} as Extract<ReturnType<TyCtxt<1>["layout_of"]>,{ok:false}>["error"]};
    },
    struct_tail_for_codegen(v,e){verify(v===type&&e===env);log.push("tail");return type;},
  };
  const ids=new Map<AdtDef<1>,{n:number,pack:Align|null}>();
  const place:Place<1>={
    ty(d,c){verify(d===decls&&c===tcx);log.push("ty");return {ty:type};},
    iter_projections(){
      let i=items.length;
      return new DoubleEnded<[PlaceRef<1>,PlaceElem]>({next_back(){
        if(!i)return null;
        const n=--i,v=items[n];
        log.push("pull"+n);
        const adt:AdtDef<1>={descr(){return "struct";},repr(){return {pack:typeof v==="string"?null:v};}};
        ids.set(adt,{n,pack:typeof v==="string"?null:v});
        return [{ty(d,c){verify(d===decls&&c===tcx);log.push("base"+n);return {ty:makeType(v==="NoAdt"?null:adt)};}},{tag:v==="Deref"?"Deref":"Field"}];
      }});
    }
  };
  const result=place_unalignment(tcx,decls,env,place);
  if(!result)return -1;
  const hit=ids.get(result[0]);
  if(!hit||hit.pack!==result[1])throw Error("changed tuple");return hit.n;
}
if(import.meta.main){
  const log:string[]=[];
  verify(runLayout(log,[Align.ONE,"Deref",Align.FOUR,Align.FOUR],Align.EIGHT,"Bool")===3);
  verify(runLayout(log,["NoAdt",null],Align.ONE,"Bool")===-1);
  verify(runLayout(log,[Align.ONE],Align.ONE,"Slice")===-1);
  verify(runLayout(log,[Align.ONE],null,"Sized")===0);
  console.log(log.join(" "));
}
