// Lower ordered style updates. Independent conditions must remain independent:
// multiple rules can apply and a later foreground supersedes the earlier one.
import {ident,literal} from "./byte-scans";
import {type Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {stringArg} from "./option-helpers";
import {indent} from "./record-code";
import {memberName} from "./record-fields";
import {rustTokens} from "./rust";
import {ensure} from "./sequence-expr";
import {styleInputs} from "./style-inputs";
import type {ResolveUse} from "./use";

export function styleWriter(tokens:Row,resolver:ResolveUse,compat:string){
  if(!resolver.recordIndex||!["fg_color","anstyle","write","effects"].every(t=>tokens.includes(t)))return;
  const c=new MethodSyntax(tokens),lines:Row=[];
  function notes(out:Row){while(c.peek()?.startsWith("//"))out.push(c.take());}
  notes(lines);
  if(!c.accept(...rustTokens("use std::io::{self,Write};use anstyle::{AnsiColor,Color,Effects,Style};")))return;
  c.need("use");const lexer=ident(c);
  c.need("::","{","LiteralKind",",");const strip=ident(c);c.need(",");const tokenize=ident(c);c.need("}",";");
  ensure(resolver.standardPrelude?.([],["write","Ok","Vec","Default","Some"],[]));
  const api=styleInputs(resolver.recordIndex(),lexer,strip,tokenize);
  lines.push('import { type bool, type Vec, type u8, str, type usize, type Result, Ok, Some, AnsiColor, Color, Effects, Style, write_ansi as write } from '+JSON.stringify(compat)+';',
    'import { LiteralKind, '+strip+', '+tokenize+', TokenKind, FrontmatterAllowed } from '+JSON.stringify(api.spec)+';',"");
  const tables=new Set<string>(),colors=new Set<string>();
  function ansi(){
    c.need("AnsiColor","::");return api.color(ident(c));
  }
  notes(lines);
  while(c.accept("const")){
    const id=ident(c);ensure(!colors.has(id)&&!tables.has(id));c.need(":");
    if(c.accept("AnsiColor")){
      c.need("=");lines.push("const "+id+": AnsiColor = "+ansi()+";");colors.add(id);
    }else{
      c.need("&","'","static","[","&","str","]","=","&","[");tables.add(id);
      const body:Row=[];
      while(!c.accept("]")){
        if(c.peek().startsWith("//"))notes(body);
        else {body.push(stringArg(c)+",");c.need(",");}
      }
      lines.push("const "+id+": readonly str[] = [",indent(body.join("\n")),"];","");
    }
    c.need(";");notes(lines);
  }
  c.need("pub","fn");const entry=ident(c);
  function header(receiver:boolean){
    c.need("(");if(receiver)c.need("&","mut","self",",");
    const code=ident(c);c.need(":","&","str",",");const buf=ident(c);
    c.need(...rustTokens(":&mut Vec<u8>)->io::Result<()>{"));
    return {code,buf,params:"("+code+": str, "+buf+": Vec<u8>): Result<void, never> {"};
  }
  const free=header(false);c.need("let","mut");const local=ident(c);c.need("=");const type=ident(c);
  c.need("::","default","(",")",";",local,".");const method=ident(c);
  c.need("(",free.code,",",free.buf,")","}");
  lines.push("export function "+entry+free.params,"    const "+local+" = "+type+".default();",
    "    return "+local+"."+method+"("+free.code+", "+free.buf+");","}","");
  notes(lines);c.need("#","[","derive","(","Default",")","]","pub","struct",type,"{");
  lines.push("export class "+type+" {");
  const fields:Row=[];notes(fields);
  const flag=ident(c);c.need(":","bool",",");fields.push("private "+flag+": bool = false;");
  notes(fields);const offset=ident(c);c.need(":","usize",",","}","impl",type,"{");
  fields.push("private "+offset+": usize = 0;","static default(){return new "+type+"();}","");
  notes(fields);c.need("pub","fn");const factory=memberName(c.take());ensure(factory!=="default"&&factory!=="prototype");
  c.need("(",")","->","Self","{","Self","::","default","(",")","}");
  fields.push("static "+factory+"(){return "+type+".default();}","");notes(fields);
  c.need("pub","fn",method);const {code,buf,params}=header(true);
  fields.push(method+params);
  c.need("use",lexer,"::","TokenKind",";");
  const block:Row=["const self = this;"];notes(block);
  c.need("let");const start=ident(c);c.need("=",strip,"(",code,")",".","unwrap_or","(","0",")",";");
  c.need("let");const input=ident(c);c.need("=","&",code,"[",start,"..","]",";","self",".",offset,"=",start,";");
  c.need("let");const at=ident(c);c.need("=","&","mut","self",".",offset,";","let");const it=ident(c);
  c.need("=",tokenize,"(",input,",",lexer,"::","FrontmatterAllowed","::");
  const mode=ident(c);api.variant([lexer,"FrontmatterAllowed",mode]);c.need(")",";","for");
  const token=ident(c);c.need("in",it,"{","let");const len=ident(c);c.need("=",token,".","len","as","usize",";");
  block.push("const "+start+" = "+strip+"("+code+") ?? 0;","const $chars = str("+code+").chars();",
    "$chars.advance_bytes("+start+");","const "+input+" = $chars.as_str();","self."+offset+" = "+start+";",
    "const "+it+" = "+tokenize+"("+input+", FrontmatterAllowed."+mode+");",
    "for(let "+token+" = "+it+".next(); "+token+" !== null; "+token+" = "+it+".next()){");
  const loop:Row=["const "+at+" = self."+offset+";","const "+len+" = "+token+".len;"];
  notes(loop);c.need("let");const text=ident(c);
  c.need("=","&",code,"[","*",at,"..","*",at,"+",len,"]",";");
  loop.push("const $start = $chars.utf16_offset();","$chars.advance_bytes("+len+");",
    "const "+text+" = "+code+".slice($start, $chars.utf16_offset());");
  function style(value="Style.new()"){
    if(value==="Style.new()")c.need("Style","::","new","(",")");
    else c.need(value);
    c.need(".","fg_color","(","Some","(","Color","::","Ansi","(");
    const color=c.peek()==="AnsiColor"?ansi():ident(c);
    ensure(color.includes(".")||colors.has(color));
    c.need(")",")",")");
    let result=value+".fg_color(Some(Color.Ansi("+color+")))";
    if(c.accept(".")){
      c.need("effects","(","Effects","::","DIMMED",")");result+=".effects(Effects.DIMMED)";
    }
    return result;
  }
  function write(id:string){
    c.need("write","!","(",buf,",",JSON.stringify("{"+id+"}{"+text+"}{"+id+":#}"),")","?",";");
    return "write("+buf+", "+id+", "+text+");";
  }
  function advance(){
    c.need("*",at,"+","=",len,";");return "self."+offset+" = "+at+" + "+len+";";
  }
  c.need("if","self",".",flag,"{","if",text,"!=");const keep=stringArg(c);
  c.need("{","self",".",flag,"=","false",";","}","let");const first=ident(c);c.need("=");
  loop.push("if(self."+flag+"){","    if("+text+" !== "+keep+")self."+flag+" = false;",
    "    const "+first+" = "+style()+";");c.need(";");
  loop.push("    "+write(first),"    "+advance(),"    continue;","}");
  c.need("continue",";","}","match",token,".","kind","{","TokenKind","::");
  const identKind=ident(c);api.variant([lexer,"TokenKind",identKind]);c.need("=>","{","let","mut");
  const current=ident(c);c.need("=","Style","::","new","(",")",";");
  const rules:Row=["let "+current+" = Style.new();"];
  notes(rules);
  while(c.accept("if")){
    let condition:string;
    if(c.accept(text,"=="))condition=text+" === "+stringArg(c);
    else if(c.accept("matches","!","(")){
      if(c.accept(text,","))condition=text+" === "+stringArg(c);
      else{
        c.need(text,".","chars","(",")",".","next","(",")",".","map","(","|");const name=ident(c);
        c.need("|",name,".","is_uppercase","(",")",")",",","Some","(","true",")");
        condition="/^\\p{Uppercase}/u.test("+text+")";
      }
      c.need(")");
    }else if(c.accept(code,"[","*",at,"+",len,"..","]",".","starts_with","(")){
      const ch=literal(c.take());ensure(ch.length===3);c.need(")");
      condition=code+"[$chars.utf16_offset()] === "+ch;
    }else{
      const table=ident(c);ensure(tables.has(table));c.need(".","contains","(","&",text,")");
      condition=table+".includes("+text+")";
    }
    c.need("{");rules.push("if("+condition+"){");
    if(c.accept("if",text,"==")){
      const special=stringArg(c);c.need("{","self",".",flag,"=","true",";","}");
      rules.push("    if("+text+" === "+special+")self."+flag+" = true;");
    }
    c.need(current,"=");rules.push("    "+current+" = "+style(current)+";","}");c.need(";","}");notes(rules);
  }
  rules.push(write(current));c.need("}");
  loop.push("const $kind = "+token+".kind;","if($kind === TokenKind."+identKind+"){",indent(rules.join("\n")),"}");
  notes(loop);c.need("TokenKind","::");const variant=ident(c);
  c.need("{");const payload=ident(c);c.need(",");const ignored=ident(c);
  api.variant([lexer,"TokenKind",variant],payload,ignored);
  c.need(":","_","}","=>","{");
  const literalBlock:Row=[];notes(literalBlock);c.need("let");const selected=ident(c);
  c.need("=","match",payload,"{");const choices:Row=[];
  do{
    c.need("LiteralKind","::");const tag=ident(c);c.need("{");const field=ident(c);
    c.need(":","_","}");api.variant(["LiteralKind",tag],field);
    choices.push(payload+".tag === LiteralKind."+tag);
  }while(c.accept("|"));
  c.need("=>","{");const yes=style();c.need("}","_","=>");const no=style();c.need(",","}",";");
  literalBlock.push("const "+payload+" = $kind."+payload+";",
    "const "+selected+" = "+choices.join(" ||\n    ")+" ?","    "+yes+" : "+no+";",write(selected));
  c.need("}","_","=>","{");const fallback:Row=[];notes(fallback);c.need("let");const other=ident(c);c.need("=");
  fallback.push("const "+other+" = "+style()+";");c.need(";");fallback.push(write(other));
  c.need("}","}");
  loop.push('else if(typeof $kind==="object" && "'+payload+'" in $kind && $kind.tag===TokenKind.'+variant+'){',
    indent(literalBlock.join("\n")),"}else{",indent(fallback.join("\n")),"}",advance());
  c.need("}","Ok","(","(",")",")","}","}");c.done();
  block.push(indent(loop.join("\n")),"}","return Ok(undefined);");
  fields.push(indent(block.join("\n")),"}");
  lines.push(indent(fields.join("\n")),"}","");
  return lines.join("\n").replace(/^ +$/gm,"");
}
