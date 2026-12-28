// Views of borrowed AST inputs. The caller owns all nodes, including
// variants not destructured by the expansion. No replacement AST is built.
import type {Path,Fn} from "../output/rustc_ast/src/ast.partial";
import type {Span} from "./token-compat";
import type {Pair} from "./stream";
import type {ScanRows} from "./filtered-sequence";

export interface AttrCtxt {
  dcx():{span_err(span:Span,message:string):void};
}
export interface MetaItem {
  readonly span:Span;
  readonly path:Path & {clone():Path};
  meta_item_list():ScanRows<MetaItemInner>|null;
  is_word():boolean;
}
export type MetaItemInner=
  |{tag:"MetaItem";meta_item:MetaItem;span():Span}
  |{tag:"Lit";span():Span};

// Rust stores Option<ThinVec<(NodeId, Path)>> directly in each definition.
// A borrowed field needs an identity even when its current value is None.
// Repack iterator pairs at the boundary to the AST's mutable tuple array.
type Owner=Pick<Fn,"define_opaque">&{body?:{span:Span;stmts:{span:Span}[]}|null};
class AliasSlot {
  constructor(readonly owner:Owner){}
  set value(rows:Pair<number,Path>[]|null){
    if(rows===null){this.owner.define_opaque=null;return;}
    const pairs:[number,Path][]=[];
    for(const row of rows)pairs.push([row.first,row.second]);
    this.owner.define_opaque=pairs;
  }
}
class Definition {
  readonly define_opaque;
  constructor(owner:Owner){this.define_opaque=new AliasSlot(owner);}
}

type Other={tag:"Other";node:unknown};
type Data={tag:"Fn"|"Const";node:Owner};
type Ordinary=Other|Data|{tag:"Static";node:Owner};
// Multiple match sites over the same enum may contain different closures.
// Give each active variant a named field so no call site has to merge them.
export class AttributeItemKind{
  readonly Fn;
  readonly Const;
  readonly Static;
  constructor(readonly input:Ordinary){
    this.Fn=input.tag==="Fn"?new Definition(input.node):null;
    this.Const=input.tag==="Const"?new Definition(input.node):null;
    this.Static=input.tag==="Static"?new Definition(input.node):null;
  }
}
export class AttributeAssocKind {
  constructor(readonly input:Data|Other){}
  match<R>(arms:{Fn:(item:Definition)=>R;Const:(item:Definition)=>R;_:()=>R}):R{
    const x=this.input;
    switch(x.tag){
      case "Fn":return arms.Fn(new Definition(x.node));
      case "Const":return arms.Const(new Definition(x.node));
      default:return arms._();
    }
  }
}
export class Item {constructor(readonly kind:AttributeItemKind){}}
export class Statement {constructor(readonly kind:AttributeStmtKind){}}
export class Associated {constructor(readonly kind:AttributeAssocKind){}}
export class AttributeStmtKind{
  private constructor(readonly item:Item|null,readonly other:unknown){}
  static Item(item:Item){return new AttributeStmtKind(item,null);}
  static Other(node:unknown){return new AttributeStmtKind(null,node);}
  match<R>(arms:{Item:(item:Item)=>R;_:()=>R}):R{
    return this.item?arms.Item(this.item):arms._();
  }
}

// Separate storage for variants whose .kind fields accept different arms.
export class Annotatable{
  private constructor(readonly item:Item|null,readonly assoc:Associated|null,readonly context:unknown,
                      readonly stmt:Statement|null,readonly other:unknown){}
  static Item(item:Item){return new Annotatable(item,null,null,null,null);}
  static AssocItem(item:Associated,context:unknown){return new Annotatable(null,item,context,null,null);}
  static Stmt(stmt:Statement){return new Annotatable(null,null,null,stmt,null);}
  static Other(node:unknown){return new Annotatable(null,null,null,null,node);}
  match<R>(arms:{Item:(x:Item)=>R;AssocItem:(x:Associated,ctx:unknown)=>R;Stmt:(x:Statement)=>R;_:()=>R}):R{
    if(this.item)return arms.Item(this.item);
    if(this.assoc)return arms.AssocItem(this.assoc,this.context);
    if(this.stmt)return arms.Stmt(this.stmt);
    return arms._();
  }
}
