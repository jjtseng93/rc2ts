// Comparisons have two independent folds. Structural equality visits
// scalars first. Ordering visits fields backwards to build nested matches.
import {definition,distinct} from "./expansion-bridge";
import {type Row,parts} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {requireShape,shape,type Capture} from "./record-repetitions";
import {tsName} from "./rust";
import {need} from "./traversal-model";
import {unitEnum} from "./unit-enum";
import {substitute} from "./visitor-walker";
import type {DeriveInputs} from "./derive-builders";
import type {Comparison} from "./derive-pairs";

type Item={body:Row;docs:Row;comments:Row};

function symbolPath(d:DeriveInputs,row:Row){
  const names=parts(row).map(r=>{
    const b:Capture={};
    requireShape(r,"sym::@name",b);
    return d.symbol(d.ctx.scope,b.name);
  });
  need(names.length>0,"empty symbol path");
  return "["+names.join(", ")+"]";
}

export function partialInit(d:DeriveInputs,c:MethodSyntax,a:Capture){
  c.need("let");a.ty=c.take();c.need("=",a.cx,".","ty_path");
  const path=d.path(c.group("("),a);
  c.need(";","let");a.ret_ty=c.take();
  c.need("=",a.cx,".","ty_path","(",a.cx,".","std_path_all","(",a.span,",","pathvec","!");
  const components=c.group("("),vec=d.ctx.scope.expand(["pathvec"],components);
  definition(d.ctx.scope,"pathvec","macro",d.paths.id);
  need(shape(components,"option::Option")&&vec&&shape(vec,"{&[sym::option,sym::Option]}"),"optional result");
  const option=symbolPath(d,vec.slice(3,-2));
  c.need(",","vec","!");requireShape(c.group("["),"ast::GenericArg::Type(@ty)",a);
  c.need(",",")",")",";","let");a.order=c.take();
  c.need("=","discr_data_order","(",a.item,")",";","let");a.container=c.take();
  c.need("=",a.cx,".","current_expansion",".","id",".","expn_data","(",")",".","parent",".","expect_local","(",")",";","let");
  a.has=c.take();c.need("=",a.cx,".","resolver",".","has_derive_ord","(",a.container,")",";","let");
  a.simple=c.take();c.need("=","match","&",a.item,".","kind");
  requireShape(c.group("{"),`
    ItemKind::Struct(..,ast::VariantData::Unit(..))=>false,
    ItemKind::Enum(..,@defn) if @defn.variants.is_empty()=>false,
    ItemKind::Enum(..,@defn) if @defn.variants.len()==1&&matches!(@defn.variants[0].data,ast::VariantData::Unit(..))=>{false}
    ItemKind::Struct(_,ast::Generics{params,..},_)|ItemKind::Enum(_,ast::Generics{params,..},_)
       if @has&&!params.iter().any(|@param|matches!(@param.kind,ast::GenericParamKind::Type{..}))=>{true}
    _=>false,`,a);
  c.need(";");
  return substitute(`    let @ty = @cx.ty_path(${path});
    let @ret_ty = @cx.ty_path(@cx.std_path_all(
        @span,
        ${option},
        [ast.GenericArg.Type(@ty)],
    ));
    let @order = discr_data_order(@item);
    let @container = @cx.current_expansion.id.expn_data().parent.expect_local();
    let @has = @cx.resolver.has_derive_ord(@container);
    let @simple = false;
    if (@item.kind.tag === "Struct" || @item.kind.tag === "Enum") {
        if (@item.kind.tag === "Struct") {
            @simple = @item.kind.data.tag !== "Unit";
        } else {
            let @defn = @item.kind.enum_def;
            @simple = @defn.variants.length !== 0 && !(@defn.variants.length === 1 &&
                @defn.variants[0].data.tag === "Unit");
        }
        if (@simple && @has) {
            let { params } = @item.kind.generics;
            @simple = !params.some(@param => @param.kind.tag === "Type");
        } else {
            @simple = false;
        }
    }`,a);
}

