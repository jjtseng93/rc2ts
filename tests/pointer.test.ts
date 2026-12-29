import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {auditProbe,buildProbe} from "./native-audit";
import {verifyPass} from "./patch-pass-fixture";
import {check_pointers,BorrowedFieldProjectionMode as Mode} from "../output/rustc_mir_transform/src/check_pointers";
import {Place,ty,UnwindAction,type Ty,type Local} from "../output/rustc_mir_transform/src/check_pointers.api";
import type {TyConst} from "../output/rustc_middle/src/mir/mod.walk";
import {LanguageItems} from "../output/rustc_attr_ir/src/lang_items";
import {cx,Frame,field,obj,raw,Type,insert,found} from "./pointer-aot";

test("backwards block splitting checks callback order and filtered contexts",()=>
  verifyPass("check_pointers",(source,gen)=>{
    const changed=gen(source.replaceAll("PointerFinder","指標掃描").replaceAll("check_pointers","檢查位址")
      .replaceAll("pointer_check","測試指標").replaceAll("on_finding","插入"));
    for(const key of ["指標掃描","檢查位址","測試指標","插入"])expect(changed).toContain(key);
    for(const [from,to] of [
      [".indices().rev()",".indices()"],["expected: true","expected: false"],
      ["UnwindAction::Unreachable","UnwindAction::Continue"],["!place.is_indirect()","place.is_indirect()"],
      ["field_projection_mode,","field_projection_mode: 1,"],["LangItem::PanicImpl","LangItem::SizeOf"],
      ["self.super_place(place, context, location);",""],["remaining_stmts,","statements,"],
      ["std::mem::replace","std::mem::swap"],["&mut block_data.terminator","&mut block_data.statements"],
    ]){
      const text=source.replaceAll(from,to);
      expect(text).not.toBe(source);
      expect(()=>gen(text)).toThrow();
    }
  }),180_000);

test("the continuation keeps the original terminator and every split keeps cleanup state",()=>{
  const frame=new Frame(raw(obj)),rows=frame.basic_blocks.raw;
  const old=rows[0].terminator,first=rows[0].statements.raw.slice();
  cx.fields=0;found.length=0;
  check_pointers(cx,frame,[],insert,Mode.FollowProjections);
  expect(found).toEqual([field,obj,field]);
  expect(cx.fields).toBe(2);
  expect(rows).toHaveLength(4);
  expect(rows[1].terminator).toBe(old);
  expect(rows[2].statements.raw[0]).toBe(first[0]);
  expect(rows[1].statements.raw[0]).toBe(first[1]);
  for(const [i,target] of [[0,3],[3,2],[2,1]]){
    const block=rows[i],k=block.terminator.kind;
    expect(block.is_cleanup).toBe(true);
    if(k.tag!=="Assert")throw Error("wrong terminator kind");
    expect(Number(k.target)).toBe(target);
    expect(k.expected).toBe(true);
    expect(k.msg.tag).toBe("NullReferenceConstructed");
    expect(k.unwind).toBe(UnwindAction.Unreachable);
    if(k.cond.tag!=="Copy")throw Error("missing copy");
    expect(Number(k.cond.payload.local)).toBe(0);
    expect(k.cond.payload.projection).toHaveLength(0);
  }
});
test("projection mode, panic handler, unsized types and array exclusions",()=>{
  const unsized=new Type({tag:ty.Slice},false) as Type&Ty<unknown>;
  const array=new Type({tag:ty.Array,Array:[field,{} as TyConst<unknown>]}) as Type&Ty<unknown>;
  for(const value of [field,raw(unsized),raw(array)]){
    const frame=new Frame(value);
    found.length=0;
    check_pointers(cx,frame,[field],insert,Mode.NoFollowProjections);
    expect(found).toHaveLength(0);
    expect(frame.basic_blocks.raw).toHaveLength(1);
  }
  const items=cx.items;
  cx.items=LanguageItems.new();
  try{
    const frame=new Frame(raw(obj));
    check_pointers(cx,frame,[],insert,Mode.FollowProjections);
    expect(frame.basic_blocks.raw).toHaveLength(1);
  }finally{cx.items=items;}
});
test("only locally constructed empty projections use the local lookup",()=>{
  const p=Place.from<unknown>(0 as Local),frame=new Frame(raw(obj));
  expect(p.ty(frame.local_decls,cx).ty).toBe(frame.local_decls.raw[0].ty);
  expect(p.is_indirect()).toBe(false);
  // Simulate violating the typed API from plain JavaScript.
  Reflect.set(p,"projection",[{kind:"Deref"}]);
  expect(()=>p.ty(frame.local_decls,cx)).toThrow("without projections");
  expect(()=>p.is_indirect()).toThrow("without projections");
});
test("pointer checks alone and with both place visitors",()=>{
  const root=resolve(import.meta.dir,".."),dir=mkdtempSync(join(tmpdir(),"rc2ts-pointer-"));
  try{
    const expected="1:3,1:Return,2:1,1:2|FPF|2 1:3,1:Return,2:1,1:2|PPP|0";
    for(const name of [
        "rustc_mir_transform/src/check_pointers","rustc_mir_transform/src/check_pointers.api"]){
      const {log,causes}=auditProbe(dir,join(root,"output/"+name+".ts"));
      expect(causes,log).toBe(0);
    }
    for(const file of ["pointer-aot.ts","pointer-mixed-aot.ts","pointer-terminators-aot.ts"]){
      const entry=join(import.meta.dir,file),{probe,log,causes}=buildProbe(dir,entry);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,entry],[probe]]){
        const result=Bun.spawnSync(cmd,{cwd:dir});
        expect(result.exitCode,result.stderr.toString()).toBe(0);
        const out=result.stdout.toString().trim();
        if(file==="pointer-terminators-aot.ts"){
          const terms=out.split("\n").map(s=>JSON.parse(s));
          expect(terms).toEqual([3,null,1,2].map(target=>({
            source_info:{scope:0,span:{}},
            kind:target===null?{tag:"Return"}:{
              tag:"Assert",cond:{tag:"Copy",payload:{local:0,projection:[]}},
              expected:true,target,msg:{tag:"NullReferenceConstructed"},unwind:{tag:"Unreachable"},
            },
          })));
        }else expect(out).toBe(expected);
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120_000);
