import {bodyLints} from "./body-lints";
import {noopLint} from "./lint-noop";
import {ownershipLint} from "./lint-ownership";
import {referenceLint} from "./lint-reference";
import {pointerLint} from "./lint-pointer";
import {adjustmentLint} from "./lint-adjustment";
import {iteratorLint} from "./lint-iterator";
import {folderLint} from "./lint-folder";
import {callLint} from "./lint-call";
import {typeLint} from "./lint-tool";
import {traitItemLint} from "./lint-trait-item";
import {tokenWalker} from "./lint-token-walker";
import {patternLint,symbolTable} from "./lint-pattern";
import {suggestionLint} from "./lint-suggestions";
import {multiLint} from "./lint-multi";
import {literalLint} from "./lint-literal";
import {borrowLint} from "./lint-borrow";
import {closureLint} from "./lint-closure";
import {blockLint} from "./lint-block";
// A lint declaration, a unit pass and its visitor method form one item
// family. Expand both exported rules in the caller's scope; the third
// rule is reached through the hygienic definition-site path.
import {groupEnd,rustTokens} from "./rust";
import {LintMacros} from "./lint-macros";
import {MethodSyntax} from "./method-syntax";
import {indent} from "./record-code";
import {typeName} from "./record-fields";
import {shape} from "./record-repetitions";
import {parts,type Row} from "./item-syntax";
import type {RecordIndex,RecordScope} from "./record-index";
import {readDirective,type Directives,type ResolveUse} from "./use";
import {importRules,expandImports} from "./macro-imports";
import {ItemHandler} from "./lint-item";
import {LocalBody} from "./lint-local";
import {EarlyBody} from "./lint-early";
import {StatementBody} from "./lint-statement";
import {FunctionBody,helpers} from "./lint-functions";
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
function callbacks(scope:RecordScope,base:RecordScope,early:boolean){
  const row=scope.source().tokens;
  const expand=(id:string,args:Row)=>{
    const i=row.findIndex((v,n)=>v===id&&row[n-1]==="!"&&row[n-2]==="macro_rules")+1;
    requireMatch(i&&row[i]==="{",id);
    const output=expandImports(importRules(row.slice(i+1,groupEnd(row,i)-1),true),args);
    requireMatch(output,id);
    return output;
  };
  const at=row.findIndex((t,i)=>t===(early?"early_lint_methods":"late_lint_methods")&&row[i+1]==="!");
  requireMatch(at>=0,"callback invocation");
  const end=groupEnd(row,at+2),call=expand(row[at],row.slice(at+3,end-1));
  requireMatch(call[1]==="!"&&call[2]==="("&&groupEnd(call,2)===call.length-1&&call.at(-1)===";","callback");
  const trait=expand(call[0],call.slice(3,-2));
  requireMatch(has(trait,early?"pub trait EarlyLintPass: LintPass {":"pub trait LateLintPass<'tcx>: LintPass {")&&scope.find(["LintPass"])?.owner===base,"base trait");
  return trait;
}
function traitMethod(scope:RecordScope,method:string,base:RecordScope,input:string,early:boolean){
  requireMatch(has(callbacks(scope,base,early),early?"fn "+method+"(&mut self, _: &EarlyContext<'_>, _: &rustc_ast::"+input+") {}":"fn "+method+"(&mut self, _: &LateContext<'tcx>, _: &'tcx rustc_hir::"+input+"<'tcx>) {}"),method);
}

