import {Definition,Binding,Primitive,DUMMY_NODE_ID,PartialRes,type Res,type TyCtxt} from "./lowering";
import {Expr,Pat,PathSegment,Stmt,Ty,type Path,type Block,type Local} from "../output/rustc_ast/src/ast.partial";
import type {Ident,Span} from "./parse-compat";
export {BindingMode} from "../output/rustc_ast/src/ast.partial";
export {Expr,Pat,PathSegment,Stmt,Ty,type Path,type Block,type Local};
export {Definition,Res,PartialRes,type Ident,type NodeId,type Option,type QSelf,type Span,None} from "./lowering";
export {PrimTy} from "../output/rustc_hir/src/hir.partial";

export const ValueNS=0,TypeNS=1;
export type Namespace=typeof ValueNS|typeof TypeNS;
export class PathSource {
  private constructor(readonly ns:Namespace){}
  static get Type(){return new PathSource(TypeNS);}
  static Expr(_parent:Expr|null){return new PathSource(ValueNS);}
  namespace(){return this.ns;}
  defer_to_typeck(){return true;}
  is_expected(res:Res){return this.ns===TypeNS?res instanceof Primitive:res instanceof Binding || res instanceof Definition && res.kind==="Fn";}
}
export type Segment=PathSegment;
export const Segment={from_path(p:Path){return p.segments;}};
export class Finalize {
  private constructor(readonly node_id:number,readonly path_span:Span){}
  static new(id:number,span:Span){return new Finalize(id,span);}
}
import type {DiagMetadata} from "../output/rustc_resolve/src/late.partial";
export {sym} from "../output/rustc_span/src/symbol.partial";
export class Bindings {
  // Ident is already normalized by the lexer. Only local by-value bindings
  // are reachable on this path. Macro globals have a pre-resolved NodeId.
  readonly map=new Map<string,Res>();
  insert(ident:Ident,res:Res){this.map.set(ident.name,res);}
  contains_key(ident:Ident){return this.map.has(ident.name);}
  get(ident:Ident){return this.map.get(ident.name);}
  extend(other:Bindings){
    if(!(other instanceof Bindings))throw TypeError("expected a pattern binding map");
    for(const [name,value] of other.map)this.map.set(name,value);
  }
}
export class Rib {
  readonly bindings=new Bindings();
  static new(){return new Rib();}
}
// Preserve Vec::last_mut and pop over one homogeneous native array.
export class Ribs {
  readonly values=[Rib.new()];
  push(rib:Rib){this.values.push(rib);}
  last_mut(){return this.values[this.values.length-1];}
  pop(){
    const last=this.last_mut();
    this.values.pop();
    return last;
  }
}
export class Resolver {
  readonly partial_res_map:Map<number,PartialRes>;
  readonly pat_span_map=new Map<number,Span>();
  constructor(tcx:TyCtxt,public nodeIndex:number){this.partial_res_map=tcx.partial_res_map;}
  readonly features={f16(){return false;},f128(){return false;}};
  expr_id(expr:Expr){
    if(!(expr instanceof Expr))throw TypeError("expected expression");
    return this.node_id(expr.id);
  }
  node_id(id:number){return id===DUMMY_NODE_ID?++this.nodeIndex:id;}
  record_partial_res(node_id:number,resolution:PartialRes){
    if(this.partial_res_map.has(node_id))throw Error("path resolved multiple times");
    this.partial_res_map.set(node_id,resolution);
  }
  record_pat_span(node:number,span:Span){this.pat_span_map.set(node,span);}
  resolve_ident_in_lexical_scope(ident:Ident,stack:Ribs){
    const ribs=stack.values;
    for(let i=ribs.length-1;i>=0;i--){
      const res=ribs[i].bindings.get(ident);
      if(res)return res;
    }
    return null;
  }
  report_error(span:Span,ident:Ident):never{
    throw SyntaxError("E0416: identifier "+ident.name+" is bound more than once at byte "+span.lo);
  }
  feature_err(_sym:string,span:Span,msg:string):never{throw SyntaxError("E0658: "+msg+" at byte "+span.lo);}
  unresolved(ident:Ident,ns:Namespace,meta:DiagMetadata):never{
    const category=ns===TypeNS?"E0412: cannot find type":"E0425: cannot find value";
    const binding=meta.current_let_binding;
    const span=meta.current_type_path??meta.in_assignment??ident.span;
    const where=binding && !meta.is_assign_rhs?" in let binding at byte "+binding[0].lo:" at byte "+span.lo;
    throw SyntaxError(category+" `"+ident.name+"` in this scope"+where);
  }
}

// The derived Walkable field traversal for the current AST projection.
// Keep NodeIds produced by macro expansion and allocate only missing ones.
export abstract class Visitor {
  abstract readonly diag_metadata:DiagMetadata;
  abstract readonly ribs:Ribs[];
  constructor(readonly r:Resolver){}
  resolve_path(path:Segment[],ns:Namespace,finalize:Finalize,source:PathSource){
    if(path.length!==1 || path[0].args)throw SyntaxError("expected a single local name");
    const id=path[0].id=this.r.node_id(path[0].id);
    const res=this.resolve_ident_in_lexical_scope(path[0].ident,ns);
    if(!res)return null;
    const result=new PartialRes(res);
    this.r.record_partial_res(id,result);
    return result;
  }
  // Only the two namespaces traversed at late resolution are active.
  ribs_for(ns:Namespace){return ns===ValueNS?this.ribs[ValueNS]:this.ribs[TypeNS];}
  abstract resolve_ident_in_lexical_scope(ident:Ident,ns:Namespace):Res|null;
  abstract visit_block(block:Block):void;
  abstract visit_ty(ty:Ty):void;
  abstract visit_local(local:Local):void;
  abstract visit_expr(expr:Expr):void;
  visit_stmt(stmt:Stmt){
    if(!(stmt instanceof Stmt))throw TypeError("expected AST statement");
    stmt.id=this.r.node_id(stmt.id);
    const kind=stmt.kind;
    switch(kind.tag){
      case "Let":{
        const local=kind.local;
        local.id=this.r.node_id(local.id);
        local.pat.id=this.r.node_id(local.pat.id);
        this.visit_local(local);
        break;
      }
      case "Expr":case "Semi":this.visit_expr(kind.expr);break;
      case "Empty":break;
      default:throw SyntaxError("unsupported statement "+kind.tag);
    }
  }
  walk_expr(expr:Expr){
    if(!(expr instanceof Expr))throw TypeError();
    const k=expr.kind;
    switch(k.tag){
      case "Binary":case "AssignOp":this.visit_expr(k.two);this.visit_expr(k.three);break;
      case "Paren":this.visit_expr(k.inner);break;
      case "Unary":this.visit_expr(k.operand);break;
      case "Block":this.visit_block(k.first);break;
      case "Call":case "Tup":
        if(k.tag==="Call")this.visit_expr(k.fun);
        for(let i=0;i<k.args.length;i++)this.visit_expr(k.args[i]);
        break;
      case "FormatArgs":
        for(const arg of k.fmt.arguments.all_args())this.visit_expr(arg.expr);
        break;
      case "Lit":case "Path":break;
      default:throw SyntaxError("unsupported expression "+k.tag);
    }
  }
  walk_ty(ty:Ty){
    if(!(ty instanceof Ty))throw TypeError();
    if(ty.kind.tag==="Paren")this.visit_ty(ty.kind.parent);
  }
}