function dataOrder(row:Row){
  const a:Capture={};
  requireShape(row,`pub(crate) fn discr_data_order(@item:&ast::Item)->bool {
    if let ItemKind::Enum(_,_,@def)=&@item.kind {
      let @dataful:Vec<bool> = @def.variants.iter().map(|@v|!@v.data.fields().is_empty()).collect();
      match @dataful.iter().filter(|&&@b|@b).count(){
        0=>true,1..=2=>false,
        _=>(0..@dataful.len()-1).any(|@i|{
          if @dataful[@i]&&let Some(@idx)=@dataful[@i+1..].iter().position(|@v|*@v)
          {@idx>=2}else{false}
        }),
      }
    }else{true}
  }`,a);
  distinct([...Object.values(a),"count"]);
  return substitute(`export function discr_data_order(@item: ast.Item): bool {
    if (@item.kind.tag === "Enum") {
        let @def = @item.kind.enum_def;
        let @dataful: bool[] = [];
        for (let @v of @def.variants) @dataful.push(@v.data.fields().length !== 0);
        let count = 0;
        for (let @b of @dataful) if (@b) count++;
        switch (count) {
            case 0: return true;
            case 1: case 2: return false;
            default: return @dataful.some((_, @i) => {
                if (@dataful[@i]) {
                    let @idx = @dataful.indexOf(true, @i + 1);
                    return @idx >= 0 && @idx - (@i + 1) >= 2;
                }
                return false;
            });
        }
    } else {
        return true;
    }
}`,a);
}

function simpleBody(d:DeriveInputs,row:Row,direct:string){
  const a:Capture={direct};
  const i=row.indexOf("[");
  need(i>0&&row[i-1]==="&","global call");
  const c=new MethodSyntax(row.slice(i)),path=symbolPath(d,c.group("["));
  requireShape([...row.slice(0,i),"[","]",...c.rest()],`fn @direct(
    @cx:&ExtCtxt<'_>,@span:Span,@other_expr:Box<ast::Expr>,)->BlockOrExpr{
    let @path=@cx.std_path(@span,&[]);
    let @cmp=@cx.expr_call_global(@span,@path,thin_vec![@cx.expr_self(@span),@other_expr]);
    BlockOrExpr::new_expr(@cx.expr_some(@span,@cmp))
  }`,a);
  distinct(Object.values(a));
  return substitute(`function @direct(
    @cx: ExtCtxt,
    @span: Span,
    @other_expr: Box<ast.Expr>,
): BlockOrExpr {
    let @path = @cx.std_path(@span, ${path});
    let @cmp = @cx.expr_call_global(@span, @path, [@cx.expr_self(@span), @other_expr]);
    return BlockOrExpr.new_expr(@cx.expr_some(@span, @cmp));
}`,a);
}

function comparisonBody(row:Row,helper:string){
  const a:Capture={helper};
  requireShape(row,`fn @helper(@cx:&ExtCtxt<'_>,@span:Span,@substr:Substructure<'_>,@order:bool,)->BlockOrExpr{
    let @expr=cmp_body(@cx,@span,@substr,@order,OrdlikeDerive::PartialOrd);
    BlockOrExpr::new_expr(@expr)
  }`,a);
  distinct([...Object.values(a),"derive"]);
  // Both closures invoke cmp_body with the same arguments except for
  // the enum variant. Capture that value explicitly and keep one call target.
  return substitute(`export function @helper(@order: bool, derive: OrdlikeDerive) {
    return (@cx: ExtCtxt, @span: Span, @substr: Substructure): BlockOrExpr => {
        let @expr = cmp_body(@cx, @span, @substr, @order, derive);
        return BlockOrExpr.new_expr(@expr);
    };
}`,a);
}

