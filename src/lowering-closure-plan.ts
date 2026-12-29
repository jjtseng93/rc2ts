// Structural operations in a closure lowering impl. Match signatures first
// so the order and spelling of the delegated methods are not significant.
// Use named tuple slots to avoid conflating the mutable move state, body
// id and closure kind in heterogeneous arrays. When the same generic
// with_new_scopes or with_move_expr_bindings receives unrelated closures,
// retain their results in lexical locals rather than joining their types.
export const closurePlan=[
  {
    role:"entry",
    head:"pub(super) fn @entry(&mut self,e:&Expr,closure:&Closure,)->hir::Expr<'hir>",
    result:"hir.Expr",
    match:`let expr_hir_id=self.lower_node_id(e.id); let
      attrs=self.lower_attrs(expr_hir_id,&e.attrs,e.span,AstTarget::Closure(closure)); match
      closure.coroutine_marker { Some(coroutine_marker)=>
      self.@wrapCoroutine(expr_hir_id,attrs,&closure.binder,closure.capture_clause,e.id,coroutine_marker,closure.constness,&closure.fn_decl,&closure.body,closure.fn_decl_span,closure.fn_arg_span,e.span,),None=>
      self.@wrapPlain(expr_hir_id,attrs,&closure.binder,closure.capture_clause,e.id,closure.constness,closure.movability,&closure.fn_decl,&closure.body,closure.fn_decl_span,closure.fn_arg_span,e.span,),}`,
    emit:`let expr_hir_id = this.lower_node_id(e.id);
let attrs = this.lower_attrs(expr_hir_id, e.attrs, e.span, {tag:AstTarget.Closure,v0:closure});
let coroutine_marker=closure.coroutine_marker
return coroutine_marker!==None ? this.@wrapCoroutine(
    expr_hir_id,
    attrs,
    closure.binder,
    closure.capture_clause,
    e.id,
    coroutine_marker,
    closure.constness,
    closure.fn_decl,
    closure.body,
    closure.fn_decl_span,
    closure.fn_arg_span,
    e.span,
)
: this.@wrapPlain(
    expr_hir_id,
    attrs,
    closure.binder,
    closure.capture_clause,
    e.id,
    closure.constness,
    closure.movability,
    closure.fn_decl,
    closure.body,
    closure.fn_decl_span,
    closure.fn_arg_span,
    e.span,
)`,
  },
  {
    role:"wrapCoroutine",
    head:"fn @wrapCoroutine(&mut self,@expr_hir_id:HirId,attrs:&[rustc_attr_ir::Attribute],binder:&ClosureBinder,capture_clause:CaptureBy,@closure_id:NodeId,coroutine_marker:CoroutineMarker,constness:Const,decl:&FnDecl,body:&Expr,fn_decl_span:Span,fn_arg_span:Span,@whole_span:Span,)->hir::Expr<'hir>",
    result:"hir.Expr",
    match:`let(kind,move_expr_state)=self.with_move_expr_bindings(Some(MoveExprState::default()),|this|{
      this.@coroutine(binder,capture_clause,@closure_id,@expr_hir_id,coroutine_marker,constness,decl,body,fn_decl_span,fn_arg_span,attrs,)});
      let Some(move_expr_state)=move_expr_state else { span_bug!(fn_decl_span,@@message0); }; let
      closure_expr=hir::Expr { hir_id:@expr_hir_id,kind,span:self.lower_span(@whole_span)};
      self.lower_expr_with_move_exprs(closure_expr,move_expr_state,body,@whole_span)`,
    emit:`let kind!:hir.ExprKind
let {state:move_expr_state} =
    this.with_move_expr_bindings(Some(MoveExprState.default()), ctx=> {
        kind=ctx.@coroutine(
            binder,
            capture_clause,
            @closure_id,
            @expr_hir_id,
            coroutine_marker,
            constness,
            decl,
            body,
            fn_decl_span,
            fn_arg_span,
            attrs,
        )
    });
if(move_expr_state===None){
    span_bug(fn_decl_span, #message0);
};
let closure_expr =
    new hir.Expr(@expr_hir_id,kind,this.lower_span(@whole_span));
return this.lower_expr_with_move_exprs(closure_expr, move_expr_state, body, @whole_span)`,
  },
  {
    role:"wrapPlain",
    head:"fn @wrapPlain(&mut self,@expr_hir_id:HirId,attrs:&[rustc_attr_ir::Attribute],binder:&ClosureBinder,capture_clause:CaptureBy,@closure_id:NodeId,constness:Const,movability:Movability,decl:&FnDecl,body:&Expr,fn_decl_span:Span,fn_arg_span:Span,@whole_span:Span,)->hir::Expr<'hir>",
    result:"hir.Expr",
    match:`let(closure_kind,move_expr_state)=self.@plain(attrs,binder,capture_clause,@closure_id,@expr_hir_id,constness,movability,decl,body,fn_decl_span,fn_arg_span,);
      let closure_expr=hir::Expr {
      hir_id:@expr_hir_id,kind:closure_kind,span:self.lower_span(@whole_span),};
      self.lower_expr_with_move_exprs(closure_expr,move_expr_state,body,@whole_span)`,
    emit:`let {closure_kind,move_expr_state} = this.@plain(
    attrs,
    binder,
    capture_clause,
    @closure_id,
    @expr_hir_id,
    constness,
    movability,
    decl,
    body,
    fn_decl_span,
    fn_arg_span,
);
let closure_expr = new hir.Expr(@expr_hir_id,closure_kind,this.lower_span(@whole_span));
return this.lower_expr_with_move_exprs(closure_expr, move_expr_state, body, @whole_span)`,
  },
  {
    role:"plain",
    head:"fn @plain(&mut self,attrs:&[rustc_attr_ir::Attribute],binder:&ClosureBinder,capture_clause:CaptureBy,@closure_id:NodeId,@closure_hir_id:HirId,constness:Const,movability:Movability,decl:&FnDecl,body:&Expr,fn_decl_span:Span,fn_arg_span:Span,)->(hir::ExprKind<'hir>,MoveExprState<'hir>)",
    result:"{closure_kind:hir.ExprKind, move_expr_state:MoveExprState}",
    match:`let closure_def_id=self.local_def_id(@closure_id);
      let(binder_clause,generic_params)=self.@binder(binder);
      let((body_id,closure_kind),move_expr_state)=self.with_new_scopes(fn_decl_span,move|this|{ let mut
      coroutine_kind=find_attr!@@args; this.with_move_expr_bindings(Some(MoveExprState::default()),|this|{
      let body_id=this.lower_fn_body(decl,None,|this|{ this.coroutine_kind=coroutine_kind; let
      e=this.lower_expr_mut(body); coroutine_kind=this.coroutine_kind; e }); let
      coroutine_option=this.@movability(decl,fn_decl_span,coroutine_kind,movability,);(body_id,coroutine_option)})});
      let Some(move_expr_state)=move_expr_state else { span_bug!(fn_decl_span,@@message0); }; let
      explicit_captures:&'hir [hir::ExplicitCapture]=self.arena.alloc_from_iter(move_expr_state
      .occurrences .iter().map(|occurrence|hir::ExplicitCapture { var_hir_id:occurrence.binding }),);
      #declaration #allocation(hir::ExprKind::Closure(c),move_expr_state)`,
    emit:`let closure_def_id = this.local_def_id(@closure_id);
let {binder_clause,generic_params} = this.@binder(binder);
let {result:{body_id,closure_kind},state:move_expr_state} =
    this.with_new_scopes(fn_decl_span, ctx=> {
        let coroutine_kind:Option<hir.CoroutineKind> = find_attr(attrs,@attribute) ? hir.CoroutineKind.Coroutine(Movability.Movable) : None
        return ctx.with_move_expr_bindings(Some(MoveExprState.default()), ctx=> {
            let body_id = ctx.lower_fn_body(decl, None, ctx=> {
                ctx.coroutine_kind = coroutine_kind;
                let e = ctx.lower_expr_mut(body);
                coroutine_kind = ctx.coroutine_kind;
                return e
            });
            let coroutine_option = ctx.@movability(
                decl,
                fn_decl_span,
                coroutine_kind,
                movability,
            );
            return {body_id,closure_kind:coroutine_option}
        })
    });
if(move_expr_state===None){
    span_bug(fn_decl_span, #message0);
};
let explicit_captures: readonly hir.ExplicitCapture[] = this.arena.alloc_from_iter(
    move_expr_state
        .occurrences
        .map(occurrence=>({var_hir_id:occurrence.binding})),
);
#declaration

#allocation

return {closure_kind:new hir.ClosureExpr(c),move_expr_state}`,
  },
  {
    role:"movability",
    head:"fn @movability(&mut self,decl:&FnDecl,fn_decl_span:Span,coroutine_kind:Option<hir::CoroutineKind>,movability:Movability,)->hir::ClosureKind",
    result:"hir.ClosureKind",
    match:`match coroutine_kind { Some(hir::CoroutineKind::Coroutine(_))=> { if decl.inputs.len()> 1 {
      self.dcx().emit_err(CoroutineTooManyParameters { fn_decl_span }); }
      hir::ClosureKind::Coroutine(hir::CoroutineKind::Coroutine(movability))}
      Some(hir::CoroutineKind::Desugared(hir::CoroutineDesugaring::Gen,_)|hir::CoroutineKind::Desugared(hir::CoroutineDesugaring::Async,_)|hir::CoroutineKind::Desugared(hir::CoroutineDesugaring::AsyncGen,_),)=>
      { panic!(@@message0); } None=> { if movability==Movability::Static {
      self.dcx().emit_err(ClosureCannotBeStatic { fn_decl_span }); } hir::ClosureKind::Closure } }`,
    emit:`if(coroutine_kind?.tag===1){
    if(decl.inputs.length>1){
        this.dcx().emit_err({...CoroutineTooManyParameters,fn_decl_span})
    }
    return hir.ClosureKind.Coroutine(hir.CoroutineKind.Coroutine(movability))
}else if(coroutine_kind!==None){
    throw Error(#message0);
}else{
    if(movability===Movability.Static){
        this.dcx().emit_err({...ClosureCannotBeStatic,fn_decl_span})
    }
    return hir.ClosureKind.Closure()
}`,
  },
  {
    role:"binder",
    head:"fn @binder<'c>(&mut self,binder:&'c ClosureBinder,)->(hir::ClosureBinder,&'c [GenericParam])",
    result:"{binder_clause:hir.ClosureBinder,generic_params:readonly GenericParam[]}",
    match:`let(binder,params)=match binder {
      ClosureBinder::NotPresent=>(hir::ClosureBinder::Default,&[][..]),ClosureBinder::For {
      span,generic_params }=> { let span=self.lower_span(*span);(hir::ClosureBinder::For { span
      },&**generic_params)} };(binder,params)`,
    emit:`if(binder.tag===0)return {binder_clause:hir.ClosureBinder.Default,generic_params:[]}
let span=this.lower_span(binder.span)
return {binder_clause:hir.ClosureBinder.For(span),generic_params:binder.generic_params}`,
  },
  {
    role:"coroutine",
    head:"fn @coroutine(&mut self,binder:&ClosureBinder,capture_clause:CaptureBy,@closure_id:NodeId,@closure_hir_id:HirId,coroutine_marker:CoroutineMarker,constness:Const,decl:&FnDecl,body:&Expr,fn_decl_span:Span,fn_arg_span:Span,attrs:&[rustc_attr_ir::Attribute],)->hir::ExprKind<'hir>",
    result:"hir.ExprKind",
    match:`let closure_def_id=self.local_def_id(@closure_id);
      let(binder_clause,generic_params)=self.@binder(binder); let coroutine_desugaring=match
      coroutine_marker.kind { CoroutineKind::Async=> hir::CoroutineDesugaring::Async,CoroutineKind::Gen=>
      hir::CoroutineDesugaring::Gen,CoroutineKind::AsyncGen=> {
      span_bug!(coroutine_marker.span,@@message0)} }; let body=self.with_new_scopes(fn_decl_span,|this|{
      let inner_decl=FnDecl { inputs:decl.inputs.clone(),output:FnRetTy::Default(fn_decl_span)}; let
      body_id=this.lower_body(|this|{
      let(parameters,expr)=this.lower_coroutine_body_with_moved_arguments(&inner_decl,|this|this.with_new_scopes(fn_decl_span,|this|this.lower_expr_mut(body)),fn_decl_span,body.span,coroutine_marker,hir::CoroutineSource::Closure,);
      this.maybe_forward_track_caller(@closure_hir_id,expr.hir_id);(parameters,expr)}); body_id });
      #declaration if let Const::Yes(span)=constness { self.dcx().span_err(span,@@message1); } let
      explicit_captures:&'hir [hir::ExplicitCapture]=self.arena.alloc_from_iter(self.move_expr_bindings
      .last().and_then(Option::as_ref).into_iter().flat_map(|state|&state.occurrences).map(|occurrence|hir::ExplicitCapture
      { var_hir_id:occurrence.binding }),); #allocation hir::ExprKind::Closure(c)`,
    emit:`let closure_def_id = this.local_def_id(@closure_id);
let {binder_clause,generic_params} = this.@binder(binder);
let coroutine_desugaring:hir.CoroutineDesugaring
switch(coroutine_marker.kind){
    case CoroutineKind.Async:coroutine_desugaring=hir.CoroutineDesugaring.Async;break
    case CoroutineKind.Gen:coroutine_desugaring=hir.CoroutineDesugaring.Gen;break
    case CoroutineKind.AsyncGen:{
        span_bug(
            coroutine_marker.span,
            #message0
        )
    }
};
let lowered_body!:hir.BodyId
this.with_new_scopes(fn_decl_span, ctx=> {
    let inner_decl =
        { inputs: decl.inputs.slice(), output: FnRetTy.Default(fn_decl_span) };
    let body_id = ctx.lower_body(ctx=> {
        let {parameters,expr} = ctx.lower_coroutine_body_with_moved_arguments(
            inner_decl,
            ctx=>{
                let value!:hir.Expr
                ctx.with_new_scopes(fn_decl_span, ctx=>{value=ctx.lower_expr_mut(body)})
                return value
            },
            fn_decl_span,
            body.span,
            coroutine_marker,
            hir.CoroutineSource.Closure,
        );
        ctx.maybe_forward_track_caller(@closure_hir_id, expr.hir_id);
        return {parameters,expr}
    });
    lowered_body=body_id
});
#declaration

if(constness.tag===0){
    this.dcx().span_err(constness.span, #message1);
}
let explicit_captures: readonly hir.ExplicitCapture[] = this.arena.alloc_from_iter(
    (this.move_expr_bindings[this.move_expr_bindings.length-1]?.occurrences??[])
        .map(occurrence=>({var_hir_id:occurrence.binding})),
);
#allocation

return new hir.ClosureExpr(c)`,
  },
];
