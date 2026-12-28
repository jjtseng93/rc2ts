// Resolve the diagnostic helper and translate its actual message templates.
// The source of the allow-list is the defining module, not a host constant.
import type {Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {decl} from "./receiver-types";
import {stringToken} from "./record-code";
import type {RecordIndex,RecordScope} from "./record-index";
import {requireShape,type Capture} from "./record-repetitions";
import {binding} from "./flow-bindings";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";
import {groupEnd} from "./rust";

const quote=JSON.stringify;
export function diagnosticError(ctx:RecordIndex,s:RecordScope){
  const error=binding(s,"span_err","fn"),owner=error.owner,f=decl(error);
  const use="use proc_macro::{Diagnostic, Level, MultiSpan};";
  signature(owner,use);
  for(const name of ["Diagnostic","Level","MultiSpan"]){
    need(owner.find([name])?.external==="proc_macro::diagnostic::"+name,"proc_macro diagnostic import");
  }
  need(f.vis==="crate"&&f.attrs.length===1&&f.attrs[0].join("")==="must_use"&&owner.prelude("format"),"span error declaration");
  const a:Capture=Object.create(null);
  const messages=check(f.row.slice(f.start),a,
    'fn span_err<@T:Into<String>>(@sp:impl MultiSpan,@msg:@T)->Diagnostic{Diagnostic::spanned(@sp,Level::Error,format!("$0",@msg.into()))}');
  need(messages.length===1&&messages[0].split("{}").length===2&&!/[{}]/.test(messages[0].replace("{}","")),"span error format");
  const ts=[
    'import { Diagnostic, Level, MultiSpan, format } from "@rc2ts/host";',
    'export function span_err<'+a.T+' extends string>('+a.sp+': MultiSpan, '+a.msg+': '+a.T+'): Diagnostic {',
    '    return Diagnostic.spanned('+a.sp+', Level.Error, format('+quote(messages[0])+', '+a.msg+'));',
    '}',''
  ].join("\n");
  checkSimilarity(owner.id+"::span_err",use+"pub(crate) "+f.row.slice(f.start).join(" "),ts);
  return ctx.provide(owner,error.name,ts);
}

function check(row:Row,names:Capture,pattern:string){
  const values:Row=[];
  const tokens=row.map(t=>{
    const value=stringToken(t);
    if(value===undefined)return t;
    values.push(value);
    return quote("$"+(values.length-1));
  });
  requireShape(tokens,pattern,names);
  return values;
}

function allowed(s:RecordScope,id:string){
  const {tokens}=s.source();
  const i=tokens.findIndex((t,i)=>t==="const"&&tokens[i+1]===id);
  need(i>=0,"message allowance");
  requireShape(tokens.slice(i,i+10),'const @id:&[&str]=&',{id});
  const stop=groupEnd(tokens,i+10);
  need(tokens[i+10]==="["&&tokens[stop]===";","list of strings");
  const words:Row=[];
  for(let j=i+11;j<stop-1;j+=2){
    const value=stringToken(tokens[j]);
    need(value!==undefined&&tokens[j+1]===",","string in message allowance");
    words.push("    "+quote(value)+",");
  }
  return {source:tokens.slice(i,stop+1).join(" "),code:"const "+id+": readonly str[] = [\n"+words.join("\n")+"\n];"};
}

export function checks(s:RecordScope,a:Capture){
  const style=decl(binding(s,a.style,"fn")),layout=decl(binding(s,a.layout,"fn"));
  need(!style.attrs.length&&!layout.attrs.length&&!style.vis&&!layout.vis&&s.prelude("format"),"message verification");
  const b:Capture={style:a.style};
  const [empty,expect,caps,dot,dots,period]=check(style.row,b,
    'fn @style(@sp:Span,@text:&str){let Some(@word)=@text.split_whitespace().next() else{'+
    'span_err(@sp.unwrap(),"$0").emit();return;};let @ch=@word.chars().next().expect("$1");'+
    'if @ch.is_uppercase()&&!@allow.contains(&@word){span_err(@sp.unwrap(),"$2").emit();return;}'+
    'if @text.ends_with("$3")&&!@text.ends_with("$4"){span_err(@sp.unwrap(),"$5").emit();return;}}');
  const {allow,word,ch,sp,text}=b,table=allowed(s,allow);
  const head=[
    'function '+a.style+'('+sp+': Span, '+text+': str) {',
    '    let '+word+' = '+text+'.match(/\\P{White_Space}+/u)?.[0];',
    '    if (!'+word+') {',
    '        span_err('+sp+'.unwrap(), '+quote(empty)+').emit();',
    '        return;',
    '    }',
    '    let '+ch+' = '+word+'.codePointAt(0);',
    '    if ('+ch+' === undefined) throw Error('+quote(expect)+');',
    '    if (/\\p{Uppercase}/u.test(String.fromCodePoint('+ch+')) && !'+allow+'.includes('+word+')) {',
    '        span_err('+sp+'.unwrap(), '+quote(caps)+').emit();',
    '        return;',
    '    }',
    '    if ('+text+'.endsWith('+quote(dot)+') && !'+text+'.endsWith('+quote(dots)+')) {',
    '        span_err('+sp+'.unwrap(), '+quote(period)+').emit();',
    '        return;',
    '    }',
    '}'
  ];
  const c:Capture={layout:a.layout};
  const [prefix,needle,format,badIndent]=check(layout.row,c,
    'fn @layout(@attr:Span,@sp:Span,@text:&str){ let @start=@attr.unwrap().column()-1;'+
    'for @line in @text.lines().skip(1){if @line.is_empty(){continue;}'+
    'if @line.trim().starts_with("$0")&&@line.contains(&"$1"){continue;}'+
    "let @count=@line.chars().take_while(|@chr|*@chr==' ').count();"+
    'if @count<@start{span_err(@sp.unwrap(),format!("$2"),).emit();return;}'+
    'if @count%4!=0{span_err(@sp.unwrap(),"$3").emit();return;}}}');
  const {line,count,start}=c;
  const pattern=format.replace("{"+count+"}","{}").replace("{"+start+"}","{}");
  need(format.indexOf("{"+count+"}")>=0&&format.indexOf("{"+count+"}")<format.indexOf("{"+start+"}")&&
    !/[{}]/.test(pattern.replace("{}","").replace("{}","")),"indent formatting");
  const tail=[
    'function '+a.layout+'('+c.attr+': Span, '+c.sp+': Span, '+c.text+': str) {',
    '    let '+start+' = '+c.attr+'.unwrap().column() - 1;',
    '    for (const '+line+' of '+c.text+'.split(/\\r?\\n/).slice(1)) {',
    '        if (!'+line+') continue;',
    '        if (str.trim('+line+').startsWith('+quote(prefix)+') && '+line+'.includes('+quote(needle)+')) continue;',
    '        let '+count+' = 0;',
    '        while ('+line+'['+count+'] === " ") '+count+'++;',
    '        if ('+count+' < '+start+') {',
    '            span_err('+c.sp+'.unwrap(), format('+quote(pattern)+', String('+count+'), String('+start+'))).emit();',
    '            return;',
    '        }',
    '        if ('+count+' % 4 !== 0) {',
    '            span_err('+c.sp+'.unwrap(), '+quote(badIndent)+').emit();',
    '            return;',
    '        }',
    '    }',
    '}'
  ];
  return {source:[table.source,style.row.join(" "),layout.row.join(" ")],code:[table.code,"",...head,"",...tail]};
}
