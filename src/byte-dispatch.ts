// cfg_select! may carry several implementations of one dispatch function.
// Keep every guarded kernel, including the unaccelerated fallback. Put
// target features in a separate provider so a build never consults the
// machine running the emitted JavaScript.
import {ByteKernel} from "./byte-kernel";
import {type Row} from "./item-syntax";
import {recordDeclarations,type RecordIndex} from "./record-index";
import {shape} from "./record-repetitions";
import {typeName} from "./record-fields";
import {indent} from "./record-code";
import {scanProjection} from "./utf8-scan";
import {rustTokens,configuredItems,groupEnd,itemEnd} from "./rust";

function check(v:unknown,reason:string):asserts v{
  if(!v)throw SyntaxError("invalid vector dispatch "+reason);
}
const targets=new Map([
  ['any(target_arch="x86",target_arch="x86_64")',{arch:["x86","x86_64"],feature:"sse2",detect:"is_x86_feature_detected"}],
  ['target_arch="loongarch64"',{arch:["loongarch64"],feature:"lsx",detect:"is_loongarch_feature_detected"}]
]);

export function byteDispatch(source:string,getIndex:()=>RecordIndex,cfg:ReadonlySet<string>){
  const notes=new Map<number,Row>(),t:Row=[];
  for(const token of rustTokens(source,"docs")){
    if(!token.startsWith("//"))t.push(token);
    else notes.set(t.length,[...notes.get(t.length)??[],token]);
  }
  const select=t.indexOf("cfg_select");
  if(t.slice(0,5).join(" ")!=="use super :: * ;"||select<5||t[select+1]!=="!"||t[select+2]!=="{")return;
  const ctx=getIndex(),scope=ctx.scope,parent=scope.parent?.();
  check(parent?.local&&!scope.macro(["cfg_select"]),"module");
  let first=5;
  if(t[first]==="#"){
    check(t.slice(first,first+8).join("")==="#[cfg(test)]mod","module cfg");
    check(t[first+9]===";"&&!cfg.has("test"),"active test module");
    first+=10;
  }
  check(t[first]==="pub"&&itemEnd(t,first)===select,"entry");
  const entry=typeName(t[t.indexOf("fn",first)+1]),end=groupEnd(t,select+2);
  check(t[end]==="fn"&&itemEnd(t,end)===t.length,"scalar body");
  const generic=new Set([...cfg].filter(f=>!f.startsWith("target_arch=")));
  const m=recordDeclarations(configuredItems(t,generic).tokens);
  const {ts,h,s,route}=scanProjection(m,parent.source(),entry);
  const funcs=[entry,h.dispatch,s.scan];
  const names=new Set(funcs);
  check(names.size===funcs.length&&m.items.size===funcs.length,"function definitions");
  const helpers=new Set<string>(),features=new Set<string>(),branches:Row=[];
  const {dispatch,p,record,l,m:chars,s:src,scan}=route;
  const signature=(id:string,a:string,b:string,c:string)=>"function "+id+"("+a+": Bytes, "+b+": "+p+"[], "+c+": "+record+"[])";
  const call=scan+"("+src+", "+src+".len(), "+p+".from_u32(0), "+l+", "+chars+");";
  const args=[src,l,chars].join(", ");
  let fallback=false;
  const note=(i:number)=>(notes.get(i)??[]).map(n=>n+"\n").join("");
  for(let i=select+3;i<end-1;){
    const arrow=t.indexOf("=>",i),predicate=t.slice(i,arrow).join("");
    check(!fallback&&arrow>i&&arrow<end&&t[arrow+1]==="{","branch");
    const begin=arrow+2,close=groupEnd(t,arrow+1)-1;
    i=close+1;
    if(t[i]===",")i++;
    check(t[begin]==="fn","dispatch header");
    const after=itemEnd(t,begin),open=t.indexOf("{",begin);
    check(after<=close&&shape(t.slice(begin,open),
      "fn @dispatch(@s:&str,@l:&mut Vec<@p>,@m:&mut Vec<@record>,)",{...route}),"dispatch signature");
    const body=t.slice(open+1,after-1),comment=notes.has(begin)?note(begin):"";
    if(predicate==="_"){
      check(!!branches.length&&after===close&&shape(body,"@scan(@s,@s.len(),@p::from_u32(0),@l,@m,);",{...route}),"fallback");
      branches.push("{\n"+indent(comment+call)+"\n}");
      fallback=true;continue;
    }
    const target=targets.get(predicate);
    check(target&&!features.has(target.feature),"target");
    const {feature,arch,detect}=target;
    features.add(feature);
    const pattern=(feature==="lsx"?"use std::arch::@detect;":"")+
      'if @detect!("'+feature+'"){unsafe{@simd(@s,@l,@m);}}else{@scan(@s,@s.len(),@p::from_u32(0),@l,@m,);}';
    const selected=shape(body,pattern,{...route,detect});
    check(selected&&!names.has(selected.simd),"feature detection");
    const simd=typeName(selected.simd);names.add(simd);
    const block=t.indexOf("{",after);
    const kernel=shape(t.slice(after,block),'#[target_feature(enable="'+feature+'")] unsafe fn @simd('+
      '@input:&str,@lines:&mut Vec<@p>,@chars:&mut Vec<@record>,)',{simd,p,record});
    check(kernel&&groupEnd(t,block)===close,"kernel definition");
    const offsets=new Map<number,Row>();
    for(const [n,text] of notes)if(n>block&&n<close)offsets.set(n-block-1,text);
    const renderer=new ByteKernel(helpers,p,scan,feature,arch,offsets);
    const code=renderer.translate(t.slice(block+1,close-1),kernel.input,kernel.lines,kernel.chars);
    const invoke=comment+"if ("+detect+"("+JSON.stringify(feature)+")) {\n"+indent(simd+"("+args+");")+
      "\n} else {\n"+indent(call)+"\n}";
    const local=(notes.has(after)?note(after):"")+signature(simd,kernel.input,kernel.lines,kernel.chars)+" {\n"+indent(code)+"\n}";
    branches.push("if ("+arch.map(a=>'target_arch === "'+a+'"').join(" || ")+") {\n"+indent(invoke)+"\n\n"+indent(local)+"\n}");
  }
  check(fallback,"missing fallback");
  const target=[...cfg].filter(f=>f.startsWith("target_arch="));
  check(target.length===1,"ambiguous target");
  const ids=["target_arch"],provider=["export const target_arch: string = "+JSON.stringify(target[0].slice(12))+";"];
  for(const {feature,detect} of targets.values())if(features.has(feature)){
    ids.push(detect);
    provider.push('export function '+detect+'(feature: string) { return feature === "'+feature+'" && '+cfg.has("target_feature="+feature)+'; }');
  }
  const spec=ctx.relative(scope,"features");
  ctx.provide(scope,"features",provider.join("\n")+"\n");
  const dispatchTS=signature(dispatch,src,l,chars)+" {\n"+indent(branches.join(" else "))+"\n}";
  const doc=note;
  let output='import { '+ids.join(", ")+' } from '+JSON.stringify(spec)+';\n'+
    ts.replace(' } from "@rc2ts/flow"',', '+[...helpers].join(", ")+' } from "@rc2ts/flow"')
      .replace("export function "+entry+"(",()=>doc(first)+"export function "+entry+"(")
      .replace(scan+"("+h.src+", "+h.src+".len(), 0, "+h.lines+", "+h.chars+");",
        dispatch+"("+h.src+", "+h.lines+", "+h.chars+");")
      .replace("export function "+scan+"(",()=>dispatchTS+"\n\n"+doc(end)+"export function "+scan+"(");
  // Attach scalar commentary to the equivalent byte read, binding or
  // call, even when a Rust expression no longer needs a local in TS.
  for(const [n,lines] of notes){
    if(n<=first||n>=select&&n<=end)continue;
    const token=t[n],id=t[n+1+(t[n+1]==="mut"?1:0)];
    const key=token===dispatch?dispatch+"(":token==="if"&&id==="let"?"const "+h.last+" =":
      token==="*"&&id===s.data?"const "+s.byte+" =":token==="let"&&id===s.c?s.width+" = "+s.byte+" <":
      token==="let"?(t[n+1]==="mut"?"let ":"const ")+id+" =":"";
    if(!key)continue;
    const rendered=output.split("\n"),at=rendered.findIndex(l=>l.trimStart().startsWith(key));
    if(at<0)continue;
    const pad=rendered[at].slice(0,rendered[at].length-rendered[at].trimStart().length);
    rendered.splice(at,0,...lines.map(l=>pad+l));
    output=rendered.join("\n");
  }
  return output.replace(/[ \t]+$/gm,"");
}
