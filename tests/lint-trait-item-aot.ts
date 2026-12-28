import {AsyncFnInTrait,ASYNC_FN_IN_TRAIT} from "../output/rustc_lint/src/async_fn_in_trait";
import type {AsyncFnInTraitDiag,LateContext,hir} from "../output/rustc_lint/src/async_fn_in_trait.imports";
import type {Span as Range} from "../output/rustc_trait_selection/src/error_reporting/traits/@suggestions";
class Span implements Range{
  constructor(readonly start:number,readonly end:number){}
  lo(){return this.start;}
  hi(){return this.end;}
  with_lo(v:number){return new Span(v,this.end);}
  with_hi(v:number){return new Span(this.start,v);}
  shrink_to_lo(){return new Span(this.start,this.start);}
  shrink_to_hi(){return new Span(this.end,this.end);}
  is_empty(){return this.start===this.end;}
}
class Context{
  sess=this;
  feature=false;
  reachable=true;
  missing=false;
  result=new Span(22,24);
  block=new Span(25,37);
  features(){return this;}
  return_type_notation(){return this.feature;}
  effective_visibilities(_unit:[]){return this;}
  is_reachable(id:unknown){return id===4&&this.reachable;}
  source_map(){return this;}
  span_extend_while_whitespace(s:Range){return s.with_hi(s.hi()+1);}
  hir_node_by_def_id(id:unknown){if(id!==9)throw Error("opaque");return this;}
  expect_opaque_ty(){
    const args={constraints:[this]};
    const path={segments:[{args}]};
    const ref={trait_ref:{path}};
    const bound={tag:"Trait" as const,trait_ref:ref};
    return {bounds:this.missing?[]:[bound]};
  }
  ty(){return {span:this.result};}
  hir_body(id:unknown){
    if(id!==7)throw Error("body");
    return {value:{span:this.block}};
  }
  emit_node_span_lint(lint:typeof ASYNC_FN_IN_TRAIT,id:unknown,span:Range,diag:AsyncFnInTraitDiag){
    console.log(lint===ASYNC_FN_IN_TRAIT,id,span.lo(),span.hi());
    const edits=diag.sugg;
    if(!edits){console.log("none");return;}
    for(const [range,text] of edits)console.log(range.lo(),range.hi(),JSON.stringify(text));
  }
}
const tcx=new Context(),cx:LateContext<unknown>={tcx};
const asyncness={tag:"Async" as const,async_span:new Span(1,6)};
const kind={tag:"OpaqueDef" as const,opaq_def:{def_id:9}};
const output={tag:"Return" as const,ty:{kind}};
const sig={header:{asyncness},decl:{output}};
const item:hir.TraitItem<unknown>={
  hir_id(){return 15;},
  owner_id:{def_id:4},
  kind:{tag:"Fn",sig,body:{tag:"Provided",body:7}}
};
const pass=new AsyncFnInTrait();
console.log(pass.name(),pass.get_lints()[0]===ASYNC_FN_IN_TRAIT);
pass.check_trait_item(cx,item);
tcx.result=new Span(18,18);
tcx.block=new Span(19,21);
pass.check_trait_item(cx,item);
tcx.feature=true;
pass.check_trait_item(cx,item);
tcx.feature=false;
tcx.reachable=false;
pass.check_trait_item(cx,item);
tcx.reachable=true;
tcx.missing=true;
pass.check_trait_item(cx,item);