function orderFold(d:DeriveInputs,row:Row){
  const a:Capture={};
  const i=row.indexOf("[");
  need(i>0,"comparison paths");
  const c=new MethodSyntax(row.slice(i));
  requireShape(row.slice(0,i),`pub(crate) fn cmp_body(@cx:&ExtCtxt<'_>,@span:Span,@sub:Substructure<'_>,
    @order:bool,@derive:OrdlikeDerive,)->Box<Expr>{
    let @partial=@derive==OrdlikeDerive::PartialOrd;
    let @path=if @partial {`,a);
  const partial=symbolPath(d,c.group("["));
  c.need("}","else","{");
  const total=symbolPath(d,c.group("["));
  c.need("}",";","let");a.equal=c.take();
  c.need("=",a.cx,".","std_path","(",a.span,",","&");
  const equal=symbolPath(d,c.group("["));
  c.need(")",";","let");a.combine=c.take();
  c.need("=","|",a.span,",","mut");a.left=c.take();
  c.need(":","Box","<","Expr",">",",");a.right=c.take();c.need("|");
  requireShape(c.group("{"),`
    if !@order&&let ast::ExprKind::Match(_,@arms,_)=&mut @left.kind
      &&let Some(@last)=@arms.last_mut()&&let ast::PatKind::Wild=@last.pat.kind{
        @last.body=Some(@right);@left
    }else{
      let @pat=@cx.pat_path(@span,@equal.clone());
      let @yes=@cx.arm(@span,if @partial{@cx.pat_some(@span,@pat)}else{@pat},@left,);
      let @cmp=sym::cmp;
      let @no=@cx.arm(@span,@cx.pat_name(@span,@cmp),@cx.expr_name(@span,@cmp));
      @cx.expr_match(@span,@right,thin_vec![@yes,@no])
    }`,a);
  c.need(";","match",a.sub,"{","EnumMatching","(","..",",");a.fields=c.take();
  c.need(")","|","Struct","(","_",",",a.fields,")","=>");
  const fields=c.group("{");
  requireShape(fields,`let @op=|@old,@field:FieldInfo<'_>|{
      let @other=@field.other_selflike_expr.expect("not exactly 2 arguments in \`derive\`");
      let @args=thin_vec![@field.self_expr,@other];
      let @next=@cx.expr_call_global(@field.span,@cx.std_path(@field.span,&@path),@args);
      match @old{Some(@old)=>Some(@combine(@field.span,@old,@next)),None=>Some(@next),}
    };
    @fields.into_iter().rfold(None,@op).unwrap_or_else(||{
      let mut @expr=@cx.expr_path(@equal);
      if @partial{@expr=@cx.expr_some(@span,@expr)};@expr
    })`,a);
  c.need("EnumDiscr","(");a.match_expr=c.take();c.need(")","=>");
  requireShape(c.group("{"),`
    let @self=@cx.expr_ref(@span,call_discriminant_value(@cx,@span,kw::SelfLower));
    let @other=@cx.expr_ref(@span,call_discriminant_value(@cx,@span,sym::other));
    let @args=thin_vec![@self,@other];
    let @check=@cx.expr_call_global(@span,@cx.std_path(@span,&@path),@args);
    if let Some(@match_expr)=@match_expr{@combine(@span,@match_expr,@check)}else{@check}`,a);
  c.need("}","}");c.done();
  d.symbol(d.ctx.scope,"cmp");d.symbol(d.ctx.scope,"other");
  const next=tsName(a.next);delete a.next;
  distinct(Object.values(a));
  need(!Object.values(a).includes(next),"shadowed field comparison");
  return substitute(`export function cmp_body(
    @cx: ExtCtxt,
    @span: Span,
    @sub: Substructure,
    @order: bool,
    @derive: OrdlikeDerive,
): Box<Expr> {
    let @partial = @derive === OrdlikeDerive.PartialOrd;
    let @path = @partial ? ${partial} : ${total};
    let @equal = @cx.std_path(@span, ${equal});
    let @combine = (@span: Span, @left: Box<Expr>, @right: Expr) => {
        if (!@order && @left.kind.tag === "Match") {
            let @arms = @left.kind.arms;
            let @last = @arms[@arms.length - 1];
            if (@last && @last.pat.kind.tag === "Wild") {
                @last.body = Some(@right);
                return @left;
            }
        }
        let @pat = @cx.pat_path(@span, @equal.clone());
        let @yes = @cx.arm(
            @span,
            @partial ? @cx.pat_some(@span, @pat) : @pat,
            @left,
        );
        let @cmp = sym.cmp;
        let @no = @cx.arm(@span, @cx.pat_name(@span, @cmp), @cx.expr_name(@span, @cmp));
        return @cx.expr_match(@span, @right, [@yes, @no]);
    };
    switch (@sub.tag) {
        case "EnumMatching": case "Struct": {
            let @fields = @sub.fields;
            let @op = (@old: Expr | null, @field: FieldInfo) => {
                let @other = @field.other_selflike_expr;
                if (@other === None) throw Error("not exactly 2 arguments in \`derive\`");
                let @args = [@field.self_expr, @other];
                let ${next} = @cx.expr_call_global(@field.span, @cx.std_path(@field.span, @path), @args);
                return @old !== None ? Some(@combine(@field.span, @old, ${next})) : Some(${next});
            };
            let @expr = @fields.reduceRight<Expr | null>(@op, None);
            if (@expr !== None) return @expr;
            @expr = @cx.expr_path(@equal);
            if (@partial) {
                @expr = @cx.expr_some(@span, @expr);
            }
            return @expr;
        }
        case "EnumDiscr": {
            let @match_expr = @sub.match_expr;
            let @self = @cx.expr_ref(@span, call_discriminant_value(@cx, @span, kw.SelfLower));
            let @other = @cx.expr_ref(@span, call_discriminant_value(@cx, @span, sym.other));
            let @args = [@self, @other];
            let @check = @cx.expr_call_global(@span, @cx.std_path(@span, @path), @args);
            if (@match_expr !== None) {
                return @combine(@span, @match_expr, @check);
            } else {
                return @check;
            }
        }
    }
}`,a);
}

