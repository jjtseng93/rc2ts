// A struct built from consecutive unsigned components of a split string.
// Read the split and every ? once. The same plan runs at expansion time
// for a tracked environment variable and in generated runtime methods.
import {ident,literal} from "./byte-scans";
import {Components,none} from "./host-components";
import {parts,type Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {simpleName} from "./option-helpers";
import {indent,stringToken} from "./record-code";
import type {RecordScope} from "./record-index";
import {decodeRustString} from "./unescape";
import {ensure} from "./sequence-expr";
import {readDirective,type Directives} from "./use";

export function binding(c:MethodSyntax){
  const id=simpleName(ident(c));
  ensure(!["Self","Box","fmt","std","TokenStream","Span","quote","proc_macro","syn","format","OnceLock","write","none","constructor","prototype","__proto__","result"].includes(id));
  return id;
}
export function quotedText(c:MethodSyntax){
  const text=stringToken(c.take());ensure(text!==undefined);return text;
}
export function notes(c:MethodSyntax){
  const lines:Row=[];
  while(c.peek()?.startsWith("//"))lines.push(c.take());
  return lines;
}
export function imports(tokens:Row){
  const d:Directives={uses:[],modules:[]};
  let i=0;
  while(tokens[i]==="use")i=readDirective(tokens,i,d);
  const uses=new Map(d.uses.map(u=>[u.local,u]));
  ensure(!d.modules.length&&uses.size===d.uses.length&&d.uses.every(u=>!u.vis&&!u.glob&&!u.extern));
  return {uses,c:new MethodSyntax(tokens.slice(i))};
}
export function componentRecord(c:MethodSyntax,scope:RecordScope,pub:boolean){
  if(pub)c.need("pub");
  c.need("struct");const name=binding(c);
  const fields=parts(c.group("{")).map(row=>{
    const f=new MethodSyntax(row);if(pub)f.need("pub");
    const id=binding(f);f.need(":");const ty=f.take();f.done();
    ensure(scope.primitive(ty)&&["u8","u16","u32"].includes(ty));
    return {id,ty,bits:Number(ty.slice(1)) as 8|16|32};
  });
  const names=fields.map(f=>f.id);
  ensure(fields.length&&new Set(names).size===fields.length&&scope.primitive("str"));
  const types=[...new Set(fields.map(f=>f.ty))];
  const header="type Self = "+name+";\n"+(pub?"export ":"")+"class "+name+" {\n    constructor("+
    fields.map(f=>"public "+f.id+": "+f.ty).join(", ")+") {}";
  return {name,fields,names,types,header};
}
export type ComponentRecord=ReturnType<typeof componentRecord>;
function separator(c:MethodSyntax){
  const token=c.take(),code=literal(token);
  return {code,value:decodeRustString(token.slice(1,-1))};
}
export function componentParser(c:MethodSyntax,r:ComponentRecord,internal:boolean){
  const docs=notes(c),pub=c.accept("pub");
  ensure(!internal||!pub);
  c.need("fn");const id=binding(c);c.need("(");const arg=binding(c);
  c.need(":","&","str",")","->","Option","<","Self",">","{");
  const lines=notes(c);
  c.need("let","mut");const iter=binding(c);c.need("=",arg,".");
  const cut=c.accept("split","(")?separator(c):undefined;
  if(cut)c.need(")",".","next","(",")",".","unwrap","(",")",".");
  c.need("splitn","(");const n=c.take();c.need(",");const sep=separator(c);c.need(")",";");
  ensure(/^[1-9][0-9]*$/.test(n)&&Number.isSafeInteger(Number(n)));
  const input="str("+arg+")"+(cut?".split("+cut.code+").next().unwrap()":"");
  lines.push("let "+iter+" = "+input+".splitn("+n+", "+sep.code+");");
  const defaults=r.fields.map(field=>{
    c.need("let",field.id,"=",iter,".","next","(",")");
    let fallback:string|undefined;
    if(!c.accept("?")){c.need(".","unwrap_or","(");fallback=quotedText(c);c.need(")");}
    c.need(".","parse","(",")",".","ok","(",")","?",";");
    const value=iter+".next()"+(fallback===undefined?"?":".unwrap_or("+JSON.stringify(fallback)+")");
    lines.push("let "+field.id+" = "+value+".parse("+field.bits+").ok();");
    return fallback;
  });
  c.need("Some","(",r.name);
  ensure(parts(c.group("{")).map(p=>p.join("")).join(",")===r.names.join(","));
  c.need(")","}");
  const used=[arg,iter,r.name,...r.names];ensure(new Set(used).size===used.length);
  lines.push("return Some(new "+r.name+"("+r.names.join(", ")+"));");
  const ts=[...docs,(internal?"":pub?"public ":"private ")+"static "+id+"("+arg+": str): Option<Self> {",
    "    try {",indent(indent(lines.join("\n"))),"    } catch (e) { return none(e); }","}"].join("\n");
  return {id,ts,evaluate(text:string){
    const raw=cut?text.split(cut.value,1)[0]:text;
    const seq=new Components(raw,Number(n),sep.value);
    try{
      return r.fields.map((f,i)=>{
        const item=seq.next(),fallback=defaults[i];
        return (fallback===undefined?item:item.unwrap_or(fallback)).parse(f.bits).ok();
      });
    }catch(e){return none(e);}
  }};
}

export function componentImport(types:string[]){
  return 'import { fmt, write, '+types.join(", ")+', str, Option, Some, none, std, OnceLock } from "@rc2ts/compat";';
}

// Share the field validator with the class emitter. Reconstruct the
// constructor from Rust so a stale TS version with different widths or
// a different field order cannot be accepted as the original value type.
export function exportedComponents(scope:RecordScope,name:string,full:string){
  const d=scope.source().items.get(name);
  if(!d||d.vis!=="pub"||d.row[d.start]!=="struct"||d.row[d.start+2]!=="{")return;
  try{
    const c=new MethodSyntax(["pub",...d.row.slice(d.start)]);
    const r=componentRecord(c,scope,true);
    c.done();
    if(name!==r.name||!full.startsWith(componentImport(r.types)+"\n"))return;
    return r.header.slice(r.header.indexOf("export class "));
  }catch(error){if(!(error instanceof SyntaxError))throw error;}
}
