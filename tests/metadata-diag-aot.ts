import {MultipleCandidates,InvalidMetadataFiles,CannotFindCrate} from "../output/rustc_metadata/src/diagnostics";
import {PathBuf,env,type Span,type DiagCtxtHandle,type Level,type TargetTuple} from "../output/rustc_metadata/src/diagnostics.imports";
import {CrateFlavor} from "../output/rustc_metadata/src/locator.CrateFlavor.enum";
import {format_diag_message} from "../output/rustc_errors/src/formatting";
import {Location} from "../src/host-api";
const dcx={} as DiagCtxtHandle,level={} as Level,at=Location.caller("中繼資料🐦.rs",2,7);
const span={lo:3,hi:9} as Span,zero={lo:0,hi:0} as Span;
const path=PathBuf.from("🦀.json");
const builtin={kind:"TargetTuple",tuple:"aarch64-linux-android"} as TargetTuple;
const custom={kind:"TargetJson",tuple:"架構🦀",contents:"{}",path_for_rustdoc:path} as TargetTuple;

export function run(){
    const files=[PathBuf.from("檔案🦀"),PathBuf.from(new Uint8Array([47,255]))];
    const kinds=[CrateFlavor.Rlib,CrateFlavor.Rmeta,CrateFlavor.Dylib,CrateFlavor.SDylib];
    const labels=["rlib","rmeta","dylib","sdylib"];
    for(let i=0;i<kinds.length;i++){
        const data=new MultipleCandidates(span,kinds[i],"庫🐦",files).into_diag(dcx,level,at).diag!;
        if(Number(data.code)!==464||data.args.get("flavor")!==labels[i]||data.args.get("crate_name")!=="庫🐦")throw Error("candidate kind");
        if(data.children[0].messages[0][0]!=="candidate #1: 檔案🦀"||data.children[1].messages[0][0]!=="candidate #2: /�")throw Error("candidate path order");
    }
    const data=new InvalidMetadataFiles(span,"crate","!",["error one","第二個🐦"]).into_diag(dcx,level,at).diag!;
    if(Number(data.code)!==786||data.children[1].messages[0][0]!=="第二個🐦")throw Error("metadata rejection");
    const raw=format_diag_message(data.messages[0][0],data.args);
    if(raw!=="found invalid metadata files for crate `crate`!")throw Error(raw);
    const fromDev=env.CFG_RELEASE_CHANNEL==="dev";
    const core=missing("core",true,false,true,false,custom,zero);
    if(core.args.get("locator_triple")!=="架構🦀"||core.children.length!==(fromDev?3:2))throw Error("core");
    const ui=missing("std",true,true,false,true,builtin,span);
    if(ui.children.length!==3||ui.args.get("locator_triple")!=="aarch64-linux-android")throw Error("ui");
    if(missing("std",false,false,false,false,builtin,zero).children.length!==2||
        missing("std",false,false,false,false,builtin,span).children.length!==1||
        missing("prof",false,false,false,false,builtin,span).children.length!==1||
        missing("rustc_foo",false,false,false,false,builtin,span).children.length!==1)throw Error("crate branches");
    const other=missing("other",false,false,false,false,builtin,span);
    if(Number(other.code)!==463||other.span.span_labels.length!==1||other.span.span_labels[0][0]!==span)throw Error("missing");
    return other.children.length;
}
function missing(name:string,core:boolean,ui:boolean,tier3:boolean,nightly:boolean,target:TargetTuple,sp:Span){
    return new CannotFindCrate(sp,name,"",core,"範例",nightly,"prof",target,ui,tier3).into_diag(dcx,level,at).diag!;
}
if(import.meta.main)console.log(run());
