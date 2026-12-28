import {thinVector} from "./attr-build-model";
import {distinct} from "./expansion-bridge";
import {parts,type Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {requireShape,shape,type Capture} from "./record-repetitions";
import {need} from "./traversal-model";
import {substitute} from "./visitor-walker";
import type {DeriveInputs} from "./derive-builders";

type Item={body:Row;comments:Row;docs:Row};

function vec(d:DeriveInputs,row:Row,emit:(v:Row)=>string){
  const c=new MethodSyntax(row);c.need("thin_vec","!");
  const values=parts(c.group("["));c.done();
  thinVector(d.ctx.scope,values.length);
  return values.map(emit);
}

export function method(d:DeriveInputs,v:Row,a:Capture,pair?:(body:Row)=>string){
  const c=new MethodSyntax(v);
  c.need("MethodDef");
  const fields=parts(c.group("{"));c.done();
  const seen=new Set<string>(),out:Row=[];
  const indent="            ";
  for(const row of fields){
    const name=row[0],value=row.slice(2);
    need(!seen.has(name),"repeated method field");
    seen.add(name);
    if(name==="ret_ty"&&row.length===1&&pair&&a.ret_ty===name){out.push(name);continue;}
    if(name==="generics"&&row.length===1&&a.generics===name){
      out.push(name);
      continue;
    }
    need(row[1]===":"&&value.length>0,"method field value");
    let code:string;
    switch(name){
      case "name":{
        const b:Capture={};
        requireShape(value,"sym::@name",b);
        code=d.symbol(d.ctx.scope,b.name);break;
      }
      case "generics":
        requireShape(value,"@cx.empty_generics(@span)",a);
        code=substitute("@cx.empty_generics(@span)",a);break;
      case "args":{
        const args=vec(d,value,p=>{
          if(shape(p,"@cx.param_self_ref(@span)",a))return substitute("@cx.param_self_ref(@span)",a);
          if(pair){
            requireShape(p,"@cx.param(@span,sym::@other_arg,@cx.ty_self_ref(@span))",a);
            d.symbol(d.ctx.scope,a.other_arg);
            return substitute("@cx.param(@span, sym.@other_arg, @cx.ty_self_ref(@span))",a);
          }
          need(d.style==="fields"&&a.arg!==undefined,"derive argument");
          requireShape(p,"@cx.param(@span,sym::@state,@cx.ty_ref(@span,@arg,None,Mutability::Mut))",a);
          d.symbol(d.ctx.scope,a.state);
          return substitute("@cx.param(@span, sym.@state, @cx.ty_ref(@span, @arg, None, Mutability.Mut))",a);
        });
        code="["+args.join(", ")+"]";break;
      }
      case "ret_ty":
        if(pair&&shape(value,"@cx.ty_name(@span,sym::@ret)",a)){
          d.symbol(d.ctx.scope,a.ret);
          code=substitute("@cx.ty_name(@span, sym.@ret)",a);
          break;
        }
        if(pair&&value[2]==="ty_path"){
          const t=new MethodSyntax(value);
          t.need(a.cx,".","ty_path");
          code=a.cx+".ty_path("+d.path(t.group("("),a)+")";
          t.done();
          break;
        }
        requireShape(value,"@cx.ty_unit(@span)",a);
        code=substitute("@cx.ty_unit(@span)",a);break;
      case "attributes":{
        const attrs=vec(d,value,p=>{
          const b:Capture={cx:a.cx,span:a.span};
          requireShape(p,"@cx.generated_attr(@span,ast::GeneratedAttr::@kind)",b);
          need(["Inline","DocHidden","CoverageOff"].includes(b.kind),"unsupported generated attribute");
          return substitute("@cx.generated_attr(@span, ast.GeneratedAttr.@kind)",b);
        });
        code="[\n"+attrs.map(t=>indent+"    "+t+",").join("\n")+"\n"+indent+"]";break;
      }
      case "body":
        if(pair){code=pair(value);break;}
        if(d.style==="direct"){
          requireShape(value,"MethodBody::Directly(@helper(@cx,@item))",a);
          code=substitute("MethodBody.Directly(@helper(@cx, @item))",a);
        }else{
          requireShape(value,`MethodBody::SubstructureFunc {
            body_func: Box::new(@helper), strategy: FieldlessVariantsStrategy::@strategy,
            has_other_selflike_arg:@other,
          }`,a);
          need(["Unify","Default"].includes(a.strategy)&&["true","false"].includes(a.other),"substructure flags");
          code=`MethodBody.SubstructureFunc({
                body_func: ${a.helper},
                strategy: FieldlessVariantsStrategy.${a.strategy},
                has_other_selflike_arg: ${a.other},
            })`;
        }
        break;
      default:throw SyntaxError("unsupported method field "+name);
    }
    const slot=name==="body"&&!pair?(d.style==="direct"?"direct_body":"field_body"):name;
    out.push(slot+": "+code);
  }
  need(seen.size===6,"missing method field");
  return "{\n"+out.map(x=>indent+x+",").join("\n")+"\n        }";
}

export function prepareMethod(d:DeriveInputs,c:MethodSyntax,a:Capture){
  if(d.style==="direct"){
    if(!c.accept("let",a.span,"="))return "";
    c.need(a.cx,".","with_def_site_ctxt","(",a.span,")",";");
    return substitute("    @span = @cx.with_def_site_ctxt(@span);",a);
  }
  if(d.style!=="fields")return "";
  c.need("let");a.path=c.take();
  c.need("=","path_std","!");
  const path=d.path(["path_std","!","(",...c.group("("),")"],a);
  c.need(";","let");a.arg=c.take();
  c.need("=",a.cx,".","ty_name");
  requireShape(c.group("("),"@span,sym::@type_param",a);
  d.symbol(d.ctx.scope,a.type_param);
  c.need(";","let");a.param=c.take();c.need("=");
  const block=new MethodSyntax(c.group("{"));
  block.need("let",a.path,"=","path_std","!");
  const trait=d.path(["path_std","!","(",...block.group("("),")"],a);
  block.need(";");
  requireShape(block.rest(),"@cx.typaram(Ident::new(sym::@type_param,@span),thin_vec![@cx.trait_bound(@path,false)],None)",a);
  c.need(";","let");a.generics=c.take();
  c.need("=","ast","::","Generics");
  requireShape(c.group("{"),`params: thin_vec![@param],
    where_clause: ast::WhereClause {has_where_token:false,predicates:ThinVec::new(),span},span,`,a);
  need(a.span==="span","shorthand span");
  c.need(";");
  return substitute(`    let @path = ${path};
    let @arg = @cx.ty_name(@span, sym.@type_param);

    let @param;
    {
        let @path = ${trait};
        @param = @cx.typaram(Ident.new(sym.@type_param, @span), [@cx.trait_bound(@path, false)], None);
    }

    let @generics: ast.Generics = {
        params: [@param],
        where_clause: { has_where_token: false, predicates: ThinVec.new(), span },
        span,
    };`,a);
}

const assertFields=`fn @helper(@cx:&ExtCtxt<'_>,@item:&ast::Item)->BlockOrExpr{
    let mut @stmts=ThinVec::new();
    let mut @seen=FxHashSet::default();
    let mut @process=|@data:&ast::VariantData|{
        for @field in @data.fields(){
            if let Some(@name)=@field.ty.kind.is_simple_path() && !@seen.insert(@name) {}
            else {super::assert_ty_bounds(@cx,&mut @stmts,@field.ty.clone(),@field.span,&[sym::@prefix,sym::@target],);}
        }
    };
    match &@item.kind{
        ast::ItemKind::Struct(..,@vdata)|ast::ItemKind::Union(..,@vdata)=>{@process(@vdata);}
        ast::ItemKind::Enum(..,@enum_def)=>{for @variant in &@enum_def.variants{@process(&@variant.data);}}
        _=>unreachable!(),
    }
    BlockOrExpr::new_stmts(@stmts)
}`;
const emitAssertions=`function @helper(@cx: ExtCtxt, @item: ast.Item): BlockOrExpr {
    let @stmts = ThinVec.new<ast.Stmt>();
    let @seen = new Set<string>();
    let @process = (@data: ast.VariantData) => {
        for (let @field of @data.fields()) {
            let @name = @field.ty.kind.is_simple_path();
            if (@name !== None) {
                if (@seen.has(@name)) continue;
                @seen.add(@name);
            }
            assert_ty_bounds(
                @cx,
                @stmts,
                @field.ty.clone(),
                @field.span,
                [sym.@prefix, sym.@target],
            );
        }
    };

    switch (@item.kind.tag) {
        case "Struct": case "Union": {
            let @vdata = @item.kind.vdata;
            @process(@vdata);
            break;
        }
        case "Enum": {
            let @enum_def = @item.kind.enum_def;
            for (let @variant of @enum_def.variants) {
                @process(@variant.data);
            }
            break;
        }
        default: throw Error("unreachable");
    }
    return BlockOrExpr.new_stmts(@stmts);
}`;
const fieldCalls=`fn @helper(@cx:&ExtCtxt<'_>,@span:Span,@substr:Substructure<'_>)->BlockOrExpr{
    let @call=|@span,@expr|{
        let @path=@cx.expr_path(@cx.std_path(@span,&[sym::@module,sym::@trait_name,sym::@op]));
        let @expr=@cx.expr_call(@span,@path,thin_vec![@expr,@cx.expr_name(@span,sym::@state)]);
        @cx.stmt_expr(@expr)
    };
    match @substr{
        Struct(_,@fields)|EnumMatching(..,@fields)=>{
            let @stmts=@fields.into_iter().map(|@field|@call(@field.span,@field.self_expr)).collect();
            BlockOrExpr::new_stmts(@stmts)
        }
        EnumDiscr(@match_expr)=>{
            let @stmts=thin_vec![@call(@span,@cx.expr_ref(@span,call_discriminant_value(@cx,@span,kw::SelfLower)))];
            BlockOrExpr::new_mixed(@stmts,@match_expr)
        }
    }
}`;
const emitCalls=`function @helper(@cx: ExtCtxt, @span: Span, @substr: Substructure): BlockOrExpr {
    let @call = (@span: Span, @expr: ast.Expr) => {
        let @path = @cx.expr_path(@cx.std_path(@span, [sym.@module, sym.@trait_name, sym.@op]));
        @expr = @cx.expr_call(@span, @path, [@expr, @cx.expr_name(@span, sym.@state)]);
        return @cx.stmt_expr(@expr);
    };

    switch (@substr.tag) {
        case "Struct": case "EnumMatching": {
            let @fields = @substr.fields;
            let @stmts =
                @fields.map(@field => @call(@field.span, @field.self_expr));
            return BlockOrExpr.new_stmts(@stmts);
        }
        case "EnumDiscr": {
            let @match_expr = @substr.match_expr;
            let @stmts = [@call(
                @span,
                @cx.expr_ref(@span, call_discriminant_value(@cx, @span, kw.SelfLower))
            )];
            return BlockOrExpr.new_mixed(@stmts, @match_expr);
        }
    }
}`;

export function callback(d:DeriveInputs,fn:Item,a:Capture){
  need(!!a.helper,"missing method callback");
  const direct=d.style==="direct",b:Capture={helper:a.helper};
  requireShape(fn.body,direct?assertFields:fieldCalls,b);
  const keys=direct?["prefix","target"]:["module","trait_name","op","state"];
  for(const key of keys)d.symbol(d.ctx.scope,b[key]);
  if(direct&&b.data===b.variant)keys.push("variant"); // disjoint loop and closure bindings
  distinct([...Object.entries(b).filter(([key])=>!keys.includes(key)).map(([,v])=>v),"ast","BlockOrExpr",
    "sym","kw","ThinVec","None","Set","assert_ty_bounds","call_discriminant_value","Error"]);
  if(!direct)thinVector(d.ctx.scope,2);
  const code=substitute(direct?emitAssertions:emitCalls,b);
  return [...fn.docs,code.replace("{\n","{\n"+fn.comments.map(t=>"    "+t+"\n").join(""))].join("\n");
}
