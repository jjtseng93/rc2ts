// Score visitors use two independent matches on the same enum. Check
// exhaustive coverage separately, including the fallible branch.
import {implementationItems} from "./associated-impl-syntax";
import {inside,read} from "./choice-head";
import {costBranches} from "./cost-branches";
import {costInputs} from "./cost-inputs";
import type {Row} from "./item-syntax";
import {arms} from "./query-patterns";
import type {RecordIndex} from "./record-index";
import {typeName} from "./record-fields";
import {requireShape,type Capture} from "./record-repetitions";
import {need} from "./traversal-model";
import {substitute} from "./visitor-walker";

function classifier(row:Row,a:Capture){
  const c=read(row,`pub(super) fn @test(@term:&Terminator<'_>)->bool {
    use TerminatorKind::*;
    match @term.kind @@cases
  }`);
  need(c.test[0]===a.test,"visitor predicate must call the classifier");
  const remaining=new Set(["Yield","CoroutineDrop","FalseEdge","FalseUnwind","Goto","SwitchInt","UnwindResume",
    "UnwindTerminate","Return","Unreachable","Call","TailCall","Drop","Assert","InlineAsm"]);
  const lines=[];
  for(const arm of arms(inside(c.cases))){
    const result=arm.body.join("");
    need(["true","false","unreachable!()"].includes(result),"invalid predicate");
    const labels=arm.patterns.map(p=>{
      const k=p[0];
      need(remaining.delete(k),"unexpected classifier pattern");
      const unit=["CoroutineDrop","Return","UnwindResume","Unreachable"].includes(k);
      requireShape(p,k+(unit?"":k==="UnwindTerminate"?"(_)":"{..}"),a);
      return 'case "'+k+'":';
    });
    lines.push("        "+labels.join(" ")+" return "+result.replace("!()","()")+";");
  }
  need(!remaining.size,"missing classifier patterns");
  return "export function "+a.test+"<"+a.tcx+">("+c.term[0]+":Terminator<"+a.tcx+">):bool {\n"+
    "    switch ("+c.term[0]+".kind.tag) {\n"+lines.join("\n")+"\n    }\n}\n";
}

