// A lint declaration, a unit pass and its visitor method form one item
// family. Expand both exported rules in the caller's scope; the third
// rule is reached through the hygienic definition-site path.
import {groupEnd,rustTokens} from "./rust";
import {StaticProvider} from "./host-static-provider";
import {Initializer} from "./host-statics";
import {MethodSyntax} from "./method-syntax";
import {indent} from "./record-code";
import {typeName} from "./record-fields";
import {shape} from "./record-repetitions";
import type {Row} from "./item-syntax";
import type {RecordIndex,RecordScope} from "./record-index";
import {readDirective,type Directives} from "./use";
import {importRules,expandImports} from "./macro-imports";
import {Handler} from "./lint-handler";

function requireMatch(ok:unknown,message:string):asserts ok{
  if(!ok)throw SyntaxError("unverified lint "+message);
}
function has(row:Row,syntax:string){
  const pattern=rustTokens(syntax);
  return row.some((token,i)=>token===pattern[0]&&pattern.every((t,j)=>row[i+j]===t));
}

// Recover the actual callback list, including macro-defined parameters.
// The outer rule passes its vector to a local trait-producing callback.
function traitMethod(scope:RecordScope,method:string,base:RecordScope){
  const row=scope.source().tokens;
  const expand=(id:string,args:Row)=>{
    const i=row.findIndex((v,n)=>v===id&&row[n-1]==="!"&&row[n-2]==="macro_rules")+1;
    requireMatch(i&&row[i]==="{",id);
    const output=expandImports(importRules(row.slice(i+1,groupEnd(row,i)-1),true),args);
    requireMatch(output,id);
    return output;
  };
  const at=row.findIndex((t,i)=>t==="late_lint_methods"&&row[i+1]==="!");
  requireMatch(at>=0,"callback invocation");
  const end=groupEnd(row,at+2),call=expand(row[at],row.slice(at+3,end-1));
  requireMatch(call[1]==="!"&&call[2]==="("&&groupEnd(call,2)===call.length-1&&call.at(-1)===";","callback");
  const trait=expand(call[0],call.slice(3,-2));
  requireMatch(has(trait,"pub trait LateLintPass<'tcx>: LintPass {")&&scope.find(["LintPass"])?.owner===base&&
    has(trait,"fn "+method+"(&mut self, _: &LateContext<'tcx>, _: &'tcx rustc_hir::Expr<'tcx>) {}"),method);
}

