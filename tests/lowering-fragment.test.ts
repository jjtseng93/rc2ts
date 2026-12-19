import {lowerPatFragment} from "../src/lower-pat-fragment";
import {lowerItemFragment} from "../src/lower-item-fragment";
import {Body} from "../output/rustc_hir/src/hir.partial";
import {HirId} from "../src/lowering";
import {FnRetTy} from "../output/rustc_ast/src/ast.partial";
import {lowerBlockFragment} from "../src/lower-block-fragment";
import {BlockCheckMode,Stmt,StmtKind,UnsafeSource} from "../output/rustc_ast/src/ast.partial";
import {lowerPathFragment} from "../src/lower-path-fragment";
import {PartialRes} from "../src/lowering";
import {Ident,DUMMY_NODE_ID} from "../src/ast";
import {Expr,ExprKind,Path,PathSegment} from "../output/rustc_ast/src/ast.partial";
import {expect,test} from "bun:test";
import {loweringFragment} from "../src/lowering-fragment";
import {lowerFormatFragment} from "../src/lower-format-fragment";
import {LoweringContext} from "../output/rustc_ast_lowering/src/item.partial";
import {marks,TyCtxt} from "../src/lowering";
import {FormatArguments,FormatArgsPiece} from "../output/rustc_ast/src/format.partial";
import {LitKind} from "../output/rustc_ast/src/token.partial";

test("regenerate lowering from the compiler tree and follow method symbols",async()=>{
  for(const {target,ts} of await Promise.all([lowerPatFragment(),lowerItemFragment(),lowerBlockFragment(),lowerPathFragment(),loweringFragment("lib"),loweringFragment("expr"),lowerFormatFragment()])){
    expect(await Bun.file(target).text()).toBe(ts);
  }
  const pat=await Bun.file("compiler/rustc_ast_lowering/src/pat.rs").text();
  await expect(lowerPatFragment(pat.replaceAll("ident_and_label_to_local_id","missing"))).rejects.toThrow("upstream");
  const block=await Bun.file("compiler/rustc_ast_lowering/src/block.rs").text();
  const swapped=await lowerBlockFragment(block.replace("hir::StmtKind::Semi(e)","hir::StmtKind::Expr(e)"));
  expect(swapped.ts).not.toContain("hir.StmtKind.Semi(e)");
  const rs=await Bun.file("compiler/rustc_ast_lowering/src/format.rs").text();
  const changed=rs.replace("sym::from_str } else { sym::from_str_nonconst","sym::from_str_nonconst } else { sym::from_str");
  expect((await lowerFormatFragment(changed)).ts).toContain("allow_const ? symbols.from_str_nonconst : symbols.from_str");
});

test("lower empty and adjacent literals with independent HIR ids and source marks",()=>{
  const owner={def_id:{local_def_index:1}};
  const ctx=new LoweringContext(new TyCtxt(),owner);
  let id=1;
  for(const pieces of [[],["中文","👩🏽‍💻","\n"],["Hello, world!\n"]]){
    const text=pieces.join("");
    const span={lo:2,hi:2+Buffer.byteLength(text),def_site:7};
    const call=ctx.lower_format_args(span,{
      span,template:pieces.map(FormatArgsPiece.Literal),arguments:FormatArguments.new(),
      uncooked_fmt_str:[LitKind.Str,text],is_source_literal:true
    });
    if(call.tag!=="Call" || call.callee.kind.tag!=="Path")throw Error("call");
    const path=call.callee.kind.path;
    if(path.tag!=="TypeRelative" || path.ty.kind.tag!=="Path")throw Error("method");
    const base=path.ty.kind.path;
    if(base.tag!=="Resolved")throw Error("base");
    expect(base.resolved.res).toEqual({tag:"Def",kind:"Struct",id:"format_arguments"});
    expect(path.segment.ident.name).toBe("from_str");
    expect(call.args.length).toBe(1);
    for(const node of [base.resolved.segments[0],path.ty,path.segment,call.callee,call.args[0]]){
      expect(node.hir_id.owner).toEqual(owner);
      expect(node.hir_id.local_id.index()).toBe(id++);
    }
    const arg=call.args[0].kind;
    if(arg.tag!=="Lit")throw Error("literal");
    expect(arg.literal.node.first).toBe(text);
    expect(arg.literal.span).toBe(span);
    expect(call.callee.span).toEqual(span);
    expect(marks.get(call.callee.span)?.reason?.tag).toBe("FormatLiteral");
    expect(marks.has(span)).toBe(false);
  }
});

