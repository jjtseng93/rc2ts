// Project arrays of character metadata and token values from their actual
// tuple declarations. Keep duplicate rows and source order (find is first).
import type {Entry} from "./associated-impl-syntax";
import {literal} from "./byte-scans";
import {binding} from "./flow-bindings";
import {parts,type Row} from "./item-syntax";
import {decl} from "./receiver-types";
import {indent,stringToken} from "./record-code";
import {recordFields,typeName} from "./record-fields";
import {attributes,type RecordIndex,type RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import {groupEnd} from "./rust";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";
export const lexerRuntime="@rc2ts/lexer";

function quoted(t:string){
  const s=stringToken(t);
  need(s!==undefined,"expected a string");
  return JSON.stringify(s);
}
function constructor(scope:RecordScope,r:Row){
  if(shape(r,"None"))return "null";
  const unit=shape(r,"Some(token::@kind)");
  const pair=unit??shape(r,"Some(token::@kind(kw::@symbol,token::IdentKind::@mode))");
  need(pair,"expected optional token constructor");
  const variant=scope.variant(["token",pair.kind]);
  need(variant?.name==="TokenKind"&&variant.owner===scope.find(["token","TokenKind"])?.owner,"token variant");
  const kind="token."+typeName(pair.kind);
  const d=decl(binding(variant.owner,variant.name,"enum"));
  const arms=parts(d.row.slice(d.start+3,-1)).map(e=>e.slice(attributes(e).end));
  const arm=arms.find(e=>e[0]===pair.kind);
  need(arm,"missing token constructor");
  if(unit){
    need(arm.length===1,"expected a unit token");
    return kind;
  }
  const id=scope.variant(["token","IdentKind",pair.mode]),sym=scope.find(["kw",pair.symbol]);
  need(id?.owner===variant.owner&&id.name==="IdentKind"&&sym?.symbolValue!==undefined,"identifier payload");
  need(shape(arm.slice(1),"(Symbol,IdentKind)"),"expected an identifier pair");
  return "new TokenPair("+kind+", kw."+typeName(pair.symbol)+", IdentKind."+typeName(pair.mode)+")";
}

export function rows(scope:RecordScope,{d,kind,at}:Entry,notes:(n:number)=>Row){
  const {row,start,attrs}=d,open=row.indexOf("=",start)+2;
  need(attrs.every(a=>shape(a,"rustfmt::skip"))&&row[open-1]==="&"&&row[open]==="["&&groupEnd(row,open)===row.length-1,"immutable tuple slice");
  const name=typeName(row[start+1]),ty=row.slice(start+2,open-2);
  const characters=shape(ty,":&[(char,&str,&str)]");
  need((kind==="static"||kind==="const")&&(characters||shape(ty,":&[(&str,&str,Option<token::TokenKind>)]")),"lookup table type");
  const text:Row=[];
  let index=open+1;
  for(const entry of parts(row.slice(open+1,-2),true)){
    need(entry[0]==="("&&groupEnd(entry,0)===entry.length,"tuple initializer");
    const [a,b,c,...more]=parts(entry.slice(1,-1),true);
    need(a?.length===1&&b?.length===1&&c&&!more.length,"triple initializer");
    const key=characters?literal(a[0]):quoted(a[0]);
    if(characters)need(c.length===1,"expected str literal");
    const value=characters?quoted(c[0]):constructor(scope,c);
    text.push(...notes(at+index+1),"["+key+", "+quoted(b[0])+", "+value+"],");
    index+=entry.length+1;
  }
  const fields=characters?"char, static_str, static_str":"static_str, static_str, Option<TokenKindValue>";
  const code=(d.vis?"export ":"")+"const "+name+": readonly (readonly ["+fields+"])[] = [\n"+indent(text.join("\n"))+"\n];";
  return {name,characters:!!characters,code};
}

type Role="Span"|"string"|"static_str";
export type Schema=Map<string,Map<string,Role>>;

// This is a data-only projection. The diagnostic macro is deliberately not
// exported as a method: a caller needing that impl must resolve it separately.
export function suggestion(scope:RecordScope,name:string){
  const b=binding(scope,name,"enum"),d=decl(b),{row,start}=d;
  need(b.owner.find(["Span"])?.owner===scope.find(["Span"])?.owner&&b.owner.prelude("String")&&b.owner.primitive("str"),"diagnostic field types");
  need(d.attrs.length===1&&shape(d.attrs[0],"derive(Subdiagnostic)")&&b.owner.find(["Subdiagnostic"])?.kind==="trait"&&row[start+2]==="{","derived diagnostic data");
  const schema:Schema=new Map(),types:Row=[];
  for(const entry of parts(row.slice(start+3,-1))){
    const {attrs,end}=attributes(entry);
    need(attrs.length===1&&attrs[0][0]==="suggestion"&&attrs[0][1]==="("&&groupEnd(attrs[0],1)===attrs[0].length,"suggestion metadata");
    const tag=typeName(entry[end]);
    need(!schema.has(tag)&&entry[end+1]==="{"&&groupEnd(entry,end+1)===entry.length,"named diagnostic record");
    const body=entry.slice(end+2,-1),marked=parts(body).filter(r=>attributes(r).attrs.length);
    need(marked.length===1&&shape(marked[0],"#[primary_span] @id:Span"),"missing primary span");
    const fields=recordFields(body,a=>!!shape(a,"primary_span"));
    const roles=new Map<string,Role>(),lines=['tag: '+JSON.stringify(tag)+","];
    for(const {name:key,type,vis,initial} of fields.values()){
      const t=type.join("");
      need(!vis&&!initial&&key!=="tag"&&["Span","String","&'staticstr"].includes(t),"unsupported suggestion member");
      const role=t==="Span"?"Span":t==="String"?"string":"static_str";
      roles.set(key,role);
      if(marked[0][attributes(marked[0]).end]===key)lines.push("// #[primary_span]");
      lines.push(typeName(key)+": "+role+",");
    }
    schema.set(tag,roles);
    const attr=attrs[0].join(" ").replace(/[\r\n\u2028\u2029]/g,"$&    // ");
    types.push("    // #["+attr+"]\n    {\n"+indent(indent(lines.join("\n")))+"\n    }");
  }
  const ts='import type { Span, static_str } from "'+lexerRuntime+'";\n// #[derive(Subdiagnostic)]\nexport type '+name+' =\n'+types.join(" |\n")+";\n";
  checkSimilarity(b.owner.id+"::"+name,row.join(" "),ts);
  return {schema,provide:(ctx:RecordIndex)=>ctx.provide(b.owner,"data."+name,ts)};
}
