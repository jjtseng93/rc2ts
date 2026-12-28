import {MultiSpan} from "../output/rustc_errors/src/diagnostic.state_api";
import {provide} from "../output/rustc_passes/src/entry";
import type {Providers,TyCtxt,ItemId,DefId,LocalDefId,Span,Diagnostic} from "../output/rustc_passes/src/@entry";
import {NoMainErr} from "../output/rustc_passes/src/diagnostics";
import {type DiagCtxtHandle,type Level,E0601} from "../output/rustc_passes/src/diagnostics.imports";
import {CrateType} from "../output/rustc_structures/src/crate_type";
import {OnBrokenPipe} from "../output/rustc_target/src/spec/mod.OnBrokenPipe";
import {HirId} from "../output/rustc_hir_id/src/lib.partial";
import {Location} from "../src/host-api";

type Inputs=ConstructorParameters<typeof NoMainErr>;
type Query=TyCtxt<void>;
// Brand the fixture's actual typed adapters with the same opaque identities
// as the declaration-only DefId, Span, MainDefinition and PathBuf exports.
type PathInput=Inputs[3];
type DefinitionInput=NonNullable<Inputs[6]>;
type DefInput=NonNullable<ReturnType<DefinitionInput["opt_fn_def_id"]>>;
type SpanInput=ReturnType<Inputs[0]["shrink_to_hi"]>;
interface FileName extends PathInput {}
interface Position extends SpanInput {}
interface Global extends DefInput {}
interface MainDef extends DefinitionInput {}
type Main=ReturnType<Query["resolutions"]>["main_def"];
class Table implements Providers {entry_fn!:Providers["entry_fn"];}
const providers=new Table();
provide(providers);
class Local implements LocalDefId {
  constructor(readonly local_def_index:number){}
  to_def_id():DefId{return new Global(this);}
}
class Global {
  constructor(private local:Local|null){}
  as_local(){return this.local;}
}
class Item implements ItemId{
  constructor(readonly def_id:Local){}
  get owner_id(){return this;}
  to_def_id(){return this.def_id.to_def_id();}
  hir_id(){return HirId.make_owner(this.def_id);}
}
class Position {
  constructor(readonly index:number){}
  hi(){return this.index;}
  shrink_to_hi(){return this;}
}
const file=new Position(16);
class MainDef{
  readonly span=file;
  constructor(private target:DefId|null){}
  opt_fn_def_id(){return this.target;}
}
class FileName {
  constructor(private name:string){}
  display(){return this.name;}
  path(scope:number){if(scope!==2)throw Error("scope");return this;}
  to_path_buf(){return this;}
}
const at=Location.caller("程式🦀.rs",1,1);
class Session {
  constructor(readonly policy:OnBrokenPipe,readonly named:boolean){}
  get opts(){return {unstable_opts:{on_broken_pipe:this.policy}};}
  local_crate_source_file(){return this.named?new FileName("路徑/🦀.rs"):null;}
  teach(code:typeof E0601){if(code!==E0601)throw Error("wrong error");return this.named;}
  source_map(){return this;}
  lookup_line(pos:number){if(pos!==16)throw Error("position");return this;}
  is_err(){return !this.named;}
}
class Parsed{readonly tag=0 as const;constructor(readonly v0:number){}}
const main=new Item(new Local(1)),nested=new Item(new Local(2)),other=new Item(new Local(3));
const crate=new Local(0);
class Context implements Query{
  readonly diagnostics:Query["diagnostics"]={
    ExternMain:{diag:"the `main` function cannot be declared in an `extern` block"},
    MultipleRustcMain:{diag:"multiple functions with a `#[rustc_main]` attribute",code:137,
      first:"first `#[rustc_main]` function",additional:"additional `#[rustc_main]` function"},
  };
  readonly sess:Session;
  constructor(private scenario:string,pipe:OnBrokenPipe){
    this.sess=new Session(pipe,scenario!=="empty");
  }
  crate_types(){return [this.scenario==="lib"?CrateType.Rlib:CrateType.Executable];}
  hir_krate_attrs(){return this.scenario==="no_main"?[new Parsed(65)]:[];}
  hir_free_items(){
    if(this.scenario==="lib"||this.scenario==="no_main")throw Error("unexpected scan");
    if(this.scenario==="empty")return [];
    return [main,nested,other];
  }
  opt_local_parent(id:LocalDefId){return id.local_def_index===2?main.def_id:crate;}
  hir_attrs(id:HirId){
    return this.scenario==="attrs"&&id.owner.def_id.local_def_index>1?[new Parsed(152)]:[];
  }
  opt_item_name(id:DefId){return id.as_local()?.local_def_index===3?"unrelated":"main";}
  def_span(id:Parameters<Query["def_span"]>[0]):Span{
    if("local_def_index" in id&&id.local_def_index===0)return file;
    return new Position("def_id" in id?id.def_id.local_def_index:
      "local_def_index" in id?id.local_def_index:id.as_local()!.local_def_index);
  }
  dcx(){return this;}
  emit_err(err:Diagnostic){
    if(err instanceof NoMainErr){
      const result=err.into_diag({} as DiagCtxtHandle<unknown>,{} as Level,at).diag!;
      if(!(result.span instanceof MultiSpan)||result.span.span_labels.length!==(this.sess.named?2:0))throw Error("label count");
      console.log(Number(result.code),result.args.get("crate_name"),result.args.get("filename"),result.children.length);
    }else if("first" in err){
      if(err.span!==err.additional&&!(err.span instanceof Position&&err.additional instanceof Position&&err.span.hi()===err.additional.hi()))throw Error();
      console.log(err.template.code,err.template.diag);
    }else console.log(err.template.diag);
  }
  resolutions(){
    if(this.scenario==="attrs")throw Error("unexpected resolver");
    let main_def:Main=null;
    if(this.scenario==="remote")main_def=new MainDef(new Global(null));
    if(this.scenario==="nonfn")main_def=new MainDef(null);
    if(this.scenario==="fn"||this.scenario==="extern")main_def=new MainDef(main.to_def_id());
    return {main_def};
  }
  hir_node_by_def_id(id:LocalDefId):ReturnType<Query["hir_node_by_def_id"]>{return {tag:this.scenario==="extern"?"ForeignItem":"Item"};}
  pathBuf(name:string){return new FileName(name);}
  crate_name(n:number){if(n!==0)throw Error("crate");return "測試🦀";}
}
function run(scenario:string,pipe=OnBrokenPipe.Default){
  const result=providers.entry_fn(new Context(scenario,pipe));
  if(result===null){console.log(scenario,"none");return;}
  const [id,entry]=result;
  console.log(scenario,id.as_local()?.local_def_index??-1,entry.tag,entry.sigpipe);
}
run("lib");
run("no_main");
run("fn");
run("attrs",OnBrokenPipe.Kill);
run("remote",OnBrokenPipe.Error);
run("fn",OnBrokenPipe.Inherit);
run("extern");
run("empty");
run("nonfn");
