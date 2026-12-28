import {expand} from "../output/rustc_builtin_macros/src/rustdoc_skip_body";
import {Annotatable,Delimiter,Spacing,token,Ident,type Attribute,type AttrItem,type Block,type Expr,type ExprKind,type Span,type Stmt} from "../output/rustc_builtin_macros/src/rustdoc_skip_body.imports";
import {Item,Associated,AttributeItemKind,AttributeAssocKind} from "../src/attr-input";
import {Path} from "../output/rustc_ast/src/ast.partial";
import {Quad,Pair} from "../src/stream";
const sp:Span={lo:2,hi:11};
class Builder{
 errors:string[]=[];
 normal:AttrItem[]=[];
 bodies:Block[]=[];
 loops:ExprKind[]=[];
 output:Expr[]=[];
 dcx(){return this}
 struct_span_err(span:Span,message:string){return {emit:()=>{this.errors.push(message)}}}
 path_ident(span:Span,id:Ident){return Path.from_ident(id)}
 attr_nested(inner:AttrItem,span:Span):Attribute{this.normal.push(inner);return {span}}
 attr_nested_word(outer:string,inner:string,span:Span):Attribute{console.log(outer,inner);return {span}}
 expr_block(b:Block):Expr{this.bodies.push(b);return {span:b.span,attrs:[]}}
 expr(span:Span,kind:ExprKind):Expr{this.loops.push(kind);return {span,attrs:[]}}
 block(span:Span,stmts:Stmt[]):Block{return {span,stmts}}
 stmt_expr(expr:Expr):Stmt{this.output.push(expr);return {span:expr.span}}
}
class Meta{constructor(readonly word:boolean){} is_word(){return this.word}}
const cx=new Builder(),word=new Meta(true),old={span:sp,stmts:[]};
const f={body:old,define_opaque:null},g={body:old,define_opaque:null};
const item=Annotatable.Item(new Item(new AttributeItemKind({tag:"Fn",node:f})));
const assoc=Annotatable.AssocItem(new Associated(new AttributeAssocKind({tag:"Fn",node:g})),null);
const r=expand(cx,sp,word,item);
expand(cx,sp,word,assoc);
console.log(r[0]===item,cx.loops.length,cx.loops[0].tag,cx.bodies[0]===old,cx.bodies[1]===old,f.body.stmts.length,g.body.stmts.length);
const cfg=cx.normal[0],a=cfg.args.value.tokens.get(0),b=cfg.args.value.tokens.get(1);
if(!(a instanceof Pair&&b instanceof Quad))throw Error("tokens");
const arg=b.tts.get(0);
if(!(arg instanceof Pair))throw Error("group");
const x=a.first.kind,y=arg.first.kind;
if(typeof x==="number"||typeof y==="number"||x.tag!==token.Ident||y.tag!==token.Ident)throw Error("identifier");
console.log(cfg.path.segments[0].ident.name,x.first,y.first,b.delim===Delimiter.Parenthesis,b.spacing.open===Spacing.JointHidden,b.spacing.close===Spacing.Alone);
expand(cx,sp,new Meta(false),Annotatable.Other("🦀"));
console.log(cx.errors.length);
const noBody={body:null,define_opaque:null};
expand(cx,sp,word,Annotatable.Item(new Item(new AttributeItemKind({tag:"Fn",node:noBody}))));
if(cx.loops.length!==2||cx.errors.length!==2||noBody.body!==null)throw Error("unexpected body");
let rejected=false;
try{expand(cx,sp,word,Annotatable.Item(new Item(new AttributeItemKind({tag:"Fn",node:{define_opaque:null}}))));}
catch(e){if(e instanceof TypeError)rejected=true;else throw e;}
if(!rejected)throw Error("incomplete function");
