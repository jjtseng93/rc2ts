// A read-only MIR visitor that dispatches to a checker after an early
// return chain. Keep ignored arms exhaustive against the selected MIR enum.
import {implementationItems} from "./associated-impl-syntax";
import {inside,print,read,type Captures} from "./choice-head";
import {dropVisitInputs} from "./drop-visit-inputs";
import {traceOperation} from "./flow-bindings";
import {parts} from "./fragment";
import type {Row} from "./item-syntax";
import {unitAttribute} from "./lint-find";
import {stringToken} from "./record-code";
import {typeName,type Variant} from "./record-fields";
import type {RecordScope} from "./record-index";
import {need} from "./traversal-model";
import type {ResolveUse} from "./use";

function ignored(arms:Row,terms:Map<string,Variant>){
  const pending=new Map(terms),drop=pending.get("Drop");
  need(drop?.fields?.get("place")?.type.join("")==="Place<'tcx>","drop operand");
  pending.delete("Drop");
  const code=parts(arms,"|").map(row=>{
    const k=typeName(row[4]),v=pending.get(k);
    need(v&&pending.delete(k),"unexpected or duplicate matched variant "+k);
    read(row,"mir::TerminatorKind::"+k+(v.fields?"{..}":v.tuple?"("+v.tuple.map(()=>"_").join(",")+")":""));
    return "            case mir.TerminatorKind."+k+":";
  });
  need(!pending.size&&code.length,"incomplete terminator match");
  return code.join("\n");
}

function event(s:RecordScope,t:Row,pattern:string){
  const args=inside(t,"(");
  const m=read(args,"@@message,"+pattern);
  const message=stringToken(m.message[0]);
  need(message!==undefined,"visitor trace format");
  traceOperation(s,"trace",args);
  return JSON.stringify(message);
}

function validate(a:Captures,keys:string,reserved:string[]){
  const ids=new Set(reserved);
  for(const key of keys.split(" ")){
    const id=typeName(a[key][0]);
    need(!ids.has(id),"shadowed identifier "+id);
    ids.add(id);
  }
}