function equalityFold(d:DeriveInputs,row:Row,a:Capture){
  const i=row.indexOf("{");
  requireShape(row.slice(0,i),`fn @helper(@cx:&ExtCtxt<'_>,@span:Span,@sub:Substructure<'_>)->BlockOrExpr`,a);
  const c=new MethodSyntax(row.slice(i+1));
  c.need("BlockOrExpr","::","new_expr","(","match",a.sub,"{","EnumMatching","(","..",",");
  a.fields=c.take();c.need(")","|","Struct","(","..",",",a.fields,")","=>");
  requireShape(c.group("{"),`
    let @combine=move |@acc,@field:&FieldInfo<'_>|{
      let @rhs=@field.other_selflike_expr.as_ref().expect("not exactly 2 arguments in \`derive(PartialEq)\`");
      let @rhs=@cx.expr_binary(@field.span,BinOpKind::Eq,
        @wrap(@cx,@peel(&@field.self_expr)),@wrap(@cx,@peel(@rhs)),);
      match @acc{Some(@lhs)=>Some(@cx.expr_binary(@field.span,BinOpKind::And,@lhs,@rhs)),None=>Some(@rhs),}
    };
    let @scalar=|@field:&FieldInfo<'_>|@field.def.ty.peel_refs().kind.maybe_scalar();
    @fields.iter().filter(|@field|@scalar(@field))
      .chain(@fields.iter().filter(|@field|!@scalar(@field))).fold(None,@combine)
      .unwrap_or_else(||@cx.expr_bool(@span,true))`,a);
  c.need("EnumDiscr","(");a.match_expr=c.take();c.need(")","=>");
  requireShape(c.group("{"),`
    let @self=call_discriminant_value(@cx,@span,kw::SelfLower);
    let @other=call_discriminant_value(@cx,@span,sym::other);
    let @lhs=@cx.expr_binary(@span,BinOpKind::Eq,@self,@other);
    let Some(@match_expr)=@match_expr else{return BlockOrExpr::new_expr(@lhs);};
    @cx.expr_binary(@span,BinOpKind::And,@lhs,@match_expr)`,a);
  c.need("}",")","}");c.done();
  distinct([...Object.values(a),"scalar"]);
  d.symbol(d.ctx.scope,"other");
  return substitute(`function @helper(@cx: ExtCtxt, @span: Span, @sub: Substructure): BlockOrExpr {
    switch (@sub.tag) {
        case "EnumMatching": case "Struct": {
            let @fields = @sub.fields;
            let @combine = (@acc: Expr | null, @field: FieldInfo) => {
                let @rhs = @field.other_selflike_expr;
                if (@rhs === None) throw Error("not exactly 2 arguments in \`derive(PartialEq)\`");
                @rhs = @cx.expr_binary(
                    @field.span,
                    BinOpKind.Eq,
                    @wrap(@cx, @peel(@field.self_expr)),
                    @wrap(@cx, @peel(@rhs)),
                );
                return @acc !== None ? Some(@cx.expr_binary(@field.span, BinOpKind.And, @acc, @rhs)) : Some(@rhs);
            };
            let @scalar = (@field: FieldInfo) => @field.def.ty.peel_refs().kind.maybe_scalar();
            let @acc: Expr | null = None;
            for (let scalar of [true, false]) {
                for (let @field of @fields) {
                    if (@scalar(@field) === scalar) @acc = @combine(@acc, @field);
                }
            }
            return BlockOrExpr.new_expr(@acc ?? @cx.expr_bool(@span, true));
        }
        case "EnumDiscr": {
            let @match_expr = @sub.match_expr;
            let @self = call_discriminant_value(@cx, @span, kw.SelfLower);
            let @other = call_discriminant_value(@cx, @span, sym.other);
            let @lhs = @cx.expr_binary(@span, BinOpKind.Eq, @self, @other);
            if (@match_expr === None) {
                return BlockOrExpr.new_expr(@lhs);
            }
            return BlockOrExpr.new_expr(@cx.expr_binary(@span, BinOpKind.And, @lhs, @match_expr));
        }
    }
}`,a);
}

