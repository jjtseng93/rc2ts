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
const file=join(root,"rustc_mir_build/src/diagnostics.rs"),src=readFileSync(file,"utf8");
const options=sourceOptions(["--compiler-targets"]),q=JSON.stringify;
const paths=async(out:string)=>(await Bun.file(join(out,"tsconfig.json")).json())
  .compilerOptions.paths as Record<string,string[]>;

test("derived pattern diagnostics call verified type, source map and witness providers",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-diagnostic-patterns-"));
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
      expect(ts).toContain("self.ty.peel_refs()");
      await Bun.write(target,ts);
      await index.writePaths(new Map([[file,ts],...providers]));
      const methods=readFileSync(derive,"utf8");
      expect(methods.match(/(?:add_to_diag|into_diag)</g)?.length).toEqual(96);
      expect(methods.match(/^export function \w+_fmt\(/gm)?.length).toEqual(2);
      const extra=index.target(join(root,"rustc_pattern_analysis/src/diagnostics.rs")).replace(/\.ts$/,".derive.ts");
      expect(readFileSync(extra,"utf8")).toContain("export function Uncovered_add_to_diag");
      const global:Record<string,string[]>={};
      for(const [k,v] of Object.entries(previous))global[k]=v.map(path=>resolve(original,path));
      for(const [k,v] of Object.entries(await paths(out)))global[k]=v.map((path,i)=>{
        const local=resolve(out,path);
        return existsSync(local)?local:resolve(original,previous[k]?.[i]??path);
      });
      // A reexport and the underlying declaration must keep the same
      // identity when the two generated trees overlap.
      for(const paths of Object.values(global))for(const [i,path] of paths.entries()){
        if(!path.endsWith(".types.d.ts")||!path.startsWith(out+"/"))continue;
        const prior=join(original,relative(out,path));
        if(!existsSync(prior))continue;
        const declarations=readFileSync(prior,"utf8").split("\n");
        const current=readFileSync(path,"utf8").split("\n");
        if(current.every(line=>!line.trim()||declarations.includes(line)))paths[i]=prior;
      }
      expect(global["rustc_span::Span"]).toEqual(global["type:rustc_span::span_encoding::Span"]);
      const config=join(dir,"tsconfig.json"),main=join(dir,"main.ts");
      await Bun.write(config,JSON.stringify({compilerOptions:{paths:global}}));
      await Bun.write(main,[
        'import * as m from '+q(target.slice(0,-3))+';',
        'import * as api from '+q(api.slice(0,-3))+';',
        'import {Location} from "@rc2ts/host";',
        program
      ].join("\n"));
      for(const entry of [target,api,derive,extra]){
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
      const renamed=emit(src.replaceAll("NonExhaustivePatternsTypeNotEmpty","IncompletePattern"));
      expect(renamed).toContain("function IncompletePattern_into_diag");
      for(const [before,after] of [
        ["self.ty.kind()","peeled_ty.kind()"],["self.cx.module","self.cx.typing_env"],
        ["self.body_span.shrink_to_hi()","self.body_span.shrink_to_lo()"],["E0004","E0000"],
        ["Subdiagnostic, Debug","Subdiagnostic, Clone"],["{start_of_line_suggestion}","{absent}"],
        ["ty::Adt(def, _)","ty::Ref(def, _)"],["def.did()","def.missing()"]
      ]){
        expect(src).toContain(before);
        expect(()=>emit(src.replace(before,after))).toThrow();
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);
const program=`
import {FormatBuffer,type Formatter} from "@rc2ts/atomic-words";
const at=Location.caller("match.rs",42,7),level={} as api.Level,dcx={} as api.DiagCtxtHandle<"diag">;
function check(x:boolean,caseName:string){if(!x)throw Error(caseName);}
class Site{
    constructor(readonly start:number,readonly end:number,readonly generated:boolean){}
    fmt(f:Formatter){return f.write_str("site");}
    lo(){return this.start;} hi(){return this.end;} is_empty(){return this.start===this.end;}
    ctxt(){return {outer_expn_data(){return {call_site:range(0,100)};}};}
    in_derive_expansion(){return this.generated;}
    overlaps_or_adjacent(other:api.Span){return this.start<=other.hi()&&other.lo()<=this.end;}
    overlaps(other:api.Span){return this.start<other.hi()&&other.lo()<this.end;}
    shrink_to_lo(){return range(this.start,this.start);} shrink_to_hi(){return range(this.end,this.end);}
}
function range(lo:number,hi:number,generated=false):api.DebugSpan{return new Site(lo,hi,generated) as Site & api.DebugSpan;}
const a=range(1,5),b=range(7,9),c=range(13,14);
function suggestions(x:api.Diag<"diag">){
    const result=x.diag!.suggestions;
    if(result.tag!=="Enabled")throw Error("enabled suggestions");
    return result.data;
}
const call=m.CallToDeprecatedSafeFnRequiresUnsafe_into_diag({
  span:a,function:"f",sub:{start_of_line_suggestion:"// SAFETY",start_of_line:a,left:b,right:c,guarantee:"alignment"}
},dcx,level,at);
check(call.diag!.args.get("function")==="f","reserved field name");
const three=suggestions(call)[0].substitutions[0].parts;
check(three.length===3&&three[0].snippet==="// SAFETY"&&three[1].snippet==="unsafe { "&&three[2].snippet===" }","escaped braces");
const features=["a","b","c"];
const warning=m.UnsafeOpInUnsafeFnCallToFunctionWithRequiresUnsafe_into_diag({
    span:b,function:"f",missing_target_features:{tag:"Str",data:"x"},
    missing_target_features_count:2147483648,note:true,
    build_target_features:{tag:"StrListSepByAnd",data:features},build_target_features_count:3,
    unsafe_not_inherited_note:{signature_span:a,body_span:b}
},dcx,level,at);
const details=warning.diag!;
check(details.args.get("missing_target_features_count")==="2147483648"&&
    details.args.get("build_target_features")==="a, b, and c"&&features.length===3,"argument conversions");
check(details.children.length===3&&details.children[2].span.primary_spans[0]===a,"unsafe note");
const wrap=suggestions(warning)[0],parts=wrap.substitutions[0].parts;
const left=parts[0].span,right=parts[1].span;
check(wrap.style==="CompletelyHidden"&&parts[0].snippet==="{ unsafe "&&parts[1].snippet==="}"&&
    left instanceof Site&&right instanceof Site&&left.lo()===b.lo()&&right.lo()===b.hi(),"hidden unsafe wrap");
check(api.fluent_value({tag:"Number",data:-42})===-42,"i32");
const debug=new FormatBuffer();
check(m.LetElseReplacementSuggestion_fmt({span:a,lhs:"p",rhs:"x"},debug).ok&&
    debug.text==='LetElseReplacementSuggestion { span: site, lhs: "p", rhs: "x" }',"nested Debug");
const info=new FormatBuffer();
check(m.Inform_fmt({descr:"bindings"},info).ok&&info.text==='Inform { descr: "bindings" }',"string Debug");
type Ctx=api.RustcPatCtxt<"arena","arena">;
type Tcx=Ctx["tcx"];
type Type=api.Ty<"arena">;
type Kind=ReturnType<Type["kind"]>;
type Def=Extract<Kind,{tag:api.ty.Adt}>["v0"];
type Id=ReturnType<Def["did"]>;
type Node=NonNullable<ReturnType<Tcx["hir_get_if_local"]>>;
const id={} as Id,mod={} as Ctx["module"],env={} as Ctx["typing_env"];
let calls="";
let local:true|false|null=true;
let spaces:string|null="  ";
class Definition{
    did(){calls+="d";return id;}
    variant_list_has_applicable_non_exhaustive(){calls+="x";return true;}
}
class HirNode{
    ident(){calls+="i";return local?{span:a}:null;}
}
class SourceMap{
    indentation_before(sp:api.Span){calls+="s";check(sp===b,"indent span");return spaces;}
}
class Context{
    hir_get_if_local(target:Id){calls+="h";check(target===id,"local id");return local===null?null:new HirNode() as HirNode & Node;}
    def_span(target:Id){calls+="f";check(target===id,"fallback id");return c;}
    deref(){calls+="r";return {sess:{source_map(){calls+="m";return new SourceMap();}}};}
}
const tcx=new Context() as Context & Tcx;
const raw={tcx,module:mod,typing_env:env},cx=raw as typeof raw & Ctx;
class ModelType{
    constructor(readonly value:Kind,readonly text:string,readonly inhabited:boolean,readonly peeled:Type|null=null){}
    kind(){calls+="k";return this.value;}
    peel_refs():Type{calls+="p";return this.peeled??(this as this & Type);}
    is_inhabited_from(t:Tcx,m:Ctx["module"],e:Ctx["typing_env"]){
        calls+="?";check(t===tcx&&m===mod&&e===env,"type environment");return this.inhabited;
    }
    into_diag_arg(path:{long_ty_path:string|null}){
        calls+="a";path.long_ty_path="types.txt";return this.text;
    }
}
const def=new Definition() as Definition & Def;
const ty=new ModelType({tag:api.ty.Adt,v0:def},"Never",false) as ModelType & Type;
const ref=new ModelType({tag:api.ty.Ref,v1:ty},"&Never",true,ty) as ModelType & Type;
const plain=new ModelType({tag:api.ty.Bool},"bool",true) as ModelType & Type;
function report(ty:Type,braces_span:api.Span|null){
    calls="";
    return m.NonExhaustivePatternsTypeNotEmpty_into_diag({cx,scrut_span:b,braces_span,ty},dcx,level,at);
}
const first=report(ty,c);
check(calls==="paakdhikxkrms"&&Number(first.diag!.code)===4&&first.diag!.span.primary_spans[0]===b,"ADT calls "+calls);
const notes=first.diag!.children;
check(notes.length===2&&notes[0].span.span_labels[0][0]===a&&api.format_diag_message(notes[1].messages[0][0],first.diag!.args)==="the matched value is of type \x60Never\x60, which is marked as non-exhaustive","non-exhaustive ADT");
check(suggestions(first)[0].substitutions[0].parts[0].snippet===" {\\n      _ => todo!(),\\n  }","indentation");
local=false;spaces=null;
const second=report(ref,a);
check(calls==="paakdhidfkk?rms"&&second.diag!.long_ty_path==="types.txt","reference calls "+calls);
check(second.diag!.args.get("ty")==="&Never"&&second.diag!.args.get("peeled_ty")==="Never"&&
    api.format_diag_message(second.diag!.children[2].messages[0][0],second.diag!.args)==="references are always considered inhabited","peeled argument");
check(second.diag!.children[0].span.span_labels[0][0]===c&&
    suggestions(second)[0].substitutions[0].parts[0].snippet===" { _ => todo!(), }","missing identifier and indentation");
local=null;
const third=report(ty,null);
check(calls==="paakdhdfkxkrm"&&!suggestions(third).length&&third.diag!.children.length===3,"external ADT "+calls);
const ordinary=report(plain,null);
check(calls==="paakkkrm"&&ordinary.diag!.children.length===2,"no ADT calls "+calls);
for(const covered_by_many_n_more_count of [null,3]){
    const inner={span:a,matches_no_values:b,matches_no_values_ty:ty,
        uninhabited_note:covered_by_many_n_more_count===null?null:undefined,
        covered_by_catchall:null,wanted_constant:null,accessible_constant:null,inaccessible_constant:null,
        pattern_let_binding:null,covered_by_one:null,covered_by_many:api.MultiSpan.from(c),
        suggest_remove:b,non_exhaustive_attr:null};
    const x=m.UnreachablePattern_into_diag({inner,covered_by_many_n_more_count},dcx,level,at);
    const d=x.diag!;
    check(d.emitted_at.to_string()==="match.rs:42:7"&&d.span.span_labels.length===2,"track caller");
    check(d.args.get("covered_by_many_n_more_count")===(covered_by_many_n_more_count??undefined)&&
        d.children.length===(covered_by_many_n_more_count===null?1:2),"unit and integer options");
    check(suggestions(x)[0].substitutions[0].parts[0].snippet==="","removal");
}
const min=-(1n<<127n),max=(1n<<128n)-1n;
const literal=m.LiteralOutOfRange_into_diag({span:a,ty,min,max},dcx,level,at);
check(literal.diag!.args.get("min")===String(min)&&literal.diag!.args.get("max")===String(max),"i128 and u128");
m.SuggestEq_add_to_diag({tag:m.SuggestEq.AddIf,pat_span:a,if_span:b,name:"test",ty,manual_partialeq_impl:false},literal);
check(suggestions(literal)[0].substitutions[0].parts[1].snippet===" if binding == test","parameterized enum");
const uncovered={span:b,count:6,witness_1:"A",witness_2:"B",witness_3:"C",remainder:3};
const pattern=m.PatternNotCovered_into_diag({
    span:a,origin:"let",uncovered,inform:{descr:"bindings"},interpreted_as_const:null,
    interpreted_as_const_sugg:null,adt_defined_here:{adt_def_span:a,ty,variants:[{span:b},{span:c}]},
    witness_1_is_privately_uninhabited:true,witness_1:"outer",_p:undefined,pattern_ty:ty,
    let_suggestion:null,misc_suggestion:null
},dcx,level,at).diag!;
check(Number(pattern.code)===5&&pattern.args.get("witness_1")==="outer"&&
    pattern.span.span_labels[0][1]==="patterns \x60A\x60, \x60B\x60, \x60C\x60 and 3 more not covered","provider arguments");
check(pattern.children[2].span.span_labels[1][0]===c&&pattern.args.get("ty")==="Never","variant spans");
console.log("ok");`;
