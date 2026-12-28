import {InvalidReferenceCasting} from "../output/rustc_lint/src/reference_casting";
import {ty,UnOp,Mutability,sym,type InvalidReferenceCastingDiag,type Ty} from "../output/rustc_lint/src/reference_casting.imports";

type Node=ReturnType<Ty<unknown>["kind"]>;
class Tag<K extends ty,T,F,E,D,M>{
  constructor(readonly tag:K,readonly ty:T,readonly fields:F,readonly elem_ty:E,readonly def:D,readonly mutbl:M,readonly node=0,readonly args=0){}
}
class Type {
  constructor(readonly data:Node,readonly width=4n,readonly cell=false,readonly phantom=false){}
  kind(){return this.data;}
  is_unsafe_cell(){return this.cell;}
  is_phantom_data(){return this.phantom;}
  is_any_ptr(){return this.data.tag===ty.RawPtr||this.data.tag===ty.Ref;}
  has_concrete_skeleton(){return true;}
  is_unsized(){return this.width===-1n;}
  is_zst(){return this.width===0n;}
  ok(){return this.width===-2n?null:this;}
  get layout(){return this;}
  get ty(){return this;}
  size(){return this;}
  bytes(){return this.width;}
}
class Field {
  constructor(readonly value:Type){}
  ty(){return new Unnormalized(this.value);}
}
class Unnormalized {
  constructor(readonly value:Type){}
  skip_norm_wip(){return this.value;}
}
class Def {
  constructor(readonly fields:Field[],readonly isEnum=false){}
  is_enum(){return this.isEnum;}
  non_enum_variant(){return this;}
}
class Kind {
  Cast:{expr:H;ty:unknown}|null=null;
  MethodCall:null=null;
  Call:{path:H;args:H[]}|null=null;
  Path:{qpath:string}|null=null;
  AddrOf:{mutbl:Mutability;expr:H}|null=null;
  Assign:{expr:H}|null=null;
  AssignOp:{expr:H}|null=null;
  Unary:{op:UnOp;expr:H}|null=null;
  Index:{}|null=null;
  Field:null=null;
}
const int=new Type(new Tag(ty.Int,null,null,null,null,null)),big=new Type(new Tag(ty.Int,null,null,null,null,null),1n<<60n);
const zst=new Type(new Tag(ty.Tuple,null,[],null,null,null),0n),cell=new Type(new Tag(ty.Bool,null,null,null,null,null),1n,true);
let next=0,peels=0;
const types=new Map<number,Type>();
class H {
  readonly kind=new Kind();
  readonly hir_id=next++;
  readonly span=BigInt(this.hir_id);
  constructor(value=int,readonly init:H|null=null){types.set(this.hir_id,value);}
  peel_blocks(){peels++;return this;}
}
class Context {
  readonly tcx=this;
  limit=8;
  typeck_results(){return this;}
  node_type(id:number){const t=types.get(id);if(!t)throw Error("missing type");return t;}
  expr_or_init(e:H){return e.init??e;}
  layout_of(t:Type){return t;}
  recursion_limit():[number]{return [this.limit];}
  type_dependent_def_id(){return null;}
  qpath_res(path:string){return {opt_def_id(){return path;}};}
  get_diagnostic_name(id:string){return id;}
  emit_span_lint(lint:{name:string},span:unknown,diag:InvalidReferenceCastingDiag<unknown>){
    if(diag.tag===2)console.log("size",String(diag.from_size),String(diag.to_size));
    else console.log(lint.name,diag.tag,diag.orig_cast!==null);
  }
}
const cx=new Context(),pass=new InvalidReferenceCasting();
function pointer(from:Type,to:Type,mutbl=Mutability.Mut){
  const start=new H(new Type(new Tag(ty.Ref,from,null,null,null,Mutability.Not)));
  start.kind.AddrOf={mutbl:Mutability.Not,expr:new H(from)};
  const end=new H(new Type(new Tag(ty.RawPtr,to,null,null,null,mutbl)));
  end.kind.Cast={expr:start,ty:0};
  return end;
}
function probe(ptr:H,mode:number){
  const inner=new H(),expr=new H();
  inner.kind.Unary={op:UnOp.Deref,expr:ptr};
  if(mode===0)expr.kind.Assign={expr:inner};
  if(mode===1)expr.kind.AssignOp={expr:inner};
  if(mode===2)expr.kind.AddrOf={mutbl:Mutability.Mut,expr:inner};
  if(mode===3)expr.kind.AddrOf={mutbl:Mutability.Not,expr:inner};
  if(mode===4){
    const path=new H();
    path.kind.Path={qpath:sym.ptr_write_volatile};
    expr.kind.Call={path,args:[ptr,new H()]};
  }
  pass.check_expr(cx,expr);
}
probe(new H(int,pointer(int,big)),0);
console.log(peels);
probe(pointer(int,int),2);
probe(pointer(int,big),3);
probe(pointer(int,int),4);
probe(pointer(int,int,Mutability.Not),1);
const tuple=new Type(new Tag(ty.Tuple,null,[zst,cell],null,null,null));
const slice=new Type(new Tag(ty.Slice,null,null,tuple,null,null));
const adt=new Type(new Tag(ty.Adt,null,null,null,new Def([new Field(slice),new Field(cell)]),null));
probe(pointer(adt,int),1);
probe(pointer(new Type(new Tag(ty.Adt,null,null,null,new Def([new Field(int)]),null)),int),0);
probe(pointer(new Type(new Tag(ty.Bool,null,null,null,null,null),-2n),big),3);
probe(pointer(new Type(new Tag(ty.Bool,null,null,null,null,null),-1n),big),3);
cx.limit=2;
probe(pointer(adt,int),1);
console.log(peels);
