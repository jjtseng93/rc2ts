import {expect,test} from "bun:test";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {generatedQuery} from "../src/generated-queries";
import {ty} from "../src/receiver-types";
import {fieldAt,id} from "../src/receiver-inputs";

function context(){
  const root=join(import.meta.dir,"../compiler"),file=join(root,"rustc_mir_transform/src/pass_manager.rs");
  const index=moduleIndex(root,join(import.meta.dir,"../output"));
  const ctx=index.resolver(file,index.target(file),()=>undefined,true).recordIndex!();
  const name=ctx.scope.find(["TyCtxt"])!,receiver=ty(name.name,[ty("$sess")],name);
  const key=ty("DefId",[],ctx.scope.find(["DefId"])!);
  return {scope:ctx.scope,receiver,key};
}

test("a foreign module's generated queries retain key identity, borrow and invocation scope",()=>{
  const {scope,receiver,key}=context();
  const kind=generatedQuery(receiver,"def_kind",key),attrs=generatedQuery(receiver,"codegen_fn_attrs",key);
  expect(kind.scope.id).toBe("rustc_middle::queries");
  expect(kind.scope).not.toBe(receiver.binding!.owner);
  expect(attrs.scope).toBe(kind.scope);
  expect(id(kind.input.binding!)).toBe("rustc_span::def_id::DefId");
  expect(kind.result.borrow).toBeUndefined();
  expect(id(kind.result.binding!)).toBe("rustc_hir::def::DefKind");
  expect(attrs.result.borrow).toBe("shared");
  expect(id(attrs.result.binding!)).toBe("rustc_middle::middle::codegen_fn_attrs::CodegenFnAttrs");
  const field=fieldAt(attrs.result,"optimize",scope).binding!;
  expect(id(field)).toBe(id(scope.find(["OptimizeAttr"])!));
  expect(fieldAt(receiver,"sess",scope).binding!.name).toBe("Session");
  expect(generatedQuery(receiver,"def_kind",key).scope).toBe(kind.scope);
  expect(()=>generatedQuery(receiver,"def_kind",ty("DefId",[],kind.scope.find(["LocalDefId"])!))).toThrow("query key");
  expect(()=>generatedQuery({...receiver,borrow:"mut"},"def_kind",key)).toThrow();
  expect(()=>generatedQuery(receiver,"def_kind",{...key,borrow:"shared"})).toThrow();
  expect(()=>generatedQuery(receiver,"no_such_query",key)).toThrow("missing generated query");
  expect(()=>generatedQuery(receiver,"type_alias_is_checked",key)).toThrow();
  expect(()=>generatedQuery(ty("TyCtxt",[ty("$sess")],key.binding),"def_kind",key)).toThrow();
},60_000);

test("a key macro and its conversion trait have to agree, including the identity implementation",()=>{
  const {receiver,key}=context();
  const q=generatedQuery(receiver,"def_kind",key),owner=q.scope;
  const t=owner.find(["crate","query","IntoQueryKey"])!;
  const impl=t.owner.source().implementations.find(d=>d.row.slice(d.start,d.start+10).join(" ")===
    "impl < K > IntoQueryKey < K > for K")!;
  const original=impl.row;
  impl.row=original.map((s,i)=>s==="self"&&i===original.lastIndexOf(s)?"other":s);
  expect(()=>generatedQuery(receiver,"def_kind",key)).toThrow("unverified identity");
  impl.row=original;
  const expand=owner.expand;
  owner.expand=()=>["impl","crate","::","query","::","IntoQueryKey","<","LocalDefId",">"];
  expect(()=>generatedQuery(receiver,"def_kind",key)).toThrow("converted key");
  owner.expand=()=>undefined;
  expect(()=>generatedQuery(receiver,"def_kind",key)).toThrow("unverified key");
  owner.expand=expand;
  expect(generatedQuery(receiver,"def_kind",key).input.name).toBe("DefId");
},60_000);
