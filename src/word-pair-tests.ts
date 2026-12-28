// Permutation tests over left-associative chains of binary operations.
// Preserve the order of every tuple (including repeats) and each read.
import {implementationItems} from "./associated-impl-syntax";
import {distinct} from "./expansion-bridge";
import {width,wordLiteral} from "./host-word-expr";
import {sameBinding} from "./input-shapes";
import {parts,type Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {typeName} from "./record-fields";
import {shape} from "./record-repetitions";
import {need} from "./traversal-model";
import type {ResolveUse} from "./use";

export function pairTests(input:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!resolve.cfg?.has("test")||!["assert_eq","test","super","for","new","0","1"].every(t=>input.includes(t)))return;
  const plan=implementationItems(input,["fn"],false);
  if(!plan||plan.items.length!==1)return;
  const {d,at}=plan.items[0],uses=plan.groups.flat(),row=d.row;
  if(d.start!==4||!shape(d.attrs[0],"test")||uses.length!==1||!uses[0].glob||uses[0].path.join()!=="super")return;
  const ctx=resolve.recordIndex(),s=ctx.scope,parent=s.parent?.(),c=new MethodSyntax(row.slice(d.start));
  c.need("fn");const test=typeName(c.take());c.need("(",")","{");
  if(!c.accept("let"))return;
  const first=c.take();
  if(!c.accept("="))return;
  const pair=c.take(),b=s.find(["super",pair]);
  if(!b||b.owner!==parent||b.kind!=="struct"||!c.accept("::","new","("))return;
  const word=typeName(c.peek()),w=s.find(["super",word]);
  if(w?.owner.id!=="rustc_hashes"||!sameBinding(s.find([word]),w)||!sameBinding(s.find([pair]),b))return;
  need(resolve.standardPrelude?.([],["assert_eq","test"],uses),"standard test assertions");
  const ts=ctx.load(parent);
  need(ts&&ts.includes("export const "+pair+" = impl."+pair+"({")&&
    ts.includes("export type "+pair+" = Readonly<{ _0: u64, _1: u64 }>")&&
    ts.includes("return "+word+".as_u64(self)")&&ts.includes("new<")&&
    ctx.load(w.owner)?.includes("new(n: u64): "+word+" {"),"pair constructor provider");
  const body=["export function "+test+"() {"],declared=new Set<string>();
  function arg(){
    c.need(word,"::","new","(");const value=wordLiteral([c.take()]);c.need(")");
    need(value,"integer literal");
    return word+".new("+width(value,"u64").code+")";
  }
  let key=first;
  for(;;){
    const lo=arg();c.need(",");const hi=arg();c.need(")",";");
    need(!declared.has(key),"duplicate tuple operand");
    declared.add(typeName(key));
    body.push("    let "+key+" = "+pair+".new("+lo+", "+hi+")");
    c.need("let");key=typeName(c.take());c.need("=");
    if(c.peek()==="[")break;
    c.need(pair,"::","new","(");
  }
  let size=0;
  const values=parts(c.group("[")).map(r=>{
    const t=new MethodSyntax(r),args=parts(t.group("("));t.done();
    if(!size)size=args.length;
    need(size>=2&&args.length===size&&args.every(x=>x.length===1&&declared.has(x[0])),"uniform operand tuples");
    return "["+args.map(x=>x[0]).join(", ")+"]";
  });
  body.push("    let "+key+" = ["+values.join(", ")+"]");
  c.need(";","let");const expected=typeName(c.take());c.need("=");
  function fold(t:MethodSyntax,element?:string){
    function read(){
      if(!element){
        const id=t.take();need(declared.has(id),"declared operand");return id;
      }
      t.need(element,".");const i=t.take();
      need(/^(0|[1-9]\d*)$/.test(i)&&Number(i)<size,"tuple index");
      return element+"["+i+"]";
    }
    let result=read();
    while(t.accept(".")){
      const method=typeName(t.take());t.need("(");const rhs=read();t.need(")");
      need(ts!.includes("\n    "+method+"(self, ")&&
        ts!.split("\n").some(line=>line.startsWith("    "+method+"(self, ")&&line.endsWith(": "+pair+"): "+pair+" {")),"binary pair method");
      result=pair+"."+method+"("+result+", "+rhs+")";
    }
    return result;
  }
  body.push("    let "+expected+" = "+fold(c));
  c.need(";","for");const p=typeName(c.take());c.need("in","&",key,"{","assert_eq","!","(",expected,",");
  const rhs=fold(c,p);
  c.need(")",";","}","}");c.done();
  distinct([pair,word,test,...declared,key,expected,p,"assert_eq"]);
  return [
    'import { '+pair+' } from "'+ctx.relative(parent)+'"',
    'import { '+word+' } from "'+ctx.link(w.owner)+'"',
    'import { assert_pair_eq as assert_eq } from "@rc2ts/host"',"",
    ...plan.notes(at+1),...body,...plan.notes(Infinity).map(t=>"    "+t),
    "    for (let "+p+" of "+key+") {","        assert_eq("+expected+", "+rhs+")","    }","}","",
    "if (import.meta.main) "+test+"()",""
  ].join("\n");
}
