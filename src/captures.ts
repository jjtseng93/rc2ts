import {Ty} from "./generic-types";
import {init_capture_kind_for_place,determine_capture_info} from "../output/rustc_hir_typeck/src/upvar.partial";
export {Ty};
export enum CaptureBy {Ref,Value,Use}
export enum BorrowKind {Immutable}
export enum Ordering {Less,Equal,Greater}
export class Place {
  constructor(readonly projections:Ty[]=[]){}
  deref_tys(){return this;}
  any_is_ref(){
    for(const t of this.projections)if(Ty.is_ref(t))return true;
    return false;
  }
}
export class UpvarCapture {
  static get ByValue(){return value;}
  static get ByUse(){return use;}
  static ByRef(_:BorrowKind){return new UpvarCapture(0);}
  constructor(readonly rank:number){}
  partial_cmp(other:UpvarCapture){
    if(this.rank===other.rank)return Ordering.Equal;
    if(this.rank&&other.rank)return null;
    return this.rank<other.rank?Ordering.Less:Ordering.Greater;
  }
}
const value=new UpvarCapture(2),use=new UpvarCapture(1);
export class CaptureInfo {
  constructor(readonly capture_kind:UpvarCapture,readonly capture_kind_expr_id:number|null){}
}
export class Closure {
  info=new Map<string,CaptureInfo>();
  values:string[]=[];
  constructor(readonly symbol:string,readonly clause:CaptureBy,readonly result:Ty){}
  record(key:string,index:number){
    const kind=init_capture_kind_for_place(new Place(),this.clause);
    const info=new CaptureInfo(kind,index),previous=this.info.get(key);
    this.info.set(key,previous?determine_capture_info(previous,info):info);
  }
}
