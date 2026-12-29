import {ItemLocalId} from "../src/hir-id";
import {ScopeTree,methods,Scope,ScopeData,FirstStatementIndex} from "../output/rustc_middle/src/middle/region";
import {Statements,Node,DUMMY_SP,TyCtxt,type HirId} from "../output/rustc_middle/src/middle/region.api";
import {Span} from "../output/rustc_span/src/lib.trim";
import {CompilerInput,Session} from "../src/interface";
import {Ok} from "../src/compat";
import {ImplicitCtxt,tls} from "../output/rustc_middle/src/ty/context/tls";

const id=(n:number)=>new ItemLocalId(n);
const root=new Scope(id(0),ScopeData.Destruction),inner=new Scope(id(2),ScopeData.Node);
const fsi=FirstStatementIndex.from_usize(1);
const remainder=new Scope(id(1),ScopeData.Remainder(fsi));
const tree=ScopeTree.default();
tree.record_scope_parent(root,null);
tree.record_scope_parent(inner,remainder);
tree.record_scope_parent(remainder,root);
tree.backwards_incompatible_scope.insert(id(1),inner);
tree.record_var_scope(id(8),remainder);
if(tree.var_scope(id(8))!==remainder||tree.var_scope(id(3))!==null)throw Error("variables");
if(!tree.is_subscope_of(inner,new Scope(id(0),ScopeData.Destruction))||tree.is_subscope_of(root,inner))throw Error("parents");
const t=tree.temporary_scope(id(2));
if(t.temp_lifetime!==remainder||t.backwards_incompatible!==inner)throw Error("enclosing scope");
tree.record_extended_temp_scope(id(2),null);
if(tree.temporary_scope(id(2)).temp_lifetime!==null)throw Error("Some(None)");
tree.record_extended_temp_scope(id(2),root);
if(tree.temporary_scope(id(2)).temp_lifetime!==root)throw Error("explicit lifetime");
const guard=new Scope(id(7),ScopeData.MatchGuard),child=new Scope(id(5),ScopeData.Node);
tree.record_scope_parent(child,guard);
if(tree.temporary_scope(id(5)).temp_lifetime!==guard)throw Error("guard");

const span=Span.with_root_ctxt(3,17),stmt=Span.with_root_ctxt(11,12);
const gcx={sess:new Session({input:CompilerInput.Str("樹🦀.rs","fn main() {}")})};
const tcx=new TyCtxt(gcx,{
    hir_span(h:HirId){if(h.local_id.index()!==1)throw Error("wrong key");return span},
    hir_node(){return {tag:Node.Block,value:{stmts:new Statements([{span},{span:stmt}])}}}
});
if(methods.span(remainder,tcx,tree)!==DUMMY_SP)throw Error("empty");
tree.root_body={owner:{def_id:{local_def_index:2}},local_id:id(0)};
const trimmed=methods.span(remainder,tcx,tree);
if(trimmed.lo()!==11||trimmed.hi()!==17)throw Error("partial block");
const context=ImplicitCtxt.new(gcx);
context.tcx=tcx;
let error="";
try{tls.enter_context(context,()=>new ScopeTree().default_temporary_scope(remainder));}
catch(e){error=String(e)}
if(!error.includes("no enclosing temporary scope at byte 0"))throw Error(error);
let output="";
const r=remainder.fmt({write_str(value:string){output+=value;return Ok(undefined)}});
if(!r.ok||output!=="Remainder { block: 1, first_statement_index: 1}")throw Error(output);
console.log("scope tree OK");
