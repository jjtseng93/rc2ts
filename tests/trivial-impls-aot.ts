import {lift,traversal,TrivialTypeTraversalImpls} from "../output/rustc_type_ir/src/macros";
import type {crate} from "../output/rustc_type_ir/src/@macros";

interface Ctx {DefId:number; LateParamRegionKind:string}
class Folder {
  declare readonly Error:string;
  cx():Ctx{throw Error("atomic values must not ask for a context");}
}
class Visitor {
  declare readonly Interner:Ctx;
  declare readonly Result:string;
  calls=0;
  readonly VisitorResult={output:()=>{this.calls++;return "🦀";}};
}
class BreakVisitor {
  declare readonly Interner:Ctx;
  declare readonly Result:{tag:string};
  readonly VisitorResult={output(){return {tag:"Continue"};}};
}

const bool=TrivialTypeTraversalImpls(["bool"]);
type Reject<T extends false>=T;
type _badType=Reject<"u128" extends crate.Type ? true : false>;
type _badReceiver=Reject<number extends Parameters<InstanceType<typeof bool.TypeVisitable<Ctx>>["visit_with"]>[0]?true:false>;
type _notLifted=Reject<{scope:string;kind:string} extends Parameters<InstanceType<typeof lift<Ctx>>["lift_to_interner"]>[0]?true:false>;

export function verify(){
  const f=new traversal.TypeFoldable<Ctx>(),folder=new Folder();
  const n=(1n<<100n)+123n,wr=f.try_fold_with(n,folder);
  if(!wr.ok||wr.value!==n||f.fold_with(true,folder)!==true)throw Error("fold");
  const atomic={kind:"BoundVar",value:3} as unknown as crate.Ty<"crate::BoundVar">;
  if(f.fold_with(atomic,folder)!==atomic)throw Error("opaque value");
  const v=new traversal.TypeVisitable<Ctx>(),visitor=new Visitor();
  const ret:string=v.visit_with(33,visitor);
  if(ret!=="🦀"||v.visit_with(atomic,new BreakVisitor()).tag!=="Continue")throw Error("result dispatch");
  new traversal.GenericTypeVisitable<Visitor>().generic_visit_with(undefined,visitor);
  if(visitor.calls!==1)throw Error("visited a leaf twice");
  const r={scope:4,kind:"區域🚀"},c={DefId:1,LateParamRegionKind:"A"};
  const entry=new lift<Ctx>();
  if(entry.lift_to_interner(r,c)!==r||entry.type!=="crate::LateParamRegion<I>")throw Error("lift");
  if(!new bool.TypeFoldable<Ctx>().fold_with(true,folder))throw Error("bool");
}
if(import.meta.main)verify();