export function costVisitors(tokens:Row,get:()=>RecordIndex){
  if(!["visit_statement","visit_terminator","visit_operand","inline_mir_preserve_debug","saturating_sub"].every(t=>tokens.includes(t)))return;
  const plan=implementationItems(tokens,["const","struct","impl","fn"]);
  if(!plan)return;
  const n=plan.items.findIndex(it=>it.kind!=="const"),items=plan.items.slice(n);
  if(n<1||items.map(it=>it.kind).join()!=="struct,impl,impl,fn")return;
  const a:Capture=Object.create(null);
  const rates=plan.items.slice(0,n).map(({d,at})=>{
    const c=read(d.row,"const @key:usize=@@number;"),v=c.number[0];
    need(/^\d+$/.test(v)&&Number.isSafeInteger(+v)&&typeName(c.key[0])===c.key[0],"invalid visitor constant");
    return [...plan.notes(at+1),"const "+c.key[0]+":usize = "+v+";"].join("\n");
  });
  requireShape(items[0].d.row,`#[derive(Clone)]
    pub(super)struct @checker<'@loan,'@tcx>{
    @tcx:TyCtxt<'@tcx>,
    @env:ty::TypingEnv<'@tcx>,
    @fee:usize,
    @credit:usize,
    @body:&'@loan Body<'@tcx>,
    @instance:Option<ty::Instance<'@tcx>>,
    }`,a);
  requireShape(items[1].d.row,`impl<'@loan,'@tcx> @checker<'@loan,'@tcx>{
    pub(super)fn new(
    @tcx:TyCtxt<'@tcx>,
    @env:ty::TypingEnv<'@tcx>,
    @instance:Option<ty::Instance<'@tcx>>,
    @body:&'@loan Body<'@tcx>,
    )-> @checker<'@loan,'@tcx>{
    @checker{@tcx,@env,@body,@instance,@fee:0,@credit:0}
    }
    pub(super)fn @adjust(&mut self){
    if self.@body.basic_blocks.iter().filter(|@block| @test(&@block.terminator)).count()
    == 1
    {
    self.@credit += @rate1;
    }
    }
    pub(super)fn @score(&self)-> usize{
    usize::saturating_sub(self.@fee,self.@credit)
    }
    fn @subst(&self,v:Ty<'@tcx>)-> Ty<'@tcx>{
    if let Some(@instance)= self.@instance{
    @instance.instantiate_mir(self.@tcx,ty::EarlyBinder::bind(self.@tcx,v))
    }else{
    v
    }
    }
    }`,a);
  const visitor=items[2].d.row,cut=visitor.indexOf("visit_terminator")-1;
  need(cut>0,"missing terminator method");
  requireShape(visitor.slice(0,cut),`impl<'@tcx> Visitor<'@tcx> for @checker<'_,'@tcx>{
    fn visit_operand(&mut self,@op:&Operand<'@tcx>,_:Location){
    match @op{
    Operand::RuntimeChecks(RuntimeChecks::UbChecks)=>{
    if !self.@tcx.sess.opts.unstable_opts.inline_mir_preserve_debug.unwrap_or(self.@tcx.sess.ub_checks())
    {
    self.@credit += @rate1;
    }
    }
    _ =>{}
    }
    }
    fn visit_statement(&mut self,@statement:&Statement<'@tcx>,@loc:Location){
    match @statement.kind{
    StatementKind::Intrinsic(ref @ndi)=>{
    self.@fee += match **@ndi{
    NonDivergingIntrinsic::Assume(..)=> @rate0,
    NonDivergingIntrinsic::CopyNonOverlapping(..)=> @rate1,
    };
    }
    StatementKind::Assign((_,Rvalue::Use(Operand::Constant(ref @constant),_)))
    if matches!(@constant.const_,Const::Val(ConstValue::ZeroSized,_))=>
    {
    }
    StatementKind::Assign(..)=> self.@fee += @rate0,
    _ =>{}
    }
    self.super_statement(@statement,@loc)
    }
    `,a);
  const end=read(visitor.slice(cut),`fn visit_terminator(&mut self,@term:&Terminator<'@tcx>,@loc:Location){
    match &@term.kind @@actions
    self.super_terminator(@term,@loc)
  }}`);
  need(end.tcx[0]===a.tcx&&end.loc[0]===a.loc,"visitor signature");
  a.term=end.term[0];
  const seen=new Set(plan.items.slice(0,n).map(it=>it.d.row[1]));
  for(const [k,v] of Object.entries(a)){
    need(typeName(v)===v,"invalid visitor binding");
    if(k.startsWith("rate"))need(seen.has(v),"undeclared constant");
  }
  const predicate=classifier(items[3].d.row,a),api=costInputs(get(),plan.groups.flat());
  const notes=(i:number,level=0,t?:string)=>{
    const {d,at}=items[i],off=t?d.row.indexOf(t):0;
    need(off>=0,"missing cost comment anchor");
    return plan.notes(at+off+1).map(c=>" ".repeat(level)+c+"\n").join("");
  };
  const lines=[`import { Visitor,Body,Statement,Terminator,Location,Operand,Ty,TyCtxt,usize,bool,Option,RuntimeChecks,TerminatorKind,StatementKind,UnwindAction,NonDivergingIntrinsic,ConstValue,Const,Rvalue,iter,bug,unreachable,unwrap_or } from "${api}";
import * as ty from "${api}";`,...rates,""];
  const emit=(code:string)=>substitute(code,a);
  lines.push(notes(0)+emit(`export class @checker<@loan,@tcx> extends Visitor<@tcx>{
    constructor(public @tcx:TyCtxt<@tcx>,public @env:ty.TypingEnv<@tcx>,public @fee:usize,public @credit:usize,
        public @body:Body<@tcx>,public @instance:Option<ty.Instance<@tcx>>) {super();}
    static new<@loan,@tcx>(@tcx:TyCtxt<@tcx>,@env:ty.TypingEnv<@tcx>,@instance:Option<ty.Instance<@tcx>>,@body:Body<@tcx>):@checker<@loan,@tcx>{
        return new @checker(@tcx,@env,0,0,@body,@instance);
    }`));
  lines.push(notes(1,4,a.adjust)+emit(`    @adjust() {`));
  lines.push(notes(1,8,"if")+emit(`        let self = this;
        if (iter(self.@body.basic_blocks).filter(@block=>@test(@block.terminator)).count() === 1) {
            self.@credit += @rate1;
        }
    }
    @score():usize{
        let self = this;
        return usize.saturating_sub(self.@fee,self.@credit);
    }
    @subst(v:Ty<@tcx>):Ty<@tcx>{
        let self = this;
        let @instance = self.@instance;
        if (@instance) {
            return @instance.instantiate_mir(self.@tcx,ty.EarlyBinder.bind(self.@tcx,v));
        } else {
            return v;
        }
    }
    clone() {
        return new @checker<@loan,@tcx>(this.@tcx,this.@env,this.@fee,this.@credit,this.@body,this.@instance);
    }
    visit_operand(@op:Operand<@tcx>,_:Location) {
        let self = this;
        if (@op.tag === Operand.RuntimeChecks && @op.payload === RuntimeChecks.UbChecks) {
            if (!unwrap_or(self.@tcx.sess.opts.unstable_opts.inline_mir_preserve_debug,self.@tcx.sess.ub_checks())) {`));
  lines.push(notes(2,16,a.credit)+emit(`                self.@credit += @rate1;
            }
        }
    }
    visit_statement(@statement:Statement<@tcx>,@loc:Location) {
        let self = this;`));
  lines.push(notes(2,8,"StatementKind")+emit(`        let kind = @statement.kind;
        switch (kind.kind) {
            case StatementKind.Intrinsic:{
                let @ndi = kind.Intrinsic;
                switch (@ndi.tag) {
                    case NonDivergingIntrinsic.Assume:self.@fee += @rate0;break;
                    case NonDivergingIntrinsic.CopyNonOverlapping:self.@fee += @rate1;break;
                }
                break;
            }
            case StatementKind.Assign:if ("Assign" in kind) {
                let {rvalue:v} = kind.Assign;
                if (v.kind === Rvalue.Use) {
                    let [op] = v.Use;
                    if (op.tag === Operand.Constant) {
                        let @constant = op.payload;`));
  lines.push(notes(2,24,"super_statement")+emit(`                        if ("const_" in @constant && @constant.const_.tag === Const.Val && @constant.const_.data[0].tag === ConstValue.ZeroSized)break;
                    }
                }
                self.@fee += @rate0;
            }break;
        }
        self.super_statement(@statement,@loc);
    }
    visit_terminator(@term:Terminator<@tcx>,@loc:Location) {
        let self = this;
        let kind = @term.kind;
        switch (kind.tag) {
`));
  lines.push(...costBranches(inside(end.actions),a,seen,(anchor)=>notes(2,12,anchor)));
  lines.push(emit(`        }
        self.super_terminator(@term,@loc);
    }
}`));
  lines.push("",notes(3)+predicate,...plan.notes(Infinity));
  return lines.join("\n").trim()+"\n";
}
