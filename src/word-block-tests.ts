// Tests consuming fixed byte vectors from a sibling and borrowing private
// functions from the parent. Check both signatures and the exact parent
// implementation selected in the non-test configuration.
import {implementationItems} from "./associated-impl-syntax";
import {distinct} from "./expansion-bridge";
import {width,wordLiteral} from "./host-word-expr";
import {sameBinding} from "./input-shapes";
import type {Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {typeName} from "./record-fields";
import {testProviderTokens} from "./record-index";
import {shape} from "./record-repetitions";
import {need} from "./traversal-model";
import {decodeRustBytes} from "./unescape";
import type {ResolveUse} from "./use";
import {blockProgram} from "./word-blocks";
import {emitted} from "./word-codec";

function number(token:string,type:string){
  const value=wordLiteral([token]);need(value,"integer literal");
  return width(value,type).code;
}
export function blockTests(input:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!resolve.cfg?.has("test")||!["assert_eq","to_le_bytes","test","u8","super"].every(t=>input.includes(t)))return;
  const plan=implementationItems(input,["fn"],false);
  if(!plan||!plan.items.every(i=>i.d.attrs.length===1&&shape(i.d.attrs[0],"test")))return;
  const {items,groups,notes}=plan,uses=groups.flat(),glob=uses.filter(u=>u.glob);
  if(glob.length!==1||uses.length!==3||glob[0].path.join("::")!=="super")return;
  const ctx=resolve.recordIndex(),s=ctx.scope;
  need(s.primitive("u8")&&resolve.standardPrelude?.([],["assert_eq","test"],glob),"test macros");
  let table="",key="",file="",size="",limit=0;
  for(const u of uses){
    if(u.glob)continue;
    const b=s.find(u.path),n=typeName(u.local);
    need(b?.owner.local&&b.kind==="const"&&b.name===n&&sameBinding(s.find([n]),b),"test byte import");
    const path=ctx.relative(b.owner);need(!file||file===path,"separate vector modules");file=path;
    const decl=implementationItems(b.owner.source().tokens,["const"],false)?.items.find(({d})=>d.row[d.start+1]===n)?.d;
    need(decl,"test byte declaration");
    const c=new MethodSyntax(decl.row.slice(decl.start));
    c.need("const",n,":","[");
    let header="";
    if(c.accept("[","u8",";","8","]",";")){
      limit=Number(c.take());table=n;
      need(Number.isSafeInteger(limit)&&limit>0&&limit<=256,"test byte count");
      header="Fixed<Fixed<u8, 8>, "+limit+">";
    }else{
      c.need("u8",";");size=c.take();key=n;
      need(/^\d+$/.test(size),"fixed key length");
      header="Fixed<u8, "+size+">";
    }
    c.need("]","=");
    need(ctx.load(b.owner)?.includes("export const "+n+": "+header+" = Object.freeze(["),"fixed byte provider");
  }
  need(key&&table,"expected two byte constants");
  const parent=s.parent?.();need(parent,"test owner");
  const program=blockProgram(testProviderTokens(parent),parent);need(program,"word block provider");
  const functions=new Set<string>(),tests:Row=[],body:Row=[];
  function callee(name:string,args:string,result:string){
    const b=s.find(["super",name]),f=program!.env.functions.get(name);
    need(b&&b.owner===parent&&sameBinding(s.find([name]),b)&&b.kind==="fn"&&f?.exported&&
      f.result===result&&f.args.map(x=>x.type).join()===args,"verified test callee "+name);
    if(!functions.size)emitted(ctx,b,program!.ts);
    functions.add(typeName(name));
  }
  let vectors=0,checks=0;
  for(const {d,at} of items){
    const c=new MethodSyntax(d.row.slice(d.start));
    need(d.start===4,"test visibility");
    c.need("fn");const test=typeName(c.take());c.need("(",")","{");
    tests.push(test);
    body.push(...notes(at+1),"export function "+test+"() {",...notes(at+d.start+6).map(t=>"    "+t));
    if(c.accept("let","mut")){
      vectors++;
      const data=typeName(c.take());c.need("=","[","0u8",";");
      const capacity=Number(c.take());need(Number.isSafeInteger(capacity)&&capacity>=limit&&capacity<=256,"test capacity");
      c.need("]",";","for");
      const len=typeName(c.take());c.need("in","0","..",table,".","len","(",")","{",data,"[",len,"]","=",len,"as","u8",";","let");
      const hash=typeName(c.take());c.need("=");const fn=c.take();callee(fn,"Bytes,Bytes:"+size,"u64");
      c.need("(","&",data,"[","..",len,"]",",","&",key,")",";","assert_eq","!","(",hash,".","to_le_bytes","(",")",",",table,"[",len,"]",")",";","}");
      distinct([len,data,hash,fn,"data",key,table,"Bytes","Array","assert_bytes","u64","BigInt"]);
      // Copy just the outer frozen table to expose indexed reads to Native.
      body.push("    let "+data+" = Bytes.zero("+capacity+"n);",
        "    let "+table+" = Array.from(data);",
        "    for (let "+len+" = 0; "+len+" < "+table+".length; "+len+"++) {",
        "        "+data+".data["+len+"] = "+len+";",
        "        let "+hash+" = "+fn+"("+data+".slice(0n, BigInt("+len+")), Bytes.array("+key+"));",
        "        assert_bytes(u64.to_le_bytes("+hash+"), "+table+"["+len+"]);","    }");
    }else while(c.accept("assert_eq")){
      checks++;
      c.need("!","(");const fn=c.take();callee(fn,"Bytes","u16");c.need("(");
      const literal=c.take();need(literal.startsWith('b"')&&literal.endsWith('"'),"test byte string");
      const text=JSON.stringify(decodeRustBytes(literal.slice(2,-1)));
      c.need(")",",");const expected=number(c.take(),"u16");c.accept(",");c.need(")",";");
      body.push("    assert_eq("+fn+"(Bytes.from("+text+")), "+expected+");");
    }
    c.need("}");c.done();body.push("}","");
  }
  distinct([...functions,...tests,"data",table,key,"Bytes","u64","assert_eq","assert_bytes"]);
  need(vectors&&checks,"test vectors and literals");
  return [
    'import { '+table+' as data, '+key+' } from "'+file+'";',
    'import { Bytes, u64, assert_eq, assert_bytes } from "@rc2ts/host";',
    'import { '+[...functions].join(", ")+' } from "'+ctx.relative(parent)+'";',"",
    ...body,...notes(Infinity),"if (import.meta.main) {",...tests.map(n=>"    "+n+"();"),"}",""
  ].join("\n");
}
