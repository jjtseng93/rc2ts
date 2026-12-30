import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,realpathSync,rmSync,existsSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve,relative,dirname} from "node:path";
import {derivedReports} from "../src/diagnostic-reports";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {sourceOptions} from "../src/source-options";
import {translate} from "../src/translate";
import {deriveRegistration} from "./derivation";
import {auditProbe,buildProbe} from "./native-audit";

const root=realpathSync(resolve(import.meta.dir,"../compiler")),original=join(dirname(root),"output");
const file=join(root,"rustc_mir_transform/src/diagnostics.rs"),src=readFileSync(file,"utf8");
const options=sourceOptions(["--compiler-targets"]),q=JSON.stringify;
const paths=async(out:string)=>(await Bun.file(join(out,"tsconfig.json")).json())
  .compilerOptions.paths as Record<string,string[]>;

test("checked diagnostic derive and mixed impls execute across generated modules",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-diagnostic-derive-"));
  try{
    const sys=join(dir,"library"),dep=join(dir,"tracing-0.1.0");
    for(const name of ["core","std"])await Bun.write(join(sys,name,"Cargo.toml"),
      '[package]\nname="'+name+'"\nversion="1.0.0"\nedition="2021"\n'+
      (name==="std"?'[dependencies]\ncore={path="../core"}\n':""));
    await Bun.write(join(sys,"std/src/lib.rs"),"pub use core::fmt;");
    await Bun.write(join(sys,"core/src/lib.rs"),"pub mod fmt;");
    await Bun.write(join(sys,"core/src/fmt.rs"),"pub trait Debug { fn fmt(&self,f:&mut Formatter<'_>)->Result; }");
    await Bun.write(join(dep,"Cargo.toml"),'[package]\nname="tracing"\nversion="0.1.0"\nedition="2021"\n');
    await Bun.write(join(dep,"src/lib.rs"),"mod macros;");
    await Bun.write(join(dep,"src/macros.rs"),`#[macro_export] macro_rules! debug {
      ($($t:tt)*) => { $crate::event!(target: module_path!(), $crate::Level::DEBUG, $($t)*) };
    }`);
    const previous=await paths(original);
    for(const arch of ["arm64","x64"]){
      const out=join(dir,arch),providers=new Map<string,string>();
      const index=moduleIndex(root,out,hostCfg(arch,"linux"),await deriveRegistration(dir),sys,[dep],undefined,undefined,undefined,options.targets);
      const target=index.target(file),api=target.replace(/\.ts$/,".api.ts"),derive=target.replace(/\.ts$/,".derive.ts");
      const r=index.resolver(file,target,dep=>{
        const path=join(original,relative(out,index.target(dep)));
        if(!existsSync(path))return;
        const code=readFileSync(path,"utf8");
        providers.set(dep,code);
        return code;
      },true);
      const ts=translate(src,target,r);
      expect(similarity(src,ts)).toBeGreaterThanOrEqual(.60);
      expect(ts).toContain("self.assert_kind.to_string()");
      await Bun.write(target,ts);
      await index.writePaths(new Map([[file,ts],...providers]));
      const methods=readFileSync(derive,"utf8");
      expect(methods.match(/(?:add_to_diag|into_diag)</g)?.length).toEqual(24);
      const global:Record<string,string[]>={};
      for(const [k,v] of Object.entries(previous))global[k]=v.map(path=>resolve(original,path));
      for(const [k,v] of Object.entries(await paths(out)))global[k]=v.map((path,i)=>{
        const local=resolve(out,path);
        return existsSync(local)?local:resolve(original,previous[k]?.[i]??path);
      });
      const config=join(dir,"tsconfig.json"),main=join(dir,"main.ts");
      await Bun.write(config,JSON.stringify({compilerOptions:{paths:global}}));
      await Bun.write(main,[
        'import * as m from '+q(target.slice(0,-3))+';',
        'import * as api from '+q(api.slice(0,-3))+';',
        'import {Location} from "@rc2ts/host";',
        program
      ].join("\n"));
      for(const entry of [target,api,derive]){
        const audit=auditProbe(dir,entry,config);
        expect(audit.causes,audit.log).toBe(0);
      }
      const {probe,causes,log}=buildProbe(dir,main,config);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,"--tsconfig-override="+config,main],[probe]]){
        const run=Bun.spawnSync(cmd,{cwd:dir});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString()).toBe("ok\n");
      }
      const emit=(text:string)=>derivedReports(rustTokens(text,true),r.recordIndex!);
      const renamed=emit(src.replaceAll("AssertLint","EmittedLint").replaceAll("assert_kind","assertion"));
      expect(renamed).toContain("function EmittedLint_into_diag");
      expect(renamed).toContain("self.assertion.to_string()");
      for(const [before,after] of [
        ["{$caller}","{$absent}"],["E0793","E0000"],["pub align: u64","pub align: f64"],
        ["code = \"{sugg}\"","code = \"{absent}\""],["self.lit.shrink_to_hi()","self.lit.shrink_to_lo()"],
        ["diag.subdiagnostic(reason);",""],["self.assert_kind.to_string()","self.span.to_string()"],
        ["ARITHMETIC_OVERFLOW,","UNCONDITIONAL_PANIC,"],["pub ty: Ty<'tcx>","pub ty: Ty<'b>"],
        ["use rustc_span::{Ident, Span, Symbol}","use rustc_middle::{Ident, Span, Symbol}"],
        ["#[primary_span]\n    pub attr_span: Span","#[primary_span]\n    pub attr_span: Vec<Symbol>"],
        ["#[primary_span]\n    pub attr_span","#[primary_span] #[primary_span]\n    pub attr_span"],
        ["#[diag(\"function cannot return","#[diag(\"{$not_a_field} cannot return"]
      ]){
        expect(src).toContain(before);
        expect(()=>emit(src.replace(before,after))).toThrow();
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

const program=`
const at=Location.caller("borrow.rs",42,7),level={} as api.Level,dcx={} as api.DiagCtxtHandle<"diag">;
function check(x:boolean,caseName:string){if(!x)throw Error(caseName);}
class Site{
    constructor(readonly start:number,readonly end:number,readonly generated:boolean){}
    lo(){return this.start;} hi(){return this.end;} is_empty(){return this.start===this.end;}
    ctxt(){return {outer_expn_data(){return {call_site:range(0,100)};}};}
    in_derive_expansion(){return this.generated;}
    overlaps_or_adjacent(other:api.Span){return this.start<=other.hi()&&other.lo()<=this.end;}
    overlaps(other:api.Span){return this.start<other.hi()&&other.lo()<this.end;}
    shrink_to_lo(){return range(this.start,this.start);} shrink_to_hi(){return range(this.end,this.end);}
}
function range(lo:number,hi:number,generated=false):api.Span{return new Site(lo,hi,generated) as Site & api.Span;}
const a=range(1,5),b=range(7,9),c=range(13,14);
class Label{constructor(readonly raw:string){} to_string(){return this.raw;} to_ident_string(){return "r#"+this.raw;}}
const name=new Label("raw") as Label & api.Symbol,ident=new Label("path::name") as Label & api.Ident;
const d=m;
class RequestedPass implements m.UnknownPassName<"spec">{constructor(readonly name:string){}}
const recur=d.UnconditionalRecursion_into_diag({span:a,call_sites:[b,c]},dcx,level,at);
check(recur.dcx===dcx&&recur.diag!.level===level&&recur.diag!.emitted_at.to_string()==="borrow.rs:42:7","caller");
check(recur.diag!.span.span_labels[2][0]===c&&recur.diag!.span.primary_spans.length===0,"label order");
const inline=d.InvalidForceInline_into_diag({attr_span:a,callee_span:b,callee:"f",reason:"incompatible"},dcx,level,at).diag!;
check(inline.span.primary_spans[0]===a&&inline.args.get("reason")==="incompatible","inline argument");
for(const method_call of [null,c]){
    const x=d.ConstMutate_into_diag({tag:m.ConstMutate.MutBorrow,method_call,konst:b},dcx,level,at).diag!;
    check(x.children.length===(method_call===null?3:4),"optional span");
}
check(d.ConstMutate_into_diag({tag:m.ConstMutate.Modify,konst:b},dcx,level,at).diag!.children.length===2,"enum");
for(const align of [1n,8n,4294967296n]){
    const x=d.UnalignedPackedRef_into_diag({span:a,ty_descr:"trait",align},dcx,level,at).diag!;
    const t=api.format_diag_message(x.children[0].messages[0][0],x.args);
    check(Number(x.code)===793&&x.span.primary_spans[0]===a&&t.includes("at most")===(align!==1n),"code and plural");
    check(align>2147483647n?x.args.get("align")===String(align):x.args.get("align")===Number(align),"i32 boundary");
}
const passes=["a","b","c"];
for(const [n,t] of ["","\x60a\x60","\x60a\x60 and \x60b\x60","\x60a\x60, \x60b\x60, and \x60c\x60"].entries()){
    const valid_passes=new api.DiagSymbolList(passes.slice(0,n));
    const x=d.ValidPassNames_into_diag({valid_passes},dcx,level,at).diag!;
    check(x.args.get("valid_passes")===t&&valid_passes._0.length===n,"list separator");
}
check(d.UnknownPassName_into_diag(new RequestedPass("old"),dcx,level,at).diag!.args.get("name")==="old","borrowed string");
check(d.ConstNIsZero_into_diag({const_param_name:name,const_param_span:a},dcx,level,at).diag!.args.get("const_param_name")==="r#raw","identifier");
check(d.AsmUnwindCall_into_diag({span:b},dcx,level,at).diag!.span.span_labels[0][0]===b,"asm");
for(const foreign of [true,false]){
    const x=d.FfiUnwindCall_into_diag({span:b,foreign},dcx,level,at).diag!;
    const t=api.format_diag_message(x.messages[0][0],x.args);
    check(t===(foreign?"call to foreign function with FFI-unwind ABI":"call to function pointer with FFI-unwind ABI"),"boolean selector");
}
function suggestions(x:api.Diag<"diag">){
    const result=x.diag!.suggestions;
    if(result.tag!=="Enabled")throw Error("enabled suggestions");
    return result.data;
}
const cast=d.FnItemRef_into_diag({span:a,sugg:"fn() as usize",ident},dcx,level,at);
check(cast.diag!.args.get("ident")==="path::name"&&!cast.diag!.args.has("sugg"),"argument filtering");
check(suggestions(cast)[0].substitutions[0].parts[0].snippet==="fn() as usize","single suggestion");
check(!suggestions(d.FnItemRef_into_diag({span:range(1,3,true),sugg:"fn",ident},dcx,level,at)).length,"derive overlap");
const ty={into_diag_arg(path:{long_ty_path:string|null}){path.long_ty_path="types.txt";return "Never";}} as api.Ty<"arena">;
const bottom=d.UnreachableDueToUninhabited_into_diag({expr:b,orig:c,ty,descr:"branch"},dcx,level,at).diag!;
check(bottom.long_ty_path==="types.txt"&&bottom.args.get("ty")==="Never","type path");
check(d.UnusedCaptureMaybeCaptureRef_into_diag({name},dcx,level,at).diag!.children.length===1,"help");
const typo={code:"Some",item_name:name,kind:"variant",span:c};
const assigned=d.UnusedVarAssignedOnly_into_diag({name,typo},dcx,level,at);
check(suggestions(assigned)[0].style==="ShowAlways"&&assigned.diag!.args.size===1,"nested formatting");
const overwrite={assigned_span:a,overwrite_span:b,name};
const suggestion={pre:"&",ty_span:null,ty_ref_span:a,pre_lhs_span:b,rhs_borrow_span:c};
const x=d.UnusedAssign_into_diag({name,overwrite,suggestion,help:true},dcx,level,at);
check(x.diag!.span.span_labels[1][1]==="\x60raw\x60 is overwritten here before the previous value is used","Display label");
check(suggestions(x)[0].substitutions[0].parts.length===3&&x.diag!.children.length===1,"multipart");
const z=d.UnusedAssign_into_diag({name,overwrite:null,suggestion:null,help:false},dcx,level,at);
check(!z.diag!.children.length&&!suggestions(z).length,"conditional help");
check(d.UnusedAssignPassed_into_diag({name},dcx,level,at).diag!.children.length===1,"passed");
const prefixed=d.UnusedVariable_into_diag({name,string_interp:[{lit:a}],sugg:{tag:m.UnusedVariableSugg.TryPrefix,spans:[b,b],name,typo}},dcx,level,at);
const s=suggestions(prefixed),parts=s[0].substitutions[0].parts;
const end=parts[1].span;
check(s.length===3&&parts[0].snippet==="format!("&&parts[1].snippet===")"&&end instanceof Site&&end.lo()===a.hi(),"interpolation");
check(s[2].substitutions[0].parts.length===1&&s[2].substitutions[0].parts[0].snippet==="_raw","deduplication");
const no=d.UnusedVariable_into_diag({name,string_interp:[],sugg:{tag:m.UnusedVariableSugg.NoSugg,span:b,name}},dcx,level,at);
check(no.diag!.children[0].span.primary_spans[0]===b,"spanned help");
const ignore=d.UnusedVariable_into_diag({name,string_interp:[],sugg:{tag:m.UnusedVariableSugg.TryIgnore,shorthands:[a],non_shorthands:[c],name:"field"}},dcx,level,at);
check(suggestions(ignore)[0].substitutions[0].parts[0].snippet==="field: _","capture");
const fail=d.ForceInlineFailure_into_diag({caller_span:a,callee_span:b,attr_span:c,call_span:a,callee:"outer",caller:"main",reason:"cost",justification:{sym:name,callee:"inner"}},dcx,level,at).diag!;
check(fail.args.get("callee")==="outer"&&fail.children[1].messages[0][0]==="\x60inner\x60 is required to be inlined to: r#raw","subdiagnostic scope");
check(fail.span.span_labels.length===1&&fail.span.primary_spans[0]===a,"span replacement");
check(d.MutOfRestrictedField_into_diag({name,mut_span:a,restriction_span:b,restriction_path:"mod"},dcx,level,at).diag!.span.primary_spans[0]===a,"mut");
check(d.ConstructionOfTyWithMutRestrictedField_into_diag({name,construction_span:b,restriction_span:c,restriction_path:"mod",descr:"struct"},dcx,level,at).diag!.args.get("descr")==="struct","construct");
const def_id={} as api.DefId;
const tcx={def_path_str(id:api.DefId){if(id!==def_id)throw Error("DefId");return "a::b";}} as api.TyCtxt<"a">;
const hold=m.MustNotSuspend_into_diag({tcx,yield_sp:a,reason:{span:b,reason:name},src_sp:c,pre:"ref ",def_id,post:"!"},dcx,level,at).diag!;
check(hold.children.length===2&&hold.children[0].messages[0][0]==="r#raw"&&hold.args.get("def_path")==="a::b","def path");
const assert_kind=new Label("overflow") as Label & api.AssertKind<api.Debug>;
for(const lint_kind of [m.AssertLintKind.ArithmeticOverflow,m.AssertLintKind.UnconditionalPanic]){
    const arithmetic=lint_kind===m.AssertLintKind.ArithmeticOverflow;
    const y=m.AssertLint_into_diag({assert_kind,lint_kind,span:a},dcx,level,at).diag!;
    check(m.AssertLintKind_lint(lint_kind)===(arithmetic?api.ARITHMETIC_OVERFLOW:api.UNCONDITIONAL_PANIC),"static lint identity");
    check(api.format_diag_message(y.messages[0][0],y.args)===(arithmetic?"this arithmetic operation will overflow":"this operation will panic at runtime")&&y.span.span_labels[0][1]==="overflow","assertion");
}
console.log("ok");`;
