// Translate token factories that quote integer fields from tracked input.
// Follow the registered proc_macro forwarder for const invocations. Require
// an independently translated provider before evaluating its split plan.
import {parts,type Row} from "./item-syntax";
import {binding,componentRecord,componentParser,imports,notes,quotedText,type ComponentRecord} from "./numeric-component";
import {indent} from "./record-code";
import {type RecordScope,type RecordIndex} from "./record-index";
import {shape} from "./record-repetitions";
import {ensure} from "./sequence-expr";

function api(scope:RecordScope){
  ensure(["Some","Option","Result","Box","Ok","Err","format"].every(id=>scope.prelude(id)));
  for(const [path,owner,kind,pkg] of [
    ["Span","proc_macro2","struct","proc-macro2"],
    ["quote","quote","macro","quote"],
    ["syn::Error","syn::error","struct","syn"],
  ]){
    const item=scope.find(path.split("::"));
    ensure(item&&item.owner.id===owner&&item.kind===kind&&item.name===path.split("::").at(-1)&&
      item.owner.registry?.startsWith(pkg+"-")&&/^\d/.test(item.owner.registry.slice(pkg.length+1)));
  }
  ensure(scope.find(["TokenStream"])?.external==="proc_macro::TokenStream"&&
    scope.find(["proc_macro","tracked","env_var"])?.external==="proc_macro::tracked::env_var");
}
export function tokenFactory(tokens:Row,scope:RecordScope){
  const {uses,c}=imports(tokens);
  ensure(uses.size===3&&["TokenStream","Span","quote"].every(k=>uses.has(k)));
  api(scope);
  c.need("pub","(","crate",")","fn");const fn=binding(c);
  c.need("(");const arg=binding(c);c.need(":","TokenStream",")","->","TokenStream","{","let");
  const key=binding(c);c.need("=");const env=quotedText(c);ensure(env&&!/[=\0]/.test(env));
  c.need(";","TokenStream","::","from","(","match");const name=binding(c);
  c.need("::");const tracked=binding(c);
  c.need("(",key,")","{","Ok","(",name);const destructure=parts(c.group("{"));
  c.need(")","=>","quote","!","(");const docs=notes(c);
  c.need("Self");const quote=parts(c.group("{"));
  c.need(")",",","Err","(");const err=binding(c);
  c.need(")","=>","syn","::","Error","::","new","(","Span","::","call_site","(",")",",","format","!","(");
  const pattern=quotedText(c);
  ensure(key!==err&&pattern.match(/\{[^{}]*\}/g)?.join("")==="{"+key+"}{"+err+"}");
  const fmt=pattern.replace("{"+key+"}","{}").replace("{"+err+"}","{}");
  ensure(!/[{}]/.test(fmt.replaceAll("{}","")));
  c.need(")",")",".","into_compile_error","(",")",",","}",")","}");
  const r=componentRecord(c,scope,false);
  ensure(r.name===name&&r.names.length===quote.length&&quote.length===destructure.length);
  const names=r.names.join(", ");
  const fields=r.fields.map(({id,ty},i)=>{
    ensure(shape(destructure[i],"@id",{id})&&shape(quote[i],"@id:#@id",{id}));
    return id+": ${"+id+"}"+ty;
  });
  c.need("impl",name,"{","fn",tracked,"(");const param=binding(c);
  c.need(":","&","str",")","->","Result","<","Self",",","Box","<","dyn","std","::","error","::","Error",">",">","{","let");
  const value=binding(c);
  c.need("=","proc_macro","::","tracked","::","env_var","(",param,")","?",";","Self","::");
  const method=binding(c);
  c.need("(","&",value,")",".","ok_or_else","(","||","format","!","(");
  const invalid=quotedText(c);ensure(invalid.includes("{:?}")&&!/[{}]/.test(invalid.replace("{:?}","")));
  c.need(",",value,")",".","into","(",")",")","}");
  const parser=componentParser(c,r,true);c.need("}");c.done();
  ensure(parser.id===method&&method!==tracked&&new Set([fn,name,arg,key,err]).size===5);
  const ts=[
    'import { TokenStream, proc_macro, Span, quote, syn, format, '+r.types.join(", ")+', str, Option, Some, Result, Box, Err, none } from "@rc2ts/compat";',"",
    "export function "+fn+"("+arg+": TokenStream): TokenStream {",
    "    let "+key+" = "+JSON.stringify(env)+";",
    "    let result = "+name+"."+tracked+"("+key+");",
    "    if (result.ok) {",
    "        let { "+names+" } = result.value;",
    ...docs.map(s=>indent(indent(s))),
    "        return TokenStream.from(quote(`Self { "+fields.join(", ")+" }`));",
    "    }","    let "+err+" = result.error;",
    "    return syn.Error.new(Span.call_site(), format("+JSON.stringify(fmt)+", "+key+", "+err+")).into_compile_error();",
    "}","",r.header,
    "    static "+tracked+"("+param+": str): Result<Self, Box<string>> {",
    "        let "+value+" = proc_macro.tracked.env_var("+param+");",
    "        if (!"+value+".ok) return Err("+value+".error);",
    "        return Option(this."+method+"("+value+".value)).ok_or_else(() => format("+JSON.stringify(invalid)+", "+value+".value));",
    "    }","",indent(parser.ts),"}","",
  ].join("\n");
  return {ts,env,fn,r,parser};
}
export function expandComponents(ctx:RecordIndex,id:string,r:ComponentRecord){
  const call=ctx.scope.macro([id]);ensure(call&&call.owner.find(["TokenStream"])?.external==="proc_macro::TokenStream");
  const decl=call.owner.source().items.get(call.name);ensure(decl);
  const path=shape(decl.row,"#[proc_macro] pub fn @id(@arg:TokenStream)->TokenStream{@child::@fn(@arg)}",{id:call.name});
  ensure(path);
  const dep=call.owner.child(path.child);ensure(dep);
  const macro=tokenFactory(dep.source().tokens,dep);
  ensure(macro.fn===path.fn&&macro.r.names.length===r.names.length&&
    r.fields.every((f,i)=>f.id===macro.r.fields[i].id&&f.ty===macro.r.fields[i].ty));
  const loaded=ctx.load(dep);
  ensure(loaded&&loaded.replace(/^\s*\/\/.*$/gm,"").replace(/^\s*\n/gm,"").trim()===macro.ts.replace(/^\s*\n/gm,"").trim());
  const raw=ctx.env.get(macro.env);
  if(raw===undefined)throw SyntaxError("missing tracked environment variable "+macro.env);
  const values=macro.parser.evaluate(raw);
  if(!values)throw SyntaxError("invalid numeric components in "+macro.env);
  return values;
}