export function dropVisitor(tokens:Row,index:ResolveUse["recordIndex"]){
  if(!index||!["check_drop_terminator","visit_basic_block_data","find_attr","enforce_recursive_const_stability"].every(v=>tokens.includes(v)))return;
  const plan=implementationItems(tokens,["fn","struct","impl"]);
  if(!plan||plan.items.map(i=>i.kind).join()!=="fn,fn,struct,impl")return;
  const [enabled,run,record,impl]=plan.items;
  const ctx=index(),s=ctx.scope;
  const uses=new Set(["rustc_attr_ir::find_attr","rustc_middle::mir::visit::Visitor","rustc_middle::mir",
    "rustc_middle::mir::BasicBlock","rustc_middle::mir::Location","rustc_middle::ty::TyCtxt","rustc_span::sym",
    "tracing::trace","super::ConstCx","crate::check_consts::check::Checker","crate::check_consts::rustc_allow_const_fn_unstable"]);
  for(const u of plan.groups.flat()){
    need(!u.glob&&!u.vis&&!u.extern&&u.local===u.path.at(-1)&&uses.delete(u.path.join("::")),"const visitor import "+u.local);
  }
  need(!uses.size,"missing const visitor imports");
  let a=read(enabled.d.row,`pub fn @enabled(@ccx:&ConstCx<'_,'_>)->bool{
    if @ccx.enforce_recursive_const_stability(){
      return rustc_allow_const_fn_unstable(@ccx.tcx,@ccx.body.source.def_id().expect_local(),sym::const_precise_live_drops,);
    }
    @ccx.tcx.features().const_precise_live_drops()
  }`);
  validate(a,"ccx",["sym","rustc_allow_const_fn_unstable"]);
  a=read(run.d.row,`pub fn @run<'tcx>(@tcx:TyCtxt<'tcx>,@body:&mir::Body<'tcx>){
    let @cx=ConstCx::new(@tcx,@body);
    if @cx.const_kind.is_none(){return;}
    if find_attr!@@attrs{return;}
    if !@enabled(&@cx){return;}
    let mut @walk=@visitor{@checker:Checker::new(&@cx)};
    @walk.visit_body(@body);
  }`,a);
  validate(a,"enabled run visitor",["find_attr","ConstCx","Visitor","Checker","trace","mir","sym","TyCtxt",
    "Location","BasicBlock","RustcDoNotConstCheck","rustc_allow_const_fn_unstable"]);
  validate(a,"tcx body cx walk",["ConstCx","Checker","find_attr","RustcDoNotConstCheck",a.enabled[0],a.visitor[0]]);
  need(!["constructor","visit_body","visit_basic_block_data","visit_terminator"].includes(typeName(a.checker[0])),"visitor field");
  const attr=inside(a.attrs,"(");
  read(attr,"@tcx,@body.source.def_id(),RustcDoNotConstCheck",a);
  const skip=unitAttribute(s,"find_attr",attr,a.tcx[0],a.body[0]+".source.def_id()","RustcDoNotConstCheck");
  read(record.d.row,"struct @visitor<'mir,'tcx>{@checker:Checker<'mir,'tcx>,}",a);
  a=read(impl.d.row,`impl<'tcx>Visitor<'tcx> for @visitor<'_,'tcx>{
    fn visit_basic_block_data(&mut self,@bb:BasicBlock,@block:&mir::BasicBlockData<'tcx>){
      trace!@@bbTrace;
      if @block.is_cleanup{return;}
      self.super_basic_block_data(@bb,@block);
    }
    fn visit_terminator(&mut self,@term:&mir::Terminator<'tcx>,@loc:Location){
      trace!@@termTrace;
      match &@term.kind{
        mir::TerminatorKind::Drop{place:@dropped,..}=>{
          self.@checker.check_drop_terminator(*@dropped,@loc,@term.source_info.span,);
        }
        @@@ignored=>{}
      }
    }
  }`,a);
  validate(a,"bb block",["trace"]);
  validate(a,"term loc dropped",["trace","kind","mir","Error"]);
  const bbTrace=event(s,a.bbTrace,print(a,"@bb,@block.is_cleanup"));
  const termTrace=event(s,a.termTrace,print(a,"@term,@loc"));
  const {api,env,checker,terms}=dropVisitInputs(ctx,skip);
  const cases=ignored(a.ignored,terms);
  const notes=(at:number,n=0)=>plan.notes(at).map(m=>" ".repeat(n)+m+"\n").join("");
  const before=notes(enabled.at+1),stable=notes(enabled.at+enabled.d.row.indexOf("if")+1,4);
  const except=notes(enabled.at+enabled.d.row.indexOf("return")+1,8),check=notes(run.at+1);
  const walk=notes(record.at,4),data=notes(impl.at+1),cleanup=notes(impl.at+impl.d.row.indexOf("if")+1,8);
  // Interpolate identifiers only in the template. Comments, paths and
  // trace strings are literals even when they contain @ signs.
  function code(words:TemplateStringsArray,...values:string[]){
    return words.map((t,i)=>print(a,t)+(values[i]??"")).join("");
  }
  return code`import {find_attr,Visitor,BasicBlock,Location,TyCtxt,sym,trace,RustcDoNotConstCheck} from "${api}";
import * as mir from "${api}";
import {ConstCx,rustc_allow_const_fn_unstable} from "${env}";
import {Checker} from "${checker}";

${before}export function @enabled(@ccx: ConstCx): boolean {
${stable}    if (@ccx.enforce_recursive_const_stability()) {
${except}        return rustc_allow_const_fn_unstable(
            @ccx.tcx,
            @ccx.body.source.def_id().expect_local(),
            sym.const_precise_live_drops,
        );
    }
    return @ccx.tcx.features().const_precise_live_drops();
}

${check}export function @run(@tcx: TyCtxt, @body: mir.Body) {
    let @cx = ConstCx.new(@tcx, @body);
    if (@cx.const_kind === null) {
        return;
    }
    if (find_attr(@tcx, @body.source.def_id(), RustcDoNotConstCheck)) {
        return;
    }
    if (!@enabled(@cx)) {
        return;
    }
${walk}    let @walk = new @visitor(Checker.new(@cx));
    @walk.visit_body(@body);
}

${data}class @visitor extends Visitor<unknown> {
    constructor(readonly @checker: Checker) {super();}
    visit_basic_block_data(@bb: BasicBlock, @block: mir.BasicBlockData) {
        trace(${bbTrace})?.([@bb, @block.is_cleanup]);
${cleanup}        if (@block.is_cleanup) {
            return;
        }
        this.super_basic_block_data(@bb, @block);
    }

    visit_terminator(@term: mir.Terminator, @loc: Location) {
        trace(${termTrace})?.([@term, @loc]);
        let kind = @term.kind;
        switch(kind.tag) {
            case mir.TerminatorKind.Drop: {
                if (!("place" in kind)) throw Error("missing drop place");
                let @dropped = kind.place;
                this.@checker.check_drop_terminator(
                    @dropped,
                    @loc,
                    @term.source_info.span,
                );
                break;
            }
${cases} break;
        }
    }
}
${notes(Infinity)}`;
}
