import {CFG} from "../output/rustc_mir_build/src/builder/cfg";
import {type thir,type SourceInfo} from "../output/rustc_mir_build/src/builder/coverageinfo.api";
import {UnrollAttr} from "../output/rustc_attr_ir/src/data_structures.AttributeKind";

import {Builder} from "../output/rustc_mir_build/src/builder/coverageinfo";
import {hir_id,Types} from "./temp-state";

const source:SourceInfo={span:{lo:1,hi:7},scope:0};
class Markers extends Builder<null>{
  readonly tcx=new Types();
  readonly hir_id=hir_id;
  readonly cfg=new CFG<null>();
  readonly thir=this;
  readonly rows=new Map<number,thir.Expr<null>>();
  at(id:number){
    const v=this.rows.get(id);
    if(!v)throw RangeError("missing expression");
    return v;
  }
  source_info(span:SourceInfo["span"]){return {span,scope:0};}
}
export function run(){
  const b=new Markers(),cfg=b.cfg;
  const entry=cfg.start_new_block(),exit=cfg.start_new_block(),cleanup=cfg.start_new_cleanup_block();
  const place={local:2,projection:[]};
  b.push_coverage_point_for_expr(entry,source,hir_id);
  cfg.push_assign_unit(entry,source,place,{types:{unit:"()"}});
  cfg.push_assign_constant(entry,source,place,{span:source.span,user_ty:null,const_:{ty:"i32",value:"42"}});
  cfg.push_fake_read(entry,source,{tag:"ForLet",data:{local_def_index:42}},place);
  cfg.push_place_mention(entry,source,place);
  const before=cfg.statements(entry);
  const hints=[UnrollAttr.Hint,UnrollAttr.Count(4)];
  const branch=cfg.goto_with_hints(entry,source,exit,hints);
  const ret={tag:"Return"} as const;cfg.terminate(exit,source,ret);
  cfg.goto(cleanup,source,exit);
  if(cfg.assert_terminator(entry)!==branch||cfg.assert_terminator_mut(entry)!==branch||!("loop_hint_attrs" in branch.kind)||branch.kind.loop_hint_attrs!==hints)throw Error("edge metadata");
  if(cfg.statements_mut(entry)!==before)throw Error("statement ownership");
  const blocks=cfg.into_basic_blocks();
  return blocks;
}
if(import.meta.main){
  const blocks=run();
  for(const bb of blocks.raw){
    console.log(bb.terminator.kind.tag,bb.is_cleanup);
    for(const stmt of bb.statements){
      const kind=stmt.kind;
      if("Assign" in kind){
        const dest=kind.Assign[0],rvalue=kind.Assign[1];
        if(rvalue.tag!=="Use"||rvalue.operand.tag!=="Constant")throw Error("expected constant");
        const c=rvalue.operand.data.const_;
        console.log(kind.tag,dest.local,c.ty,c.value);
      }else console.log(kind.tag);
    }
  }
}
