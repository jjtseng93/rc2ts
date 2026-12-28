import type {Statement,CFG} from "../output/rustc_mir_build/src/builder/coverageinfo.api";

import {ItemLocalId} from "../src/hir-id";

export const hir_id={owner:{def_id:{local_def_index:4}},local_id:new ItemLocalId(5)};
export const region_scope={local_id:new ItemLocalId(1),data:{tag:"Node"} as const};
export class Graph implements CFG<null>{
  rows:Statement<null>[][]=[[]];
  start_new_block(){return this.rows.push([])-1;}
  push(block:number,s:Statement<null>){
    const row=this.rows.at(block);
    if(!row||block<0)throw RangeError("missing block");
    row.push(s);
  }
  terminate():never{throw Error("unexpected terminator in operand");}
  goto():never{throw Error("unexpected goto in operand");}
}
export class Types{
  readonly sess=this;
  is_thread_local_static(){return false;}
  unsized=false;
  copy=false;
  checks=0;
  instrument_coverage(){return true;}
  instrument_coverage_branch(){return false;}
  instrument_coverage_condition(){return false;}
  features(){return this;}
  unsized_fn_params(){return this.unsized;}
  type_is_copy_modulo_regions(){this.checks++;return this.copy;}
  mk_place_elems(values:readonly {tag:"Deref"}[]){return values.slice();}
}