function render(tokens:Row,index:RecordIndex,compat:string,resolve?:ResolveUse){
  const d:Directives={uses:[],modules:[]},scope=index.scope,notes:Row=[];
  let i=0;
  while(tokens[i]==="use")i=readDirective(tokens,i,d);
  const locals=new Set<string>();
  for(const u of d.uses){
    requireMatch(!u.vis&&!u.glob&&!u.extern&&!locals.has(u.local),"import");
    const b=scope.find(u.path),local=scope.find([u.local]);
    if(u.local==="_"){requireMatch(b?.kind==="trait","unnamed trait");continue;}
    if(!local&&!b){
      const v=scope.variant(u.path),alias=scope.variant([u.local]);
      requireMatch(v&&v.owner===alias?.owner&&v.name===alias.name&&v.variant===alias.variant,u.local);
      locals.add(u.local);
      continue;
    }
    requireMatch(local&&(b?b.owner===local.owner&&b.name===local.name&&b.kind===local.kind:local.kind==="mod"&&local.owner.id===u.path.join("::")),u.local);
    locals.add(u.local);
  }
  const c=new MethodSyntax(tokens.slice(i));
  const macros=new LintMacros(index,compat);
  function invoke(open:string){
    const name=c.take();
    requireMatch(locals.has(name),name);
    c.need("!");
    const args=c.group(open).filter(t=>{if(!t.startsWith("//"))return true;notes.push(t);return false;});
    const row=[name,"!",open,...args,open==="{"?"}":")"];
    if(open==="("){c.need(";");row.push(";");}
    return macros.add({kind:"macro",name,row,start:0,vis:"",attrs:[],notes:notes.splice(0)});
  }
  do{requireMatch("key" in invoke("{"),"lint declaration");}while(c.rest()[2]==="{");
  const {statics,native,table}=macros,{owner}=table,[{key,def,docs}]=statics;
  requireMatch(table.used.has("Level")&&[...native].every(id=>id==="Some"),"simple static");
  const direct=c.peek()==="#";
  let supplied:string|undefined;
  if(direct){
    c.need("#","[","derive","(","Copy",",","Clone",")","]","pub","(","crate",")","struct");
    supplied=typeName(c.take());c.need(";");
    requireMatch(["Clone","Copy"].every(id=>scope.prelude(id)&&!scope.macro([id])),"direct pass derives");
  }
  const pass=invoke("(");
  requireMatch("keys" in pass&&(direct?!pass.decl&&pass.name===supplied:!!pass.decl),"lint pass");
  const {name,keys}=pass;
  notes.push(...pass.docs);
  const declared=new Set(statics.map(s=>s.key));
  requireMatch(keys.every(k=>declared.delete(k))&&!declared.size,"lint vector");
  macros.verify();
  if(direct){
    const late=scope.find(["LateLintPass"]);
    requireMatch(late?.kind==="trait"&&late.owner.local&&table.used.size===4&&table.freezes&&native.has("Some")&&
      table.used.has("Edition")&&table.used.has("edition_semantics_change"),"edition lint");
    return iteratorLint(index,compat,()=>table.publish("future",true).spec,{name,keys,statics,notes},d.uses,c.rest(),
      fn=>traitMethod(late.owner,fn,owner,"Expr",false));
  }
  if(c.rest().find(t=>!t.startsWith("//"))==="struct"){
    const late=scope.find(["LateLintPass"]);
    requireMatch(late?.kind==="trait"&&late.owner.local&&table.used.size===2&&!native.size&&!table.freezes,"late pass helper");
    const methods=callbacks(late.owner,owner,false);
    return folderLint(index,compat,owner,()=>table.publish("pass",false).spec,{name,keys,statics,notes},d.uses,c.rest(),sig=>has(methods,sig));
  }
  if(c.rest().find(t=>!t.startsWith("//"))==="fn"&&c.rest().includes("RawPtr")){
    const late=scope.find(["LateLintPass"]);
    requireMatch(late?.kind==="trait"&&late.owner.local&&table.used.size===2&&!native.size&&!table.freezes,"pointer lint");
    return pointerLint(index,compat,owner,()=>table.publish("pass",false).spec,{name,keys,statics,notes},d.uses,c.rest(),
      fn=>traitMethod(late.owner,fn,owner,"Expr",false));
  }
  if(c.peek()==="impl"&&c.rest().includes("get_or_insert_with")&&c.rest().includes("layout_of")){
    const late=scope.find(["LateLintPass"]);
    requireMatch(late?.kind==="trait"&&late.owner.local&&keys.length===1&&table.used.size===2&&!native.size&&!table.freezes,"layout lint");
    return referenceLint(index,compat,owner,()=>table.publish("pass",false).spec,{name,key,def,docs,notes},d.uses,c.rest(),
      fn=>traitMethod(late.owner,fn,owner,"Expr",false));
  }
  if(c.peek()==="impl"&&c.rest().includes("type_is_copy_modulo_regions")&&c.rest().includes("def_path_str")){
    const late=scope.find(["LateLintPass"]);
    requireMatch(late?.kind==="trait"&&late.owner.local&&table.used.size===2&&!native.size&&!table.freezes,"ownership lint");
    return ownershipLint(index,compat,owner,()=>table.publish("pass",false).spec,{name,keys,statics,notes},d.uses,c.rest(),
      fn=>traitMethod(late.owner,fn,owner,"Expr",false));
  }
  if(c.peek()==="impl"&&c.rest().includes("try_resolve")&&c.rest().includes("expr_adjustments")){
    const late=scope.find(["LateLintPass"]);
    requireMatch(late?.kind==="trait"&&late.owner.local&&table.used.size===2&&!native.size&&!table.freezes,"instance lint");
    return noopLint(index,compat,owner,()=>table.publish("pass",false).spec,{name,keys,statics,notes},d.uses,c.rest(),
      fn=>traitMethod(late.owner,fn,owner,"Expr",false));
  }
  const symbols=c.peek()==="const"?symbolTable(c):undefined;
  const functions=helpers(c);
  c.need("impl");
  if(c.accept(name)){
    requireMatch(!symbols&&!functions.length&&keys.length===1&&table.used.size===4&&
      table.used.has("edition_semantics_change")&&table.used.has("Edition")&&table.freezes&&native.has("Some"),"edition helper");
    const helpers=c.group("{");c.need("impl");const trait=typeName(c.take()),b=scope.find([trait]);
    requireMatch(b?.kind==="trait"&&b.name==="EarlyLintPass"&&b.owner.local,"early pass");
    c.need("for",name);const method=c.group("{");c.done();
    return tokenWalker(index,compat,()=>table.publish("future",true).spec,d.uses,
      {key,name,trait,helpers,method,docs,def,notes},(fn,expr)=>traitMethod(b.owner,fn,owner,expr,true));
  }
  const early=!c.accept("<","'");
  const lifetime=early?"_":typeName(c.take());if(!early)c.need(">");
  const qualified=c.accept("crate","::");
  const trait=typeName(c.take()),binding=scope.find(qualified?["crate",trait]:[trait]);
  requireMatch(binding?.name===(early?"EarlyLintPass":"LateLintPass")&&binding.kind==="trait"&&binding.owner.local,"trait");
  if(!early)c.need("<","'",lifetime,">");
  c.need("for",name);
  const method=new MethodSyntax(c.group("{"));
  const generic=c.peek()==="fn"&&c.rest()[2]==="<";
  if(!early&&!qualified&&method.rest().filter(t=>t==="fn").length>1){
    const after=generic?[]:helpers(c);
    c.done();
    requireMatch(!symbols&&!functions.length&&table.used.size===2&&!native.size&&!table.freezes,"simple visitor");
    const methods=callbacks(binding.owner,owner,false);
    return multiLint(index,compat,owner,binding.owner,()=>table.publish("pass",false).spec,
      {name,trait,lifetime,keys,statics,notes},d.uses,method,after,signature=>has(methods,signature));
  }
  method.need("fn");
  const fn=typeName(method.take());
  const header=method.group("(");
  const ix=header.indexOf("crate"),rooted=ix>0&&header[ix-1]==="&"&&header[ix+1]==="::";
  if(rooted)header.splice(ix,2);
  const ambiguous=!early&&shape(header,"&mut self,@cx:&@context<'_>,@arg:&'@lt @module::Ty<'@lt,@marker>",{lt:lifetime});
  if(ambiguous){
    requireMatch(!rooted&&!qualified&&!symbols&&!functions.length&&!generic&&keys.length===1&&
      table.used.size===2&&!native.size&&!table.freezes,"type visitor");
    requireMatch(has(callbacks(binding.owner,owner,false),"fn "+fn+"(&mut self,_:&LateContext<'tcx>,_:&'tcx rustc_hir::Ty<'tcx,rustc_hir::AmbigArg>){}"),fn);
    const body=method.group("{");method.done();
    return typeLint(index,compat,owner,binding.owner,()=>table.publish("pass",false).spec,
      {key,name,fn,trait,params:ambiguous,docs,notes,def,body},d.uses,c.rest());
  }
  const adjustment=!early&&!generic&&method.rest().includes("adjustments")&&c.rest().find(t=>!t.startsWith("//"))==="fn";
  const after=generic||adjustment?[]:helpers(c);
  const explicit=shape(header,early?"&mut self,@cx:&@context<'_>,@arg:&@expr":"&mut self,@cx:&@context<'@lt>,@arg:&'@lt @module::@expr<'@lt>",{lt:lifetime});
  const params=explicit??(!early&&(shape(header,"&mut self,@cx:&@context<'_>,@arg:&@module::@expr<'_>")??
    shape(header,"&mut self,@cx:&@context<'@lt>,@arg:&@expr<'_>",{lt:lifetime})??
    shape(header,"&mut self,@cx:&@context<'@lt>,@arg:&'@lt @expr<'_>",{lt:lifetime})??
    shape(header,"&mut self,@cx:&@context<'@lt>,@arg:&'@lt @expr<'@lt>",{lt:lifetime})));
  requireMatch(params,"callback parameters");
  traitMethod(binding.owner,fn,owner,params.expr,early);
  const ctx=scope.find(rooted?["crate",params.context]:[params.context]);
  const statement=!early&&params.expr==="Stmt"&&!params.module;
  const expression=!early&&params.expr==="Expr"&&!params.module;
  requireMatch(early||statement||expression||params.module,"input path");
  requireMatch(expression||!d.uses.some(u=>u.selfImport),"module self import");
  requireMatch(!after.length||(statement||early)&&!qualified&&!rooted,"postfix helper");
  const input=scope.find(early||statement||expression?[params.expr]:[params.module,params.expr]);
  requireMatch(input?.kind==="struct"&&input.name===params.expr&&
    input.owner===binding.owner.find([early?"rustc_ast":"rustc_hir",params.expr])?.owner&&ctx?.name===(early?"EarlyContext":"LateContext")&&
    ctx.owner===binding.owner.find([ctx.name])?.owner,"method types");
  const node=!early&&params.expr==="Expr";
  requireMatch(!functions.length||node&&!qualified&&!rooted,"local helpers");
  if(!early&&params.expr==="TraitItem"&&params.module&&method.rest().includes("emit_node_span_lint")){
    requireMatch(!qualified&&!rooted&&!functions.length&&!symbols&&keys.length===1&&table.used.size===2&&!native.size&&!table.freezes,"trait item visitor");
    const body=method.group("{");method.done();c.done();
    return traitItemLint(index,compat,input.owner,owner,ctx.owner,()=>table.publish("pass",false).spec,
      {key,name,fn,trait,params,docs,notes,def,body},d.uses,lifetime);
  }
  if(!node||functions.length||expression){
    const imports=d.uses.map(u=>scope.find(u.path));
    requireMatch(imports.some(b=>b?.kind==="trait"&&b.name==="LintContext"&&b.owner===ctx.owner),"context trait");
    const cg=ctx.owner.source().tokens;
    requireMatch(has(cg,early?"impl LintContext for EarlyContext<'_> {":"impl<'tcx> LintContext for LateContext<'tcx> {")&&
      has(cg,"fn emit_span_lint<S: Into<MultiSpan>>(&self, lint: &'static Lint, span: S, decorator: impl for<'a> Diagnostic<'a>,)"),"span emission");
  }
  if(adjustment){
    requireMatch(expression&&!rooted&&!qualified&&!symbols&&!functions.length&&keys.length===1&&
      table.used.size===2&&!native.size&&!table.freezes,"expression adjustment");
    const body=method.group("{");method.done();
    return adjustmentLint(index,compat,input.owner,owner,ctx.owner,()=>table.publish("pass",false).spec,
      {key,name,fn,trait,params,docs,notes,def,body},d.uses,c.rest());
  }
  if(symbols){
    requireMatch(!early&&!qualified&&!rooted&&params.module&&params.expr==="LetStmt"&&!functions.length&&
      !after.length&&table.used.size===2&&!native.size&&!table.freezes,"pattern walker");
    const body=method.group("{");method.done();c.done();
    return patternLint(index,compat,input.owner,ctx.owner,()=>table.publish("pass",false).spec,
      {name,trait,keys,statics,notes,fn,params,body},symbols,d.uses);
  }
  requireMatch(keys.length===1||expression,"shared lint visitor");
  if(generic){
    requireMatch(node&&params.module&&!rooted&&!qualified&&!functions.length&&table.used.size===2&&!table.freezes,"generic helper");
    const body=method.group("{");method.done();
    return suggestionLint(index,compat,input.owner,ctx.owner,()=>table.publish("pass",false).spec,
      {key,name,fn,trait,params,docs,notes,def,body},d.uses,c,[...native]);
  }
  if(expression){
    requireMatch(!rooted&&!qualified&&!functions.length&&!after.length&&table.used.size===2&&!native.size&&!table.freezes,"expression callback");
    const body=method.group("{");method.done();c.done();
    if(statics.length>1)return literalLint(index,compat,input.owner,owner,ctx.owner,()=>table.publish("pass",false).spec,
      {key,name,fn,trait,params,docs,notes,def,body},d.uses,statics,keys);
    if(body.includes("expr_adjustments"))return callLint(index,compat,input.owner,owner,ctx.owner,()=>table.publish("pass",false).spec,
      {key,name,fn,trait,params,docs,notes,def,body},d.uses);
    return borrowLint(index,compat,input.owner,owner,ctx.owner,()=>table.publish("pass",false).spec,
      {key,name,fn,trait,params,docs,notes,def,body},d.uses);
  }
  if(c.peek()==="#"){
    requireMatch(resolve&&node&&!qualified&&!rooted&&!after.length&&!functions.length&&table.used.size===2&&!native.size&&!table.freezes,"local diagnostics");
    const body=method.group("{");method.done();
    return closureLint(index,compat,input.owner,owner,ctx.owner,()=>table.publish("pass",false).spec,
      {key,name,fn,trait,params,docs,notes,def,body},d.uses,c.rest(),resolve);
  }
  c.done();
  if(early&&after.length){
    requireMatch(early&&!rooted&&!qualified&&!functions.length&&after.length===1&&table.used.size===2&&!native.size&&!table.freezes,"block helper");
    const body=method.group("{");method.done();
    return blockLint(index,compat,input.owner,owner,()=>table.publish("pass",false).spec,
      {key,name,fn,trait,params,docs,notes,def,body},d.uses,after[0]);
  }
  const local=!early&&params.expr==="LetStmt";
  requireMatch(!local||!qualified,"local trait import");
  requireMatch(keys.length===1,"single callback declaration");
  const handler=statement?new StatementBody(index,key,params,input.owner,ctx.owner,after):
    functions.length?new FunctionBody(scope,key,params,input.owner,ctx.owner,functions):
    local?new LocalBody(scope,key,params,input.owner,ctx.owner,rooted):
    early?new EarlyBody(scope,key,params,input.owner):
    node?new Handler(scope,key,params):
    new ItemHandler(index,key,params,input.owner,ctx.owner,d.uses,qualified);
  const body=handler.block(method.group("{"));method.done();
  const module=early||statement?params.expr:params.module;
  const names=[key,name,module,params.context,trait,...handler.diags.keys(),
    "Lint","Level","declare_lint_pass","matchesTag","record","BytePos"];
  requireMatch(new Set(names).size===names.length,"duplicate output name");
  const extended=table.used.size>2;
  if(extended)requireMatch(table.used.size===4&&table.used.has("edition_semantics_change")&&table.used.has("Edition"),"edition defaults");
  const provider=table.publish(extended?"future":"pass",extended);
  const runtime=!node||functions.length?["declare_lint_pass","record"]:["declare_lint_pass","matchesTag","record","BytePos"];
  if(handler instanceof StatementBody||handler instanceof FunctionBody)runtime.push(...handler.runtime);
  runtime.push(...native);
  if(handler instanceof ItemHandler){
    if(handler.unit)runtime.splice(runtime.indexOf("record"),1);
    runtime.unshift(...handler.macros);
    runtime.push(...handler.runtime);
  }
  if(table.freezes)runtime.push("$freeze");
  if(handler instanceof LocalBody)runtime.push(...handler.runtime);
  if(handler instanceof EarlyBody||handler instanceof LocalBody)handler.publish(index);
  const inputs=index.inputs(scope,handler.inputs(trait,fn,provider.spec));
  if(handler instanceof StatementBody)handler.publish(index,inputs);
  const imported=[
    'import { '+[...table.used].join(", ")+' } from '+JSON.stringify(provider.spec)+';',
    'import { '+runtime.join(", ")+' } from '+JSON.stringify(compat)+';',
  ];
  if(handler instanceof ItemHandler){
    const order=d.uses.map(u=>u.local);
    const at=order.indexOf(tokens[i]);
    const before:Row=[];
    for(const [id,line] of handler.imports){
      (order.indexOf(id)<at?before:imported).push(line);
    }
    imported.unshift(...before);
  }
  const ns=qualified&&handler instanceof ItemHandler?"crate.":"";
  const qualifiers=ns?["crate"]:[params.context,trait];
  let typeHead="{ "+[module,...qualifiers,...handler.diags.keys()].join(", ")+" }";
  if(handler instanceof LocalBody){
    imported.unshift("import * as "+module+" from "+JSON.stringify(handler.spec)+";");
    typeHead="{ "+[...handler.diags.keys(),rooted?"crate":params.context,trait].join(", ")+" }";
  }
  if(handler instanceof EarlyBody){
    const ordered=d.uses.map(u=>u.local);
    const ast=ordered.filter(id=>["Expr","MethodCall","LitKind","ExprKind","UnOp"].includes(id));
    requireMatch(ast.length===5&&ordered.includes(trait)&&ordered.includes(params.context)&&
      [...handler.diags.keys()].every(id=>ordered.includes(id)),"AST imports");
    imported.unshift("import { "+ast.join(", ")+" } from "+JSON.stringify(handler.astSpec)+";");
    typeHead="{ "+ordered.filter(id=>id===trait||id===params.context||handler.diags.has(id)).join(", ")+" }";
  }
  let bindings="import type "+typeHead+" from "+JSON.stringify(inputs)+";";
  if(handler instanceof StatementBody)bindings=handler.imports(d.uses.map(u=>u.local),trait);
  if(handler instanceof FunctionBody||handler instanceof ItemHandler&&(handler.modules.size||handler.tagged.size)){
    const types=[module,...qualifiers,...handler.diags.keys()];
    if(handler instanceof FunctionBody)types.push("Ty","Span");
    const tagged=handler instanceof ItemHandler&&handler.tagged.size>0;
    const values=handler.modules;
    const ids=d.uses.map(u=>u.local).filter(id=>types.includes(id)||values.has(id));
    requireMatch(ids.length===types.length+values.size,"diagnostic and symbol modules");
    const lines=["export type { "+types.filter(id=>!tagged||id!==module).join(", ")+" } from "+JSON.stringify(inputs)+";"];
    if(tagged){
      const tags=[...handler.tagged].map(([id,tag])=>id+": "+JSON.stringify(tag)).join(", ");
      lines.push("export namespace "+module+" {",
        "    export type Item = import("+JSON.stringify(inputs)+")."+module+".Item;",
        "    export const def = { Res: { "+tags+" } } as const;",
        "}");
    }
    for(const [id,entries] of values){
      requireMatch(!names.includes(id)&&!runtime.includes(id),"unique module "+id);
      lines.push("export const "+id+" = { "+[...entries].map(([k,v])=>k+": "+JSON.stringify(v)).join(", ")+" } as const;");
    }
    index.provide(scope,"imports",lines.join("\n")+"\n");
    const specs=ids.map(id=>values.has(id)||tagged&&id===module?id:"type "+id);
    bindings="import { "+specs.join(", ")+" } from "+JSON.stringify(index.relative(scope,"imports"))+";";
  }
  return [
    ...imported,bindings,
    "",...(handler instanceof ItemHandler?handler.constants:[]),...docs,def,"",...notes,...(handler instanceof FunctionBody?handler.functions:[]),
    pass.header+" implements "+ns+trait+" {",
    "    "+pass.members[0],
    "    "+fn+"("+params.cx+": "+(local&&rooted?"crate.":ns)+params.context+", "+params.arg+": "+(early||statement?"":module+".")+params.expr+") {",
    indent(indent(body)),"    }","}","",...(handler instanceof StatementBody?handler.functions:[])
  ].join("\n");
}

function visitorPass(tokens:Row,index:()=>RecordIndex,compat:string,resolve?:ResolveUse){
  if(!tokens.includes("emit_node_span_lint")&&!tokens.includes("emit_span_lint")||!tokens.includes("impl")||!tokens.includes("!")||!tokens.includes("use")||
    !tokens.some((t,i)=>t==="!"&&tokens[i+1]==="{"))return;
  try{
    let at=0;while(tokens[at]?.startsWith("//!"))at++;
    return [...tokens.slice(0,at),render(tokens.slice(at),index(),compat,resolve)].join("\n");
  }
  catch(e){if(!(e instanceof SyntaxError))throw e;}
}

export function lintPass(tokens:Row,index:()=>RecordIndex,compat:string,resolve?:ResolveUse){
  const handled=visitorPass(tokens,index,compat,resolve);
  if(handled||!resolve||!tokens.includes("impl")||!tokens.includes("!")||
     !tokens.some(t=>t==="declare_lint_pass"||t==="impl_lint_pass"))return handled;
  try{return bodyLints(tokens,index(),compat,resolve);}
  catch(e){if(!(e instanceof SyntaxError))throw e;}
}