test("path lowering follows upstream segment flags and rejects unsupported arms",async()=>{
  const rs=await Bun.file("compiler/rustc_ast_lowering/src/path.rs").text();
  expect((await lowerPathFragment(rs.replaceAll("delegation_child_segment: false","delegation_child_segment: true"))).ts)
    .toContain("delegation_child_segment: true");
  await expect(lowerPathFragment(rs.replaceAll("self.lower_ident(segment.ident)","segment.ident"))).rejects.toThrow();
});

test("lower nested calls with a supplied partial resolution and preserve unresolved segments",()=>{
  const tcx=new TyCtxt(),ctx=new LoweringContext(tcx,{def_id:{local_def_index:2}});
  const span={lo:1,hi:12};
  const segments=["module","輸出"].map((name,i)=>new PathSegment(Ident.new(name,span),3+i,null));
  const fun=new Expr(2,ExprKind.Path(null,new Path(span,segments)),span,[],null);
  const fmt=new Expr(5,ExprKind.FormatArgs({
    span,template:[FormatArgsPiece.Literal("👋")],arguments:FormatArguments.new(),
    uncooked_fmt_str:[LitKind.Str,"👋"],is_source_literal:true
  }),span,[],null);
  const call=new Expr(1,ExprKind.Call(fun,[fmt]),span,[],null);
  const def={tag:"Def" as const,kind:"Fn",id:"module::輸出"};
  tcx.partial_res_map.set(fun.id,new PartialRes(def));
  tcx.partial_res_map.set(4,new PartialRes(def));
  const outer=ctx.lower_expr(call);
  if(outer.kind.tag!=="Call" || outer.kind.callee.kind.tag!=="Path")throw Error("call");
  const path=outer.kind.callee.kind.path;
  if(path.tag!=="Resolved")throw Error("path");
  expect(path.resolved.res).toEqual(def);
  expect(path.resolved.segments.map(s=>s.res)).toEqual([{tag:"Err"},def]);
  expect(path.resolved.segments.map(s=>s.ident.name)).toEqual(["module","輸出"]);
  expect(path.resolved.segments.map(s=>s.infer_args)).toEqual([true,true]);
  expect([outer,outer.kind.callee,...path.resolved.segments,...outer.kind.args].map(e=>e.hir_id.local_id.index())).toEqual([1,2,3,4,5]);
  const inner=outer.kind.args[0].kind;
  if(inner.tag!=="Call" || inner.args[0].kind.tag!=="Lit")throw Error("nested literal");
  expect(inner.args[0].kind.literal.node.first).toBe("👋");
  expect(()=>ctx.lower_node_id(DUMMY_NODE_ID)).toThrow();
  tcx.partial_res_map.set(fun.id,new PartialRes(def,1));
  expect(()=>ctx.lower_expr(fun)).toThrow(SyntaxError);
});