export function compareHelpers(d:DeriveInputs,items:Item[],a:Capture,kind:Comparison){
  const out:Row=[];
  function add(render:(row:Row)=>string){
    const {body,docs,comments}=items.shift()!;
    out.push("",...docs,...comments,render(body));
  }
  if(kind==="partial"){
    add(dataOrder);
    add(row=>simpleBody(d,row,a.direct));
    add(row=>comparisonBody(row,a.helper));
    add(row=>{
      requireShape(row,"#[derive(PartialEq)] pub(crate) enum OrdlikeDerive{PartialOrd,Ord,}",{});
      return unitEnum("OrdlikeDerive",["PartialOrd","Ord"].map(name=>({name,docs:[]})));
    });
    add(row=>orderFold(d,row));
  }else if(kind==="equality"){
    const names:Capture={helper:a.helper};
    add(row=>equalityFold(d,row,names));
    add(row=>{
      const b:Capture={peel:names.peel};
      requireShape(row,`fn @peel(mut @expr:&Box<Expr>)->Box<Expr>{
        while let ExprKind::AddrOf(BorrowKind::Ref,Mutability::Not,@inner)=&@expr.kind{@expr=@inner;}
        @expr.clone()
      }`,b);
      return substitute(`function @peel(@expr: Box<Expr>): Box<Expr> {
    while (@expr.kind.tag === "AddrOf" && @expr.kind.borrow === BorrowKind.Ref &&
           @expr.kind.mutability === Mutability.Not) {
        @expr = @expr.kind.inner;
    }
    return @expr.clone();
}`,b);
    });
    add(row=>{
      const b:Capture={wrap:names.wrap};
      requireShape(row,`fn @wrap(@cx:&ExtCtxt<'_>,@expr:Box<Expr>)->Box<Expr>{
        if matches!(&@expr.kind,ExprKind::Block(..)){return @cx.expr_paren(@expr.span,@expr);}
        @expr
      }`,b);
      distinct(Object.values(b));
      return substitute(`function @wrap(@cx: ExtCtxt, @expr: Box<Expr>): Box<Expr> {
    if (@expr.kind.tag === "Block") {
        return @cx.expr_paren(@expr.span, @expr);
    }
    return @expr;
}`,b);
    });
  }
  return out;
}
