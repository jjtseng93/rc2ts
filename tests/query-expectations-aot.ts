import {provide} from "../output/rustc_lint/src/expect";
import type {Attribute,Providers,TyCtxt,StableLintExpectationId,LintExpectationId,LintExpectation} from "../output/rustc_lint/src/@expect";
import {ClonePairs} from "../src/collections";
import {UNFULFILLED_LINT_EXPECTATIONS} from "../output/rustc_lint_defs/src/builtin";
const tag=42;
class Registry implements Providers{
  lint_expectations!:Providers["lint_expectations"];
  check_expectations!:Providers["check_expectations"];
  constructor(){provide(this);}
}
const providers=new Registry(),calls:number[]=[],events:string[]=[];
let copies=0;
class Expected implements LintExpectation{
  readonly emission_span:{lo:number,hi:number};
  constructor(readonly id:number,readonly reason:string|null,readonly lint_tool:string|null,readonly is_unfulfilled_lint_expectations=false){
    this.emission_span={lo:id,hi:id+1};
  }
  clone(){copies++;return new Expected(this.id,this.reason,this.lint_tool,this.is_unfulfilled_lint_expectations);}
}
class Ignored{constructor(readonly attr_id:number){}}
class Check{constructor(readonly attr_id:Ignored){}}
class Stable{constructor(readonly hir_id:Id,readonly lint_index:number){}}
class Id{
  constructor(readonly n:number){}
  get_attrs(cx:TyCtxt):readonly Attribute[]{
    if(cx!==tcx)throw Error("context");
    calls.push(this.n);
    if(this.n===0)return [];
    const rows=[this.n,this.n+1].map(attr_id=>new Check(new Ignored(attr_id)));
    return [{tag:1},{tag:0,v0:7},{tag:0,v0:{tag,LintCheck:rows}},{tag:0,v0:{tag,LintCheck:[]}}];
  }
}
const owners=[{def_id:{local_def_index:1}},{def_id:{local_def_index:2}}];
function key(n:number,lint_index=0){return new Stable(new Id(n),lint_index);}
const first=ClonePairs.new<[StableLintExpectationId,LintExpectation]>(),second=ClonePairs.new<[StableLintExpectationId,LintExpectation]>();
first.push([key(1),new Expected(1,null,null)]);
first.push([key(2,1),new Expected(2,null,null)]);
second.push([key(3),new Expected(3,"🦀","clippy")]);
second.push([key(4),new Expected(4,null,null,true)]);
let ids:LintExpectationId[]=[{tag:"Stable",Stable:key(1)},{tag:"Unstable",Unstable:{attr_id:3,lint_index:1}}];
const title="this lint expectation is unfulfilled";
const note="the `unfulfilled_lint_expectations` lint can't be expected and will always produce this message";
const tcx:TyCtxt={
  hir_crate_items(){return {owners(){return owners;}};},
  shallow_lint_levels_on(owner){return {expectations:owner.def_id.local_def_index===1?first:second};},
  lint_expectations(){return list;},
  dcx(){return {steal_fulfilled_expectation_ids(){
    const taken=ids;ids=[];
    return {iter(){return taken;}};
  }};},
  diagnostics:{Expectation:{diag:title,note,rationale:"{$rationale}"}},
  emit_node_span_lint(lint,id,span,event){
    if(lint!==UNFULFILLED_LINT_EXPECTATIONS)throw Error("wrong lint");
    const msg=event.template.diag+span.lo;
    events.push(msg);
    if(event.rationale){
      const text=event.rationale.rationale;
      events.push(event.template.rationale.replace("{$rationale}",()=>text));
    }
    if(event.note)events.push(event.template.note);
  }
};
const list=providers.lint_expectations(tcx);
if(copies!==4||list.iter().length!==4)throw Error("clone");
providers.check_expectations(tcx,null);
if(events.join()!==[title+3,"🦀",title+4,note].join()||calls.join()!=="1,1,2,3,4")throw Error(events.join()+":"+calls.join());
events.length=0;
providers.check_expectations(tcx,"clippy");
if(events.join()!==[title+3,"🦀"].join())throw Error("filter");
for(const bad of [key(0),key(1,3)]){
  ids=[{tag:"Stable",Stable:bad}];
  let error="";
  try{providers.check_expectations(tcx,null);}catch(e){error=String(e);}
  if(!error.includes(bad.hir_id.n===0?"None":"index out of bounds"))throw Error(error);
}
