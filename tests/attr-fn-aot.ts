import {expand_kernel} from "../output/rustc_builtin_macros/src/offload";
import {ast,Ident,Delimiter,TokenStream,type ExtCtxt,type Offload,type Span} from "../output/rustc_builtin_macros/src/offload.imports";
import {Const,Expr,ExprKind,MacCall} from "../output/rustc_ast/src/ast.partial";
import {DelimSpan,Spacing} from "../output/rustc_ast/src/tokenstream.partial";
import {Pair} from "../src/stream";

const sp={lo:3,hi:5},ident=Ident.new("核🦀",sp);
class Part{
  constructor(readonly span:Span){}
  clone(){return new Part(this.span);}
}
class Param{constructor(public pat:Part){}}
class Decl{inputs=[new Param(new Part(sp)),new Param(new Part({lo:8,hi:10}))];}
class Sig{
  header={ext:ast.Extern.None,safety:ast.Safety.Default,coroutine_marker:null,constness:Const.No};
  decl=new Decl();
  clone(){return new Sig();}
}
class Fn{
  constructor(public sig:Sig,public ident:Ident,public generics:Part,public body:Part|null){}
}
class Item{
  vis=new Part(sp);
  constructor(public span:Span,public attrs:ast.Attribute[],public kind:ast.ItemKind){}
}
class Nested{
  tag="Item" as const;
  constructor(public data:Item){}
}
class Stmt{
  constructor(public span:Span,public kind:ast.Stmt["kind"]){}
}
class Input<T extends "Item"|"Stmt"|"Other">{
  constructor(public tag:T,public item:Item,public stmt:Stmt,public node:number){}
  span(){return this.item.span;}
}
class Options{offload:Offload[]=[];}
class Session{
  opts={unstable_opts:new Options()};
  next=10;
  psess={attr_id_generator:{mk_attr_id:()=>this.next++}};
  dcx(){return this;}
  emit_err(err:{span:Span;message:string}){console.log(err.span.lo,err.message);}
}
class Context implements ExtCtxt{
  sess=new Session();
  outputs:Item[]=[];
  with_def_site_ctxt(s:Span){return {lo:s.lo,hi:s.hi,def_site:8};}
  item_fn(sig:Sig,id:Ident,g:Part,body:Part|null){return new Fn(sig,id,g,body);}
  item(span:Span,attrs:ast.Attribute[],kind:ast.ItemKind){
    let item=new Item(span,attrs,kind);this.outputs.push(item);return item;
  }
  stmt_item(span:Span,data:Item){return new Stmt(span,new Nested(data));}
  std_path(span:Span,names:string[]){return ast.Path.from_ident(Ident.new(names[0],span));}
  macro_call(span:Span,path:ast.Path,delim:Delimiter,tokens:TokenStream){
    return new MacCall(path,new ast.DelimArgs(DelimSpan.from_single(span),delim,tokens));
  }
  expr_macro_call(span:Span,call:MacCall){
    console.log(call.path.segments[0].ident.name,call.args.tokens.is_empty());
    return new Expr(0,ExprKind.MacCall(call),span,[],null);
  }
  stmt_expr(e:Expr){return new Stmt(e.span,{tag:"Other",node:e});}
  block(span:Span,stmts:Stmt[]){console.log(stmts.length);return new Part(span);}
  pat_wild(span:Span){console.log("wild",span.lo);return new Part(span);}
}
const ctx=new Context(),meta={span:sp};
const input=new Fn(new Sig(),ident,new Part(sp),new Part(sp));
const orig=new Item(sp,[],ast.ItemKind.Fn(input)),stmt=ctx.stmt_item(sp,orig);
const other=new Input("Other",orig,stmt,99);
console.log(expand_kernel(ctx,sp,meta,other)[0]===other,ctx.sess.next);
const flags=ctx.sess.opts.unstable_opts.offload;
flags.push({tag:"DeviceImage",value:"obj"});
const host=expand_kernel(ctx,sp,meta,new Input("Item",orig,stmt,0))[0];
if(host.tag!=="Item"||host.item.kind.tag!=="Fn")throw Error("host");
console.log(host.item.attrs.length,host.item.kind.item.sig.header.ext===ast.Extern.None,host.item.vis!==orig.vis);
const inline=host.item.attrs[1].kind;
if(inline.second!==null||inline.first.item.args.tag!=="Delimited")throw Error("inline");
const tree=inline.first.item.args.data.tokens.iter().next();
if(!(tree instanceof Pair))throw Error("token");
console.log(inline.first.item.path.segments[0].ident.name,tree.first.ident()?.id.name,tree.second===Spacing.Joint);
const deviceMarker=ctx.outputs[0].attrs[0],hostMarker=host.item.attrs[0];
if(hostMarker.kind.second!==null||deviceMarker.kind.second!==null)throw Error("normal");
console.log(deviceMarker.id,hostMarker.id,deviceMarker.kind.first.item.path!==hostMarker.kind.first.item.path);
flags.push({tag:"Device",value:"manifest"});
const device=expand_kernel(ctx,sp,meta,new Input("Stmt",orig,stmt,0))[0];
if(device.tag!=="Stmt"||device.stmt.kind.tag!=="Item")throw Error("nested");
const item=device.stmt.kind.data;
if(item.kind.tag!=="Fn")throw Error("fn");
const fn=item.kind.item,header=fn.sig.header;
if(header.ext===ast.Extern.None||header.ext.tag!=="Explicit")throw Error("ABI");
console.log(fn.ident.name,item.attrs.length,header.ext.first.symbol,header.safety.tag,header.ext.second.def_site,ctx.sess.next);
console.log(fn.body!==input.body,fn.generics!==input.generics,input.sig.header.ext===ast.Extern.None);
