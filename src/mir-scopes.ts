import {Statement,StatementKind} from "./mir-cfg";
import type {region,Span,HirId} from "./thir";
import type {CFG} from "../output/rustc_mir_build/src/builder/cfg.partial";
import type {SourceInfo} from "./mir-cfg";
export type LintLevel=HirId|null;
export const LintLevel={Explicit(hir_id:HirId){return hir_id;},Inherited:null};
export type SourceScopeData={
  span:Span,parent_scope:number|null,inlined:null,inlined_parent_scope:null,local_data:{lint_root:HirId|null}
};
export enum DropKind {Storage,Value}
export enum ScheduleDrops {Yes,No}
export const OutsideGuard=0;
class Frame{
  readonly storage:number[]=[];
  constructor(readonly region:region.Scope,readonly source_scope:number){}
}
export class Scopes{
  readonly stack:Frame[]=[];
  push_scope(scope:region.Scope,source_scope:number){this.stack.push(new Frame(scope,source_scope));}
  pop_scope(scope:region.Scope){
    const frame=this.stack.pop();
    if(!(frame instanceof Frame) || frame.region!==scope)throw Error("unbalanced MIR scope");
  }
  remainder(){
    for(let i=this.stack.length-1;i>=0;i--){
      const frame=this.stack[i];
      if(frame.region.data>0)return frame.region;
    }
    throw Error("missing let remainder");
  }
  topmost(){const frame=this.stack.at(-1);return frame instanceof Frame?frame.region:null;}
  schedule_drop(scope:region.Scope,local:number,kind:DropKind){
    // Scalar and &str values have no destructor. Their storage still ends.
    if(kind===DropKind.Value)return;
    for(let i=this.stack.length-1;i>=0;i--){
      if(this.stack[i].region===scope){
        this.stack[i].storage.push(local);
        return;
      }
    }
    throw Error("missing storage scope");
  }
  leave<T>(cfg:CFG<T>,block:number,info:SourceInfo){
    const frame=this.stack.at(-1);
    if(!(frame instanceof Frame))throw Error("missing MIR scope");
    for(let i=frame.storage.length-1;i>=0;i--){
      cfg.push(block,Statement.new(info,StatementKind.StorageDead(frame.storage[i])));
    }
    return block;
  }
}
export const BlockFrame={
  SubExpr:0,
  Statement({ignores_expr_result}:{ignores_expr_result:boolean}){return ignores_expr_result?1:2;},
  is_statement(frame:number){return frame===1 || frame===2;}
};
export type Scope=region.Scope;
export enum DeclareLetBindings{LetNotPermitted}
export type LowerIfCondArgs={
  temp_scope_override:region.Scope|null,variable_source_info:SourceInfo,declare_let_bindings:DeclareLetBindings
};

// Normal-exit value drops before scalar replacement removes aggregate locals.
export class ValueScope<T>{
  readonly drops:{local:T,kind:DropKind}[]=[];
  readonly moved_locals=new Set<T>();
  schedule(local:T){this.drops.push({local,kind:DropKind.Value});}
}
