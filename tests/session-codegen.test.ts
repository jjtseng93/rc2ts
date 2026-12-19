import {expect,test} from "bun:test";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {mkdtempSync,rmSync} from "node:fs";
import {EarlyDiagCtxt,Matches} from "../src/session";
import {CompilerInput,Session} from "../src/interface";
import {boolOptionsFragment,sessionChecksFragment} from "../src/session-codegen-fragment";
import {parse_bool,parse_opt_bool} from "../output/rustc_session/src/options.partial";
import {build_session_options,OptLevel} from "../output/rustc_session/src/config.partial";
import {overflow_checks,ub_checks,unstable_options,contract_checks} from "../output/rustc_session/src/session.partial";

test("regenerate the upstream boolean option parsers and check defaults",async()=>{
  for(const make of [boolOptionsFragment,sessionChecksFragment]){
    const {target,ts}=await make();
    expect(await Bun.file(target).text()).toBe(ts);
  }
  for(const flag of [null,"yes","y","true","on","false","n","no","off","1","0",""]){
    const slot:[boolean|null]=[null],plain:[boolean]=[false];
    const expected=flag===null || ["yes","y","true","on"].includes(flag)?true:
      ["false","n","no","off"].includes(flag)?false:null;
    expect(parse_opt_bool(slot,flag)).toBe(expected!==null);
    expect(parse_bool(plain,flag)).toBe(expected!==null);
    expect(slot[0]).toBe(expected);
    expect(plain[0]).toBe(expected??false);
  }
});
function options(...args:string[]){
  const matches=new Matches([]);
  args.forEach((arg,i)=>{
    if(arg==="-O")matches.opt_positions("O").push(i);
    else matches.opt_strs_pos("C").push(i,arg);
  });
  const opts=build_session_options(new EarlyDiagCtxt(),matches,true);
  const sess=new Session({input:CompilerInput.File("main.rs")},opts);
  return {level:opts.optimize,debug:opts.debug_assertions,check:overflow_checks(sess),ub:ub_checks(sess),
    unstable:unstable_options(sess),contract:contract_checks(sess)};
}
test("the last -O or -C opt-level wins, explicit overflow checks take precedence",()=>{
  expect(options()).toEqual({level:OptLevel.No,debug:true,check:true,ub:true,unstable:false,contract:false});
  expect(options("opt-level=0","-O")).toMatchObject({level:OptLevel.Aggressive,debug:false,check:false,ub:false});
  expect(options("-O","opt-level=0")).toMatchObject({level:OptLevel.No,debug:true,check:true});
  expect(options("opt-level=z","debug-assertions")).toMatchObject({level:OptLevel.SizeMin,check:true});
  expect(options("opt-level=s","overflow-checks=y")).toMatchObject({level:OptLevel.Size,check:true,debug:false});
  expect(options("overflow-checks","debug-assertions=y","overflow-checks=off")).toMatchObject({check:false,ub:true});
  expect(()=>options("overflow-checks=1")).toThrow("incorrect value");
  expect(()=>options("opt-level=7")).toThrow("optimization level");
});

const entry=join(import.meta.dir,"../rustc.ts");
const src="fn main(){let mut x=127i8; x+=1; println!(\"{x}\");}";
const compile=(args:string[])=>Bun.spawnSync({cmd:[process.execPath,entry,...args],stdin:Buffer.from(src)});
test("the CLI passes optimization and overflow options to the actual MIR builder",()=>{
  const mir=(...args:string[])=>{
    const p=compile(["-","--emit=mir=-",...args]);
    if(p.exitCode!==0)throw Error(p.stderr.toString());
    return p.stdout.toString();
  };
  expect(mir()).toContain("AddWithOverflow");
  expect(mir("-O")).toContain("Add(copy");
  expect(mir("-Copt-level=0","-O")).not.toContain("AddWithOverflow");
  expect(mir("-O","-C","opt-level=0")).toContain("AddWithOverflow");
  expect(mir("-O","-Coverflow-checks")).toContain("AddWithOverflow");
  expect(mir("-Coverflow-checks=no")).not.toContain("AddWithOverflow");
  expect(compile(["--print=cfg","-O","-Cdebug-assertions=yes"]).stdout.toString()).toContain("debug_assertions");
  expect(compile(["--print=cfg","-Cdebug-assertions=off"]).stdout.toString()).not.toContain("debug_assertions");
  expect(compile(["-","-Coverflow-checks=invalid","--emit=mir=-"]).exitCode).not.toBe(0);
},20000);
test.skipIf(!Bun.which("clang") && !Bun.which("clang-19"))("checked and wrapping target executables",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-overflow-"));
  try{
    const binary=join(dir,"checked");
    for(const checked of [false,true]){
      const p=compile(["-","-O","-Coverflow-checks="+(checked?"on":"off"),"-o",binary]);
      if(p.exitCode!==0)throw Error(p.stderr.toString());
      const result=Bun.spawnSync([binary]);
      expect(result.exitCode).toBe(checked?101:0);
      expect(result.stdout.toString()).toBe(checked?"":"-128\n");
      if(checked)expect(result.stderr.toString()).toContain("attempt to add with overflow\n");
      else expect(result.stderr.toString()).toBe("");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},20000);
