import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {join,resolve} from "node:path";
import {tmpdir} from "node:os";
import {auditProbe,buildProbe} from "./native-audit";

// Input values for an x86_64 Linux target. The calls below exercise the
// translated Rust checks, including the borrowed map and ABI conversions.
function fixture(out:string){
  return `import {implTarget} from "${out}/rustc_target/src/spec/consistency";
import type {Target,TargetOptions} from "${out}/rustc_target/src/spec/@consistency";
import {TargetKind} from "enum:rustc_target::spec::TargetKind";
import {Arch,Os,LinkerFlavor,Cc,Lld,LinkArgs,LinkOutputKind,LinkSelfContainedDefault,RelocModel,Env,CfgAbi,LlvmAbi,RustcAbi,StdCrate} from "rustc_target/spec/@Target";
import {Integer,Endian} from "rustc_abi/@records.Target";
const links=()=>LinkArgs.new<LinkerFlavor,string[]>();
const objects=()=>LinkArgs.new<LinkOutputKind,string[]>();
class LinkMode{
    constructor(readonly mode:LinkSelfContainedDefault){}
    is_disabled(){return this.mode===LinkSelfContainedDefault.False;}
}
const options:TargetOptions={
    vendor:"unknown",os:Os.Linux,env:Env.Gnu,is_like_darwin:false,is_like_solaris:false,
    is_like_windows:false,is_like_gpu:false,is_like_wasm:false,is_like_msvc:false,
    c_int:Integer.I32,linker_flavor:LinkerFlavor.Gnu(Cc.Yes,Lld.No),endian:Endian.Little,
    pre_link_args:links(),late_link_args:links(),late_link_args_dynamic:links(),late_link_args_static:links(),post_link_args:links(),
    link_self_contained:new LinkMode(LinkSelfContainedDefault.False),
    pre_link_objects_self_contained:objects(),post_link_objects_self_contained:objects(),
    dynamic_linking:true,only_cdylib:false,crt_static_allows_dylibs:false,relocation_model:RelocModel.Pic,
    position_independent_executables:true,static_position_independent_executables:false,executables:true,
    crt_static_default:false,crt_static_respected:false,cfg_abi:CfgAbi.Unspecified,llvm_abiname:LlvmAbi.Unspecified,
    llvm_floatabi:null,rustc_abi:null,need_explicit_cpu:false,requires_consistent_cpu:false,features:"+sse2",
};
const support={
    supported:[StdCrate.Core,StdCrate.Alloc,StdCrate.Std],
    default:[StdCrate.Core,StdCrate.Alloc],
    is_std_supported(){const x=this.supported;return x.length===3&&x[0]===StdCrate.Core&&x[1]===StdCrate.Alloc&&x[2]===StdCrate.Std;},
};
class LinuxTarget implements Target{
    arch=Arch.X86_64;
    llvm_target="x86_64-unknown-linux-gnu";
    metadata={standard_library_support:support,std:true};
    deref(){return options;}
    can_use_os_unknown(){
        return this.llvm_target==="wasm32-unknown-unknown"||this.llvm_target==="wasm64-unknown-unknown"||
            options.env===Env.Sgx&&options.vendor==="fortanix";
    }
    abi_required_features(){
        if(options.rustc_abi===RustcAbi.Softfloat)return {required:["soft-float"],incompatible:["sse"]};
        return {required:["x87","sse2"],incompatible:["soft-float"]};
    }
    check=implTarget.check_consistency;
}
const target=new LinuxTarget();
`;
}
const initial=`options.pre_link_args.insert(LinkerFlavor.Gnu(Cc.Yes,Lld.No),["-Os"]);
options.pre_link_args.insert(LinkerFlavor.Gnu(Cc.Yes,Lld.Yes),["-Os"]);
`;
const report=`function report(kind=TargetKind.Builtin){
    const r=target.check(kind);
    console.log(r.ok?"ok":r.error);
}
report();
options.c_int=Integer.I64;report();
options.c_int=Integer.I16;report();
options.cfg_abi=CfgAbi.Other("自定義");report(TargetKind.Json);report();
options.rustc_abi=RustcAbi.X86Sse2;report(TargetKind.Json);
options.cfg_abi=CfgAbi.Unspecified;options.rustc_abi=null;
options.features="+sse2,-sse2";report();
options.features="-sse2";report();
options.features="+soft-float";report();
options.features="";support.default=[StdCrate.Alloc];report();
support.default=[StdCrate.Core];report();
`;
const extra=`
for(const lld of [Lld.Yes,Lld.No]){
    options.pre_link_args.insert(LinkerFlavor.Gnu(Cc.Yes,lld),["-Wl,界","-Wl,🦀"]);
    options.pre_link_args.insert(LinkerFlavor.Gnu(Cc.No,lld),["界","🦀"]);
}
report();
options.pre_link_args.insert(LinkerFlavor.Gnu(Cc.No,Lld.No),["界"]);report();
options.pre_link_args.insert(LinkerFlavor.Gnu(Cc.No,Lld.No),["界","🦀"]);report();
options.pre_link_args.remove(LinkerFlavor.Gnu(Cc.Yes,Lld.Yes));report();
options.pre_link_args.insert(LinkerFlavor.Gnu(Cc.Yes,Lld.Yes),[]);report();
options.pre_link_args.clear();report();
`;
const expected=[
 "ok","`c_int` must be 16 or 32 bits wide, not 64","ok","ok",
 "`CfgAbi::Other` is only meant for JSON targets",
 "invalid x86-64 Rust-specific ABI and `cfg(target_abi)` combination:",
 "Rust-specific ABI: Some(X86Sse2)","cfg(target_abi): 自定義",
 "target feature `sse2` is both enabled and disabled",
 "target feature `sse2` is required by the ABI but gets disabled in target spec",
 "target feature `soft-float` is incompatible with the ABI but gets enabled in target spec",
 "Invalid combination of supported standard library crates","ok",
];
const addition=["ok"," link args for cc and non-cc versions of flavors are not consistent","ok",
  "link args for lld and non-lld versions of flavors are not consistent","linker flavor args must not be empty","ok"];

test("target consistency checks validate empty and populated linker arguments, Unicode and ABI constraints",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-target-consistency-"));
  try{
    const out=resolve(import.meta.dir,"../output"),cfg=join(out,"tsconfig.json");
    const sample=fixture(out),entry=join(dir,"main.ts");
    expect(auditProbe(dir,join(out,"rustc_target/src/spec/consistency.ts"),cfg).causes).toBe(0);
    for(const [source,lines] of [
      [sample+report,expected],
      [sample+initial+report,expected],
      [sample+initial+report+extra,expected.concat(addition)],
    ] as const){
      await Bun.write(entry,source);
      const {probe,causes,log}=buildProbe(dir,entry,cfg);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,"--tsconfig-override="+cfg,entry],[probe]]){
        const r=Bun.spawnSync(cmd,{cwd:dir});
        expect(r.exitCode,r.stderr.toString()).toBe(0);
        expect(r.stdout.toString().trimEnd().split("\n")).toEqual(lines);
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},90000);
