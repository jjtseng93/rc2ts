import {test,expect} from "bun:test";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {mkdtempSync,rmSync} from "node:fs";
import {auditProbe,buildProbe} from "./native-audit";
import {verifyPass} from "./patch-pass-fixture";
import {prune} from "./prune-fixture";
import {SwitchTargets,ScalarValue,BinOp} from "../output/rustc_mir_transform/src/unreachable_prop.api";
import {BasicBlock} from "../output/rustc_mir_transform/src/patch.inputs";

test("postorder propagation checks the edits and switch filter on both targets",()=>
  verifyPass("unreachable_prop",(source,gen)=>{
    expect(gen(source.replace(">= 2",">= 3"))).toContain("ctx.mir_opt_level()>=3");
    expect(gen(source.replaceAll("UnreachablePropagation","刪除死路")
      .replaceAll("remove_successors_from_switch","保留可達")
      .replaceAll("unreachable_blocks","dead"))).toContain("function 保留可達");
    for(const [from,to] of [
      ["postorder(body)","preorder(body)"],["BinOp::Eq","BinOp::Ne"],["patch.apply(body);",""],
      ["!is_unreachable\n","is_unreachable\n"],["!otherwise_unreachable","otherwise_unreachable"],
      ["value, discr_size","value, other"],["statements.clear()","statements.pop()"],
    ]){
      const changed=source.replaceAll(from,to);
      expect(changed).not.toBe(source);
      expect(()=>gen(changed)).toThrow();
    }
  },"../rust/library"),180_000);

const bb=(i:number)=>BasicBlock.new(i);
test("packed switch constructors consume filters lazily and clone both columns",()=>{
  const max=(1n<<128n)-1n;
  const table=SwitchTargets.static_if(max,bb(0),bb(3));
  table.add_target(4n,bb(1));
  const copy=table.clone();
  copy.all_targets_mut().set(0,bb(2));
  expect(table.target_for_value(max)).toBe(bb(0));
  expect(copy.target_for_value(max)).toBe(bb(2));
  expect(copy.target_for_value(5n)).toBe(bb(3));
  expect(()=>copy.add_target(4n,bb(1))).toThrow("already present");
  expect(()=>copy.add_target(-1n,bb(1))).toThrow();
  const touched:bigint[]=[];
  const cursor=table.iter();
  expect(cursor.size_hint()[0]).toBe(2);
  const filtered=cursor.filter(({v})=>{touched.push(v);return false;});
  expect(touched).toHaveLength(0);
  const empty=SwitchTargets.new(filtered,bb(5));
  expect(touched).toEqual([max,4n]);
  expect(empty.otherwise()).toBe(bb(5));
  expect(empty.all_targets().len()).toBe(1);
  expect(cursor.next().value).toBeNull();
  expect(cursor.next().value).toBeNull();
});

test("assume comparisons preserve the discriminant, choice and exact width",()=>{
  for(const [mode,op,bits] of [[0,BinOp.Ne,(1n<<115n)+42n],[1,BinOp.Eq,0n]] as const){
    const body=prune(mode);
    const [_,assign,assume]=body.at(bb(0)).statements;
    const k=assign.kind;
    if(k.kind!=="Assign"||k.Assign.rvalue.kind!=="BinaryOp")throw Error("missing comparison");
    const [tag,[lhs,rhs]]=k.Assign.rvalue.BinaryOp;
    expect(Number(tag)).toBe(op);
    expect(lhs.tag).toBe("Copy");
    if(rhs.tag!=="Constant"||rhs.payload.const_.tag!=="Val")throw Error("missing scalar");
    const [value,ty]=rhs.payload.const_.data;
    if(!(value instanceof ScalarValue))throw Error("invalid value");
    expect(value.data.data).toBe(bits);
    expect(value.data.size.get()).toBe(16);
    expect(ty).toBe(body.local_decls[1].ty);
    expect(Number(k.Assign.lhs.local)).toBe(2);
    if(assume.kind.kind!=="Intrinsic"||assume.kind.Intrinsic.tag!=="Assume")throw Error("missing assume");
    const moved=assume.kind.Intrinsic.payload;
    if(moved.tag!=="Move")throw Error("expected move");
    expect(Number(moved.payload.local)).toBe(2);
    expect(body.at(bb(1)).statements).toHaveLength(0);
  }
  expect(()=>prune(0,{tag:"Bool"})).toThrow("does not fit in 8 bits");
  expect(()=>prune(0,{tag:"Char"})).toThrow("does not fit in 32 bits");
  expect(()=>prune(0,{tag:"Other",debug:()=>"🦀"})).toThrow("unhandled type: 🦀");
  const body=prune(4);
  const k=body.at(bb(0)).terminator.kind;
  if(k.tag!=="SwitchInt")throw Error("expected filtered table");
  expect(k.targets.all_targets_mut().join(",")).toBe("2,3,3");
});
const expected="SwitchInt:3:3|Goto:3:3|Unreachable:0:2|Goto:5:4|SwitchInt:3:3|SwitchInt:1:2";
test("postorder patching executes alone and with both branch rewrites",()=>{
  const root=resolve(import.meta.dir,".."),dir=mkdtempSync(join(tmpdir(),"rc2ts-rpo-"));
  try{
    for(const name of ["rustc_middle/src/mir/terminator.vec","rustc_middle/src/mir/terminator.table",
        "rustc_mir_transform/src/unreachable_prop","rustc_mir_transform/src/unreachable_prop.api"]){
      const {log,causes}=auditProbe(dir,join(root,"output/"+name+".ts"));
      expect(causes,log).toBe(0);
    }
    for(const file of ["prune-switch-aot.ts","prune-mixed-aot.ts"]){
      const entry=join(import.meta.dir,file),{probe,log,causes}=buildProbe(dir,entry);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,entry],[probe]]){
        const result=Bun.spawnSync(cmd,{cwd:dir});
        expect(result.exitCode,result.stderr.toString()).toBe(0);
        expect(result.stdout.toString().trim().split("\n").at(-1)).toBe(expected);
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120_000);