test("block lowering retains semicolons and separates the trailing expression",()=>{
  const ctx=new LoweringContext(new TyCtxt(),{def_id:{local_def_index:3}});
  const span={lo:0,hi:8};
  const expr=(id:number)=>new Expr(id,ExprKind.FormatArgs({
    span,template:[FormatArgsPiece.Literal(String(id))],arguments:FormatArguments.new(),
    uncooked_fmt_str:[LitKind.Str,String(id)],is_source_literal:true
  }),span,[],null);
  const nested={id:4,span,rules:BlockCheckMode.Default,stmts:[new Stmt(5,StmtKind.Semi(expr(6)),span)]};
  const stmts=[
    new Stmt(2,StmtKind.Expr(new Expr(3,ExprKind.Block(nested,null),span,[],null)),span),
    new Stmt(7,StmtKind.Empty,span),
    new Stmt(8,StmtKind.Semi(expr(9)),span),
    new Stmt(10,StmtKind.Expr(expr(11)),span)
  ];
  const main=ctx.lower_block({id:1,rules:BlockCheckMode.Default,span,stmts},false);
  expect(main.rules.tag).toBe("DefaultBlock");
  expect(main.stmts.map(s=>s.kind.tag)).toEqual(["Expr","Semi"]);
  expect(main.expr?.kind.tag).toBe("Call");
  const first=main.stmts[0].kind;
  if(first.tag!=="Expr" || first.statement.kind.tag!=="Block")throw Error("nested block");
  const inner=first.statement.kind.block;
  expect(inner.expr).toBeNull();
  expect(inner.stmts.map(s=>s.kind.tag)).toEqual(["Semi"]);
  expect(inner.targeted_by_break).toBe(false);
  const unsafe=ctx.lower_block_check_mode(BlockCheckMode.Unsafe(UnsafeSource.UserProvided));
  expect(unsafe.tag).toBe("UnsafeBlock");
  const id=main.hir_id,other={owner:{def_id:{local_def_index:4}},local_id:id.local_id};
  expect(()=>ctx.alias_attrs(id,other)).toThrow();
  ctx.curr_owner.attrs.set(inner.hir_id.local_id.index(),["test"]);
  ctx.alias_attrs(id,inner.hir_id);
  expect(ctx.curr_owner.attrs.get(id.local_id.index())).toEqual(["test"]);
});

test("body ids are owner-scoped and use the outer expression's local slot",()=>{
  const tcx=new TyCtxt();
  const make=(local_def_index:number)=>new LoweringContext(tcx,{def_id:{local_def_index}});
  const a=make(1),b=make(2);
  const span={lo:4,hi:12};
  const decl={inputs:[],output:FnRetTy.Default(span)};
  const block={id:1,span,rules:BlockCheckMode.Default,stmts:[]};
  const first=a.lower_fn_body_block(decl,block,null);
  const second=b.lower_fn_body_block(decl,{...block,id:2},null);
  expect(first.hir_id.local_id.index()).toBe(second.hir_id.local_id.index());
  expect(first.hir_id.owner).not.toEqual(second.hir_id.owner);
  const body=a.curr_owner.bodies[0].body;
  expect(Body.id(body)).toEqual(first);
  expect(body.params).toEqual([]);
  if(body.value.kind.tag!=="Block")throw Error("body");
  expect(body.value.kind.block.hir_id.local_id.index()).toBe(1);
  expect(first.hir_id.local_id.index()).toBe(2);
  expect(()=>b.record_body([],body.value)).toThrow("owner mismatch");
  expect(b.curr_owner.bodies.length).toBe(1);
  const third=a.lower_fn_body_block(decl,{...block,id:3},null);
  expect(third.hir_id.local_id.index()).toBe(4);
  expect(a.curr_owner.bodies.map(entry=>entry.local_id.index())).toEqual([2,4]);
});

test("body lowering restores task state on errors and rejects unsupported inputs",async()=>{
  const owner=HirId.make_owner({local_def_index:1});
  const ctx=new LoweringContext(new TyCtxt(),owner.owner);
  const span={lo:0,hi:2},decl={inputs:[],output:FnRetTy.Default(span)};
  ctx.task_context=owner;
  expect(()=>ctx.lower_body(inner=>{
    expect(inner.task_context).toBeNull();
    throw Error("invalid body");
  })).toThrow("invalid body");
  expect(ctx.task_context).toBe(owner);
  expect(()=>ctx.lower_maybe_coroutine_body(span,span,owner,decl,null,null,[],null)).toThrow(SyntaxError);
  expect(()=>ctx.lower_fn_body(decl,{declarations:[],requires:null,ensures:null},()=>ctx.expr_unit(span))).toThrow(SyntaxError);
  expect(()=>ctx.arena.alloc_from_iter_params([{}])).toThrow(SyntaxError);
  expect(ctx.curr_owner.bodies).toEqual([]);
  const rs=await Bun.file("compiler/rustc_ast_lowering/src/item.rs").text();
  await expect(lowerItemFragment(rs.replace("let id = body.id();","let id = body.other();"))).rejects.toThrow();
});
