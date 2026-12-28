// Associated parser items may be the parsed value or a pair with its
// source span. Preserve order and laziness across into_iter().zip().
import {bind,braces,inside,print,read,type Captures} from "./choice-head";
import type {Row} from "./item-syntax";
import type {Type} from "./receiver-types";
import {stringToken} from "./record-code";
import {typeName} from "./record-fields";
import {associatedType,type Implementation} from "./trait-constants";
import type {Values} from "./trait-values";
import {need} from "./traversal-model";
import type {Use} from "./use";
import {pairedImports} from "./trait-paired-imports";

export class PairedOptions {
  private fn:Captures;
  private guard?:string;
  private issue?:string;
  private spanKey?:string;
  private notes:Row;
  constructor(readonly v:Values,tokens:Row,readonly uses:Use[]){
    v.factories=new Map();v.symbols=new Map();v.namedUnits=true;
    this.notes=tokens.filter(t=>t.startsWith("//"));
    this.fn=read(tokens.filter(t=>!t.startsWith("//")),`fn @fn(@cx:&AcceptContext<'_, '_>,@args:&ArgParser,@symbol:Symbol,)
      ->impl IntoIterator<Item=Symbol> @@block`);
    const scope=v.ctx.scope;
    need(scope.find(this.fn.fn)?.owner===scope&&scope.prelude("IntoIterator")&&scope.prelude("Vec")&&
      scope.prelude("Some")&&scope.prelude("None"),"local vector conversion");
  }
  method(plan:Implementation,key:string,body:Row,locals:Map<string,Type>,params:Row,item?:Row){
    const {v}=this,scope=v.ctx.scope;
    const [cx,arg]=[...locals];
    need(params.length===2&&params.length===locals.size&&cx[1].borrow==="mut","mutable context method");
    const header=typeName(key)+"("+params.join(", ")+") ";
    const base={cx:[cx[0]],arg:[arg[0]]};
    const code=(text:string)=>header+braces([...v.bodyNotes.values()].flat().concat(text).join("\n"));
    if(item){
      need(cx[1].binding?.name==="AcceptContext"&&arg[1].binding?.name==="ArgParser","attribute arguments");
      const t=associatedType(scope,item),pair=t.name==="tuple"&&t.args.length===2;
      need((pair?t.args[0]:t).binding?.symbolType&&(!pair||t.args[1].binding?.name==="Span"&&
        t.args[1].binding.owner===scope.find(["Span"])?.owner),"associated symbol items");
      const p=read(body,"@fn(@cx,@arg,<Self as @trait>::@path[0])"+(pair?".into_iter().zip(iter::repeat(@cx.attr_span))":""),
        {...base,fn:this.fn.fn,trait:plan.path});
      const path=plan.values.get(p.path[0])?.value;
      need(path&&path.length===6&&path[0]==="&"&&path[1]==="["&&path[3]==="::"&&path[5]==="]"&&
        plan.values.get(p.path[0])?.type.args[0]?.binding?.symbolType,"single path symbol");
      const value=scope.find([path[2],path[4]])?.symbolValue;
      need(value!==undefined&&!value.startsWith("'"),"unexpected lifetime path");
      return code(print(p,"return @fn(@cx, @arg, new SymbolName(this.@path[0]))"+
        (pair?"\n    .into_iter().zip(iter.repeat(@cx.attr_span));":";")));
    }
    need(cx[1].binding?.name==="FinalizeCheckContext"&&arg[1].binding?.name==="Span","finalization inputs");
    const direct=bind(body,"@guard(@cx,@arg);",base);
    if(direct){
      need(!this.guard||this.guard===direct.guard[0],"guard resolution");
      this.guard=direct.guard[0];
      return code(print(direct,"@guard(@cx, @arg);"));
    }
    const p=read(body,`match @cx.ast_target{
      AstTarget::Fn(_)|AstTarget::Method(..)=>{
        let @sig=@cx.ast_target.get_fn_sig().expect(@@msg);
        if matches!(@sig.header.constness,Const::No){
          @cx.emit_err(diagnostics::@issue{@arg,span:@cx.target_span,});
        }
      }
      _=>{}
    }`,base);
    const text=stringToken(p.msg[0]);
    need(text!==undefined&&scope.prelude("matches")&&(!this.issue||this.issue===p.issue[0]),"signature assertion");
    need(!this.spanKey||this.spanKey===p.arg[0],"diagnostic span field");
    this.issue=p.issue[0];this.spanKey=p.arg[0];
    return code(print(p,`switch (@cx.ast_target.tag) {
    case AstTarget.Fn:
    case AstTarget.Method: {
        const @sig = expect(@cx.ast_target.get_fn_sig(), `)+JSON.stringify(text)+print(p,`);
        if (@sig.header.constness.tag === Const.No.tag) {
            @cx.emit_err(diagnostics.@issue({
                @arg,
                span: @cx.target_span,
            }));
        }
        break;
    }
    default: break;
}`));
  }
  emit(){
    const a=read(inside(this.fn.block),`
      let mut @res=Vec::new();
      let Some(@list)=@args.as_list() else {
        @cx.emit_err(diagnostics::@missing{span:@cx.attr_span,name:@symbol.to_ident_string(),});
        return @res;
      };
      for @param in @list.mixed(){
        let @span=@param.span();
        if let Some(@ident)=@param.meta_item_no_args().and_then(|@i|@i.path().word()){
          @res.push(@ident.name);
        }else{
          @cx.emit_err(diagnostics::@invalid{span:@span,name:@symbol.to_ident_string(),});
        }
      }
      @res`,this.fn);
    need(this.guard&&this.issue&&this.spanKey,"missing finalization");
    pairedImports(this.v,this.uses,a,this.guard,this.issue,this.spanKey);
    const ids=["fn","cx","args","symbol","res","list","param","ident","span"].map(k=>typeName(a[k][0]));
    const names=[...ids,"items",...new Set(this.v.conversionImports!.names)];
    need(new Set(names).size===names.length,"shared helper local collision");
    return [...this.notes,print(a,`function @fn(@cx: AcceptContext, @args: ArgParser, @symbol: SymbolName): Vec<Symbol> {
    const @res = Vec.new<Symbol>();
    const @list = @args.as_list();
    if (@list === None) {
        @cx.emit_err(diagnostics.@missing({
            span: @cx.attr_span,
            name: @symbol.to_ident_string(),
        }));
        return @res;
    }
    const items = @list.mixed();
    for (;;) {
        const @param = items.next();
        if (@param === None) break;
        const @span = @param.span();
        const @ident = @param.meta_item_no_args()?.path().word();
        if (@ident != null) {
            @res.push(@ident.name);
        } else {
            @cx.emit_err(diagnostics.@invalid({
                span: @span,
                name: @symbol.to_ident_string(),
            }));
        }
    }
    return @res;
}`)];
  }
}
