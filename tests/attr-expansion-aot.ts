import {Item,Statement,Associated,AttributeItemKind,AttributeAssocKind,AttributeStmtKind,Annotatable,type MetaItemInner} from "../src/attr-input";
import {Ident,type Span} from "../src/token-compat";
import {Path,PathSegment} from "../output/rustc_ast/src/ast.partial";
import {DUMMY_NODE_ID} from "../src/ast";
import {ScanRows} from "../src/filtered-sequence";
import {expand} from "../output/rustc_builtin_macros/src/define_opaque";

const span={lo:0,hi:70},start={lo:7,hi:66},first={lo:12,hi:20},second={lo:23,hi:24};
class Def {
  define_opaque:[number,Path][]|null=null;
}
class Ctx {
  errors="";
  dcx(){return this;}
  span_err(s:Span,message:string){
    if(s===start&&message==="expected list of type aliases")this.errors+="list";
    else if(s===start&&message==="only functions, statics, and consts can define opaque types")this.errors+="target";
    else if(message==="expected path to type alias")this.errors+=s===first?"kind":s===second?"lit":"?";
    else throw Error(message);
  }
}
class Named extends Path{
  clone(){return new Path(this.span,this.segments.map(s=>new PathSegment(s.ident,s.id,s.args)));}
}
class Meta{
  readonly path;
  constructor(readonly span:Span,readonly entries:ScanRows<MetaItemInner>|null,readonly word=false){
    const path=Path.from_ident(Ident.new("借用🦀",span));
    this.path=new Named(path.span,path.segments);
  }
  is_word(){return this.word;}
  meta_item_list(){return this.entries;}
}
class Entry {
  constructor(readonly tag:"MetaItem"|"Lit",readonly meta_item:Meta){}
  span(){return this.meta_item.span;}
}
const values=new ScanRows<MetaItemInner>(),word=new Meta(first,null,true);
values.push(new Entry("MetaItem",word));
values.push(new Entry("MetaItem",new Meta(first,null,false)));
values.push(new Entry("Lit",new Meta(second,null)));
values.push(new Entry("MetaItem",word));
const meta=new Meta(start,values);
const ctx=new Ctx();

function check(target:Annotatable,owner:Def,active:boolean){
  ctx.errors="";
  const r=expand(ctx,span,meta,target);
  if(r[0]!==target||r.length!==1)throw Error("item ownership");
  if(ctx.errors!==(active?"kindlit":"target"))throw Error("diagnostic forwarding");
  const result=owner.define_opaque;
  if(!!result!==active)throw Error("write through borrow");
  if(result){
    if(result.length!==2)throw Error("ordered collection");
    const [id,path]=result[0];
    if(id!==DUMMY_NODE_ID||path===word.path||path===result[1][1]||path.segments===word.path.segments||
       !(path instanceof Path)||path.as_single_argless_ident()?.name!=="借用🦀")throw Error("path clone");
  }
  ctx.errors="";
  expand(ctx,span,new Meta(start,null),target);
  if(ctx.errors!=="list"||owner.define_opaque!==result)throw Error("missing list");
  ctx.errors="";
  expand(ctx,span,new Meta(start,new ScanRows<MetaItemInner>()),target);
  if(active?owner.define_opaque?.length!==0:owner.define_opaque!==null)throw Error("empty list");
}
for(const tag of ["Fn","Const","Static","Other"] as const){
  const normal=new Def(),stmt=new Def(),assoc=new Def();
  check(Annotatable.Item(new Item(new AttributeItemKind({tag,node:normal}))),normal,tag!=="Other");
  const kind=AttributeStmtKind.Item(new Item(new AttributeItemKind({tag,node:stmt})));
  check(Annotatable.Stmt(new Statement(kind)),stmt,tag!=="Other");
  const member=new AttributeAssocKind({tag:tag==="Static"?"Other":tag,node:assoc});
  check(Annotatable.AssocItem(new Associated(member),"Impl"),assoc,tag==="Fn"||tag==="Const");
}
check(Annotatable.Stmt(new Statement(AttributeStmtKind.Other(null))),new Def(),false);
check(Annotatable.Other(null),new Def(),false);
