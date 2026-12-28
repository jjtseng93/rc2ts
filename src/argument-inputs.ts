// Check the locked package and the two iterator layers. shell-style args
// must use the language accepted by shlex, never a process shell.
import {includes} from "./clock-inputs";
import {sameBinding} from "./input-shapes";
import type {RecordScope} from "./record-index";
import {ensure} from "./sequence-expr";

export function argumentInputs(s:RecordScope,session:string){
  for(const [path,external] of [
    ["env::args_os","std::env::args_os"],["fs::read_to_string","std::fs::read_to_string"],
    ["fmt::Display","core::fmt::Display"],["fmt::Formatter","core::fmt::Formatter"],
    ["error::Error","core::error::Error"],["io::Error","core::io::error::Error"],
    ["io::ErrorKind","core::io::error::ErrorKind"],
  ])ensure(s.find(path.split("::"))?.external===external);
  const dcx=s.find(["EarlyDiagCtxt"]);
  ensure(dcx?.owner.local&&dcx.kind==="struct"&&sameBinding(s.find([session,dcx.name]),dcx));
  const guaranteed=dcx.owner.find(["ErrorGuaranteed"]);
  ensure(guaranteed?.owner.local&&guaranteed.kind==="struct"&&
    includes(dcx.owner.source().tokens,"pub struct EarlyDiagCtxt {dcx:DiagCtxt,}")&&
    includes(dcx.owner.source().tokens,"pub fn early_err(&self,msg:impl Into<DiagMessage>)->ErrorGuaranteed{self.dcx.handle().err(msg)}")&&
    includes(guaranteed.owner.source().tokens,"pub fn raise_fatal(self)->!{FatalError.raise()}"));
  const words=s.find(["shlex","split"]),bytes=s.find(["shlex","bytes","split"]);
  ensure(words?.kind==="fn"&&bytes?.kind==="fn"&&words.owner.registry===bytes.owner.registry&&
    words.owner.registry?.startsWith("shlex-2.")&&words.owner.id==="shlex"&&bytes.owner.id==="shlex::bytes");
  const entry=words.owner.packageTokens?.(),parser=bytes.owner.packageTokens?.();
  ensure(entry&&parser&&includes(entry,"pub fn split(in_str:&str)->Option<Vec<String>>{let mut shl=Shlex::new(in_str);let res=shl.by_ref().collect();if shl.had_error{None}else{Some(res)}}")&&
    includes(entry,"Self(bytes::Shlex::new(in_str.as_bytes()))")&&
    includes(entry,"self.0.next().map(|byte_word|{unsafe{String::from_utf8_unchecked(byte_word)}})")&&
    includes(parser,String.raw`' '|'\t'|'\n'=>{}, '#' => { while let Some(ch2)=self.next_char(){if ch2 as char=='\n'{break;}} }`)&&
    includes(parser,String.raw`if ch2!=b'\n'{result.push(ch2);}`)&&
    includes(parser,String.raw`'$'|'\x60'|'"'|'\\'=>{result.push(ch3);},'\n'=>{},_=>{result.push(b'\\');result.push(ch3);}`.replace("\\x60","\x60"))&&
    includes(parser,String.raw`'\''=>{return Ok(());},_=>{result.push(ch2);}`));
}
