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
