import {test,expect} from "bun:test";
import {hirFragment} from "../src/hir-fragment";
import {hirIdFragment} from "../src/hir-id-fragment";
import {ItemLocalId} from "../src/hir-id";
import {HirId,CRATE_OWNER_ID,CRATE_HIR_ID} from "../output/rustc_hir_id/src/lib.partial";
import {Ident} from "../src/ast";
import {LitKind,StrStyle} from "../output/rustc_ast/src/ast.partial";
import {ExprKind,GenericArgs,Generics,PathSegment,QPath,TyKind,type Expr} from "../output/rustc_hir/src/hir.partial";

test("HIR declarations regenerate and upstream initializer changes propagate",async()=>{
  for(const generate of [hirFragment,hirIdFragment]){
    const {target,ts}=await generate();
    expect(await Bun.file(target).text()).toBe(ts);
  }
  const source=await Bun.file("compiler/rustc_hir/src/hir.rs").text();
  const changed=await hirFragment(source.replace("infer_args: true,","infer_args: false,"));
  expect(changed.ts).toContain("infer_args: false,");
});

test("owner ids use slot zero and invalid indices are rejected",()=>{
  expect(HirId.as_owner(CRATE_HIR_ID)).toEqual(CRATE_OWNER_ID);
  const def={local_def_index:7},owner=HirId.make_owner(def);
  expect(HirId.is_owner(owner)).toBe(true);
  expect(HirId.expect_owner(owner).def_id).toBe(def);
  const child={owner:owner.owner,local_id:new ItemLocalId(1)};
  expect(HirId.as_owner(child)).toBeNull();
  expect(()=>HirId.expect_owner(child)).toThrow();
  expect(HirId.INVALID.local_id.index()).toBe(0xffff_ff00);
  for(const n of [-1,0xffff_ff01,0.5])expect(()=>new ItemLocalId(n)).toThrow();
});

test("HIR can represent a type-relative call with a UTF-8 literal",()=>{
  const text="中文👩🏽‍💻\n",span={lo:0,hi:Buffer.byteLength(text)};
  const id=(i:number)=>({owner:CRATE_OWNER_ID,local_id:new ItemLocalId(i)});
  const res={tag:"Def" as const,kind:"Struct",id:"format_arguments"};
  const root=PathSegment.new(Ident.new(res.id,span),id(1),res);
  expect(PathSegment.args(root)).toBe(GenericArgs.NONE);
  expect(Generics.empty().params).toEqual([]);
  const path=QPath.Resolved(null,{res,span,segments:[root]});
  const ty={hir_id:id(2),span,kind:TyKind.Path(path)};
  const method=PathSegment.new(Ident.new("from_str",span),id(3),{tag:"Err"});
  const callee={hir_id:id(4),span,kind:ExprKind.Path(QPath.TypeRelative(ty,method))};
  const arg={hir_id:id(5),span,kind:ExprKind.Lit({span,node:LitKind.Str(text,StrStyle.Cooked)})};
  const expr:Expr<unknown>={hir_id:id(6),span,kind:ExprKind.Call(callee,[arg])};
  if(expr.kind.tag!=="Call")throw Error("call");
  const fn=expr.kind.callee.kind,literal=expr.kind.args[0].kind;
  if(fn.tag!=="Path" || fn.path.tag!=="TypeRelative" || literal.tag!=="Lit")throw Error("path");
  expect(fn.path.segment.ident.name).toBe("from_str");
  expect(literal.literal.node.first).toBe(text);
  expect(literal.literal.span.hi).toBe(22);
});
