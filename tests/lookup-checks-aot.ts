import {check_crate} from "../output/rustc_resolve/src/late/weak_lang_items";
import type {Diagnostics,Diagnostic} from "../output/rustc_resolve/src/late/@weak_lang_items";
import {LangItem as L,LanguageItems} from "../output/rustc_attr_ir/src/lang_items";
import {TyCtxt} from "../output/rustc_middle/src/middle/lang_items";
import {CrateType as C} from "../output/rustc_structures/src/crate_type.CrateType.enum";
import {PanicStrategy as P} from "../output/rustc_target/src/spec";

// The external diagnostic context supplies the configured runtime templates.
// A change to any upstream message invalidates the corresponding literal type.
const diagnostics:Diagnostics={
  MissingLangItem:{
    kind: "MissingLangItem",
    diag: "lang item required, but not found: `{$name}`",
    note: "this can occur when a binary crate with `#![no_std]` is compiled for a target where `{$name}` is defined in the standard library",
    help: "you may be able to compile for a target that doesn't need `{$name}`, specify a target with `--target` or in `.cargo/config`"
  },
  MissingPanicHandler:{
    kind: "MissingPanicHandler",
    diag: "`#[panic_handler]` function required, but not found"
  },
  PanicUnwindWithoutStd:{
    kind: "PanicUnwindWithoutStd",
    diag: "unwinding panics are not supported without std",
    help: "using nightly cargo, use -Zbuild-std with panic=\"abort\" to avoid unwinding",
    note: "since the core library is usually precompiled with panic=\"unwind\", rebuilding your crate with panic=\"abort\" may not be enough to fix the problem"
  },
};
const items=LanguageItems.new(),reports:string[]=[];
const sess={strategy:P.Unwind,panic_strategy(){return this.strategy;}};
const errors={
  emit_fatal():never{throw Error("unexpected fatal diagnostic");},
  emit_err(event:Diagnostic){
    const template=event.template;
    const name="name" in event?event.name:"";
    reports.push(template.diag.replaceAll("{$name}",name));
    if("help" in template){
      const help=template.help.replaceAll("{$name}",name),note=template.note.replaceAll("{$name}",name);
      if(template.kind==="MissingLangItem")reports.push(note,help);
      else reports.push(help,note);
    }
  }
};
class Driver extends TyCtxt<unknown>{
  readonly diagnostics=diagnostics;
  kinds=[C.Rlib];
  visited:number[]=[];
  crate_types(){return this.kinds;}
  crates(){return [0,1];}
  missing_lang_items(n:number){
    this.visited.push(n);
    return n===0?[L.Fn,L.EhPersonality]:[L.PanicImpl,L.EhPersonality,L.PanicImpl];
  }
  dcx(){return errors;}
}
const tcx=new Driver({sess,lang_items(){return items;},dcx(){return errors;}});
items.set(L.Fn,{index:7,krate:2});
items.missing.push(L.Fn,L.Sized);
check_crate(tcx,items);
if(tcx.visited.length||reports.length||items.missing.join()!==[L.Sized,L.EhPersonality].join())throw Error("rlib");
for(const kind of [C.Dylib,C.ProcMacro,C.Cdylib,C.Executable,C.StaticLib,C.Sdylib]){
  tcx.kinds=[C.Rlib,kind];
  tcx.visited.length=0;
  check_crate(tcx,items);
  const a=diagnostics.PanicUnwindWithoutStd;
  if(tcx.visited.join()!=="0,1"||reports.join()!==[diagnostics.MissingPanicHandler.diag,a.diag,a.help,a.note].join())
    throw Error("unwind messages "+reports.join());
  reports.length=0;
}
sess.strategy=P.Abort;
check_crate(tcx,items);
if(reports.join()!==diagnostics.MissingPanicHandler.diag)throw Error("abort");
reports.length=0;
sess.strategy=P.ImmediateAbort;
check_crate(tcx,items);
if(reports.length)throw Error("immediate abort");
items.set(L.EhPersonality,{index:1,krate:2});
items.set(L.PanicImpl,{index:2,krate:2});
sess.strategy=P.Unwind;
check_crate(tcx,items);
if(reports.length||items.missing.join()!==String(L.Sized))throw Error("resolved");
