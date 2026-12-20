import {BTreeMap} from "../src/compat";
import {Cc,LinkerFlavor,Lld} from "../output/rustc_target/src/spec/mod.Target";

const args=BTreeMap.new<LinkerFlavor,string[]>();
args.entry(LinkerFlavor.Bpf).or_default().extend(["後"]);
args.entry(LinkerFlavor.Gnu(Cc.Yes,Lld.No)).or_default().extend(["-m64"]);
args.entry(LinkerFlavor.Gnu(Cc.Yes,Lld.Yes)).or_default().extend(["前"]);
args.entry(LinkerFlavor.Gnu(Cc.Yes,Lld.No)).or_default().extend(["檔案📄"]);
const found=args.get(LinkerFlavor.Gnu(Cc.Yes,Lld.No));
if(args.size!==3||!Bun.deepEquals(found,["-m64","檔案📄"]))
  throw Error("payload equality");
const values=[...args.values()];
if(!Bun.deepEquals(values,[["前"],["-m64","檔案📄"],["後"]]))throw Error("enum order");

const names=BTreeMap.new<string,number>();
names.set("🦀",4).set("中文",2).set("a",1).set("\uE000",3);
if([...names.values()].join("")!=="1234")throw Error("UTF-8 order");
console.log(found,[...names.keys()].join(" "));

import {target as linux} from "../output/rustc_target/src/spec/targets/x86_64_unknown_linux_gnu";
import {target as windows} from "../output/rustc_target/src/spec/targets/x86_64_pc_windows_gnu";
import {opts as uwp} from "../output/rustc_target/src/spec/base/windows_uwp_msvc";
const platform=linux().options;
platform.add_pre_link_args(LinkerFlavor.Gnu(Cc.Yes,Lld.No),["測試🧪"]);
const twin=platform.pre_link_args.get(LinkerFlavor.Gnu(Cc.Yes,Lld.Yes));
const gnu=windows().options.pre_link_args.get(LinkerFlavor.Gnu(Cc.Yes,Lld.No));
const msvc=uwp().pre_link_args.get(LinkerFlavor.Msvc(Lld.Yes));
if(!Bun.deepEquals(twin,["-m64","測試🧪"])||
    !Bun.deepEquals(gnu,["-fno-use-linker-plugin","-Wl,--dynamicbase","-Wl,--disable-auto-image-base","-m64","-Wl,--high-entropy-va"])||
    !Bun.deepEquals(msvc,["/NOLOGO","/APPCONTAINER","mincore.lib"]))
  throw Error("translated table calls");
// Map.get can also return undefined. Check the actual vector before
// calling join so Native AOT can recognize the receiver without a copy.
if(!Array.isArray(twin)||twin.join(" ")!=="-m64 測試🧪"||
   !Array.isArray(msvc)||msvc.join(" ")!=="/NOLOGO /APPCONTAINER mincore.lib")
  throw Error("ordered linker arguments");
console.log(twin,gnu,msvc);