function render(tokens:Row,index:RecordIndex,compat:string){
  const d:Directives={uses:[],modules:[]},scope=index.scope,notes:Row=[];
  let i=0;
  while(tokens[i]==="use")i=readDirective(tokens,i,d);
  const locals=new Set<string>();
  for(const u of d.uses){
    requireMatch(!u.vis&&!u.glob&&!u.extern&&!u.selfImport&&!locals.has(u.local),"import");
    const b=scope.find(u.path),local=scope.find([u.local]);
    requireMatch(local&&(b?b.owner===local.owner&&b.name===local.name&&b.kind===local.kind:local.kind==="mod"&&local.owner.id===u.path.join("::")),u.local);
    locals.add(u.local);
  }
  const c=new MethodSyntax(tokens.slice(i));
  function invoke(open:string){
    const id=c.take(),macro=scope.macro([id]);
    requireMatch(locals.has(id)&&macro?.owner.local&&macro.owner!==scope,id);
    c.need("!");
    const args=c.group(open).filter(t=>{if(!t.startsWith("//"))return true;notes.push(t);return false;});
    const row=scope.expand([id],args);
    requireMatch(row,id);
    return {owner:macro.owner,row};
  }
  const {owner,row}=invoke("{"),origin=row[5];
  requireMatch(origin?.startsWith("$crate:")&&row[0]==="pub"&&row[1]==="static"&&row[3]===":"&&
    row[4]==="&"&&row[6]==="::"&&row[8]==="="&&row[9]==="{"&&
    groupEnd(row,9)===row.length-1&&row.at(-1)===";","static");
  const key=typeName(row[2]),record=typeName(row[7]),b=scope.find([origin,record]);
  requireMatch(b?.kind==="struct"&&b.name===record&&b.owner===owner,"provider");
  const table=new StaticProvider(index,owner,record,compat,new Map()),native=new Set<string>();
  const def=new Initializer(table,key,native).render(row.slice(10,-2),origin);
  requireMatch(!native.size&&table.used.size===2&&record==="Lint"&&table.used.has("Level"),"simple static");
  const docs=notes.splice(0);
  const pass=invoke("(");
  c.need(";");
  const p=new MethodSyntax(pass.row);
  p.need("#","[","derive","(","Copy",",","Clone",")","]","pub","struct");
  const name=typeName(p.take());
  p.need(";",origin,"::");
  const inner=p.take();
  p.need("!");
  const args=p.group("(");
  p.need(";");p.done();
  requireMatch(pass.owner===owner&&scope.macro([origin,inner])?.owner===owner&&
    ["Clone","Copy","stringify"].every(id=>scope.prelude(id)&&!scope.macro([id]))&&
    shape(args,"@name => [@key]",{name,key})&&scope.prelude("vec")&&!scope.macro(["vec"]),"nested rule");
  const impl=owner.expand([inner],args);
  requireMatch(impl&&shape(impl,`impl crate::LintPass for @name {
    fn name(&self) -> &'static str { stringify!(@name) }
    fn get_lints(&self) -> crate::LintVec { vec![@key] }
  } impl @name { #[allow(unused)] pub fn lint_vec() -> crate::LintVec { vec![@key] } }`,{name,key})&&
    has(owner.source().tokens,"pub type LintVec = Vec<&'static Lint>;")&&
    has(owner.source().tokens,"pub trait LintPass { fn name(&self)-> &'static str; fn get_lints(&self)->LintVec; }"),inner);
  c.need("impl","<","'");
  const lifetime=typeName(c.take());c.need(">");
  const trait=typeName(c.take()),binding=scope.find([trait]);
  requireMatch(binding?.name==="LateLintPass"&&binding.kind==="trait"&&binding.owner.local,"trait");
  c.need("<","'",lifetime,">","for",name);
  const method=new MethodSyntax(c.group("{"));c.done();
  method.need("fn");
  const fn=typeName(method.take());
  traitMethod(binding.owner,fn,owner);
  const params=shape(method.group("("),"&mut self,@cx:&@context<'@lt>,@arg:&'@lt @module::@expr<'@lt>",{lt:lifetime});
  requireMatch(params&&params.expr==="Expr"&&scope.find([params.module,params.expr])?.owner===
    binding.owner.find(["rustc_hir","Expr"])?.owner&&scope.find([params.context])?.owner===
    binding.owner.find(["LateContext"])?.owner&&scope.find([params.context])?.name==="LateContext","method types");
  const handler=new Handler(scope,key,params);
  const body=handler.block(method.group("{"));method.done();
  const names=[key,name,params.module,params.context,trait,...handler.diags.keys(),
    "Lint","Level","declare_lint_pass","matchesTag","record","BytePos"];
  requireMatch(new Set(names).size===names.length,"duplicate output name");
  const provider=table.publish("pass");
  const inputs=index.inputs(scope,handler.inputs(trait,fn,provider.spec));
  return [
    'import { Lint, Level } from '+JSON.stringify(provider.spec)+';',
    'import { declare_lint_pass, matchesTag, record, BytePos } from '+JSON.stringify(compat)+';',
    'import type { '+[params.module,params.context,trait,...handler.diags.keys()].join(", ")+' } from '+JSON.stringify(inputs)+';',
    "",...docs,def,"",...notes,
    "export class "+name+" extends declare_lint_pass<Lint> implements "+trait+" {",
    "    constructor() { super("+JSON.stringify(name)+", ["+key+"]); }",
    "    static lint_vec() { return new "+name+"().get_lints(); }",
    "    "+fn+"("+params.cx+": "+params.context+", "+params.arg+": "+params.module+"."+params.expr+") {",
    indent(indent(body)),"    }","}",""
  ].join("\n");
}

export function lintPass(tokens:Row,index:()=>RecordIndex,compat:string){
  if(!tokens.includes("emit_node_span_lint")||!tokens.includes("impl")||!tokens.includes("!")||!tokens.includes("use")||
    !tokens.some((t,i)=>t==="!"&&tokens[i+1]==="{"))return;
  try{return render(tokens,index(),compat);}
  catch(e){if(!(e instanceof SyntaxError))throw e;}
}
