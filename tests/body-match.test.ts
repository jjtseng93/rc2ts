import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {matchInput,matchLetElse,matchPattern,type MatchOps,type MatchPath,type MatchPlan} from "../src/body-match";
import {readPattern} from "../src/body-pattern";
import {rustTokens} from "../src/rust";
import {buildProbe} from "./native-audit";

function ops():MatchOps<string>{
  let next=0;
  const paths=new Map<string,MatchPath>([
    ["Maybe:None",{kind:"none"}],["Maybe:Some",{kind:"some"}],
    ["Result:Ok",{kind:"ok"}],["Result:Err",{kind:"err"}],
    ["Packet:P::Start",{kind:"variant",tag:'"start"',fields:2}],
    ["Packet:P::Stop",{kind:"variant",tag:'"stop"',fields:2}],
    ["Packet:P::Flag",{kind:"variant",tag:'"flag"',fields:["name","value"]}],
    ["Packet:P::Empty",{kind:"variant",tag:'"empty"'}],
    ["Tagged:Ready",{kind:"variant",key:"kind",tag:"0"}],
    ["Data:Data",{kind:"struct",fields:["a","b"]}],
    ["Wrap:Wrap",{kind:"struct",fields:2}],
    ["number:LIMIT",{kind:"constant",ts:"10"}],
    ["number:E::ZERO",{kind:"constant",ts:"0"}],
  ]);
  return {
    fresh:()=>"$p"+next++,equal:(a,b)=>a===b,
    resolve:(p,t)=>paths.get(t+":"+p.segments.join("::")),
    literal(token,negative,t){
      if(t!=="number"||!/^\d+$/.test(token))throw SyntaxError("unverified numeric pattern");
      return (negative?"-":"")+token;
    },
    field(t,key,path){
      if(t==="Maybe")return {type:"Result"};
      if(t==="Result")return {type:"Packet"};
      if(path&&typeof key==="number")return {type:"number",name:"_"+key};
      if(t==="Packet"&&key==="name")return {type:"string"};
      if(t==="Data"&&key==="b")return {type:"number",name:"right"};
      if(["Packet","Triple","Wrap","Data"].includes(t))return {type:"number"};
      throw SyntaxError("unknown field");
    },
    bind(name,node,source){
      if(node.byRef&&node.mutable){
        if(!source.mutable)throw SyntaxError("immutable place");
        return {ts:source.ts,type:source.type,alias:true,mutable:true};
      }
      return {ts:name,type:source.type,mutable:node.mutable};
    },
    tuple(t){if(t!=="Triple")throw SyntaxError("expected Triple");return 3;},
    slice(t){
      if(t!=="Slice"&&t!=="Array4")throw SyntaxError("not an array");
      return {element:"number",rest:"Slice",length:t==="Array4"?4:undefined};
    },
    deref(value,mutable){
      if(value.type!=="&Data"||mutable)throw SyntaxError("unexpected borrow");
      return {...value,type:"Data",mutable:false};
    },
  };
}
function lower(rs:string,type="Packet",ts="v",o=ops(),mutable=false){
  return matchPattern(readPattern(rustTokens(rs)),{ts,type,mutable},o);
}

test("tags, scalar paths and payload forms are resolved by the source type",()=>{
  const a=lower("P::Flag { name: _, value: mut x }").arms[0];
  expect(a.condition).toBe('v.tag === "flag"');
  expect(a.case).toEqual({key:"v.tag",value:'"flag"'});
  expect(a.declarations).toEqual(["let x = v.value;"]);
  expect(a.bindings.get("x")).toMatchObject({type:"number",source:"v.value",mutable:true});
  expect(lower("Ready","Tagged").arms[0].case).toEqual({key:"v.kind",value:"0"});
  expect(lower("E::ZERO","number").arms[0].case).toEqual({key:"v",value:"0"});
  expect(lower("-2..=LIMIT","number").arms[0].condition).toBe("v >= -2 && v <= 10");
  expect(lower("..8","number").arms[0].condition).toBe("v < 8");
  expect(lower("None","Maybe").arms[0].condition).toBe("v === null");
  expect(lower("Ok(r)","Result").arms[0].case).toEqual({key:"v.ok",value:"true"});
  expect(lower("Err(e)","Result").arms[0].declarations).toEqual(["const e = v.error;"]);
  const b=lower("Some(Ok(P::Start(first, 2..)))","Maybe").arms[0];
  expect(b.condition).toBe('v !== null && v.ok && v.value.tag === "start" && v.value._1 >= 2');
  expect(b.case).toBeUndefined();
  expect(b.declarations).toEqual(["const first = v.value._0;"]);
  expect(lower("Data { a, b: c }","Data").arms[0].declarations).toEqual(["const a = v.a;","const c = v.right;"]);
  expect(lower("&Data { ref a, .. }","&Data").arms[0].bindings.get("a")?.node.byRef).toBe(true);
  const ref=lower("Data { ref mut a, .. }","Data","v",ops(),true).arms[0];
  expect(ref.declarations).toEqual([]);
  expect(ref.bindings.get("a")?.ts).toBe("v.a");
});

test("tuple rest, slice length and trailing projections retain their original position",()=>{
  expect(lower("(a, .., c)","Triple").arms[0].declarations).toEqual(["const a = v[0];","const c = v[2];"]);
  expect(lower("Wrap { 1: x, .. }","Wrap").arms[0].declarations).toEqual(["const x = v._1;"]);
  expect(lower("Wrap(.., x)","Wrap").arms[0].declarations).toEqual(["const x = v._1;"]);
  const a=lower("[head, middle @ .., tail]","Slice").arms[0];
  expect(a.condition).toBe("v.length >= 2");
  expect(a.declarations).toEqual(["const head = v[0];","const middle = v.slice(1, -1);","const tail = v[v.length - 1];"]);
  expect(lower("[.., tail]","Array4").arms[0].declarations).toEqual(["const tail = v[3];"]);
  expect(lower("[..]","Slice").arms[0].condition).toBe("true");
  expect(lower("[a, b]","Slice").arms[0].case).toEqual({key:"v.length",value:"2"});
  const view=ops();
  view.slice=()=>({element:"number",rest:"Slice",view:(s,a,b)=>s+".subarray("+a+", "+s+".length - "+b+")"});
  const rest=lower("[_, ref mut rest @ .., _]","Slice","v",view,true).arms[0];
  expect(rest.bindings.get("rest")?.ts).toBe("v.subarray(1, v.length - 1)");
});

test("same-source alternatives can share code and different projections stay narrowed",()=>{
  const a=lower("P::Start(x, _) | P::Stop(x, _)");
  expect(a.arms.length).toBe(1);
  expect(a.arms[0].case).toBeUndefined();
  expect(a.arms[0].cases).toEqual({key:"v.tag",values:['"start"','"stop"']});
  expect(a.arms[0].declarations).toEqual(["const x = v._0;"]);
  const b=lower("P::Start(x, _) | P::Stop(_, x)");
  expect(b.arms.map(a=>a.declarations)).toEqual([["const x = v._0;"],["const x = v._1;"]]);
  const c=lower("P::Start(x @ (1 | 2), 9)");
  expect(c.arms[0].condition).toBe('v.tag === "start" && (v._0 === 1 || v._0 === 2) && v._1 === 9');
  expect(c.arms[0].bindings.get("x")?.source).toBe("v._0");
  const d=lower("P::Start(x, _) | P::Flag { value: x, .. }");
  expect(d.arms.map(a=>a.bindings.get("x")?.source)).toEqual(["v._0","v.value"]);
});

test("guard retries preserve left-to-right alternatives, including identical wildcards",()=>{
  const o=ops();o.guarded=true;
  const p=lower("((x @ 1 | x @ 2), _ | _, _)","Triple","v",o);
  expect(p.arms.map(a=>a.condition)).toEqual(["v[0] === 1","v[0] === 1","v[0] === 2","v[0] === 2"]);
  expect(p.arms.every(a=>!a.case&&!a.cases)).toBe(true);
  expect(()=>lower("1 | x","number","v",o)).toThrow(SyntaxError);
});

function charOps(){
  const o=ops();
  o.literal=token=>JSON.stringify(token.slice(1,-1));
  o.compare=(v,op,rhs)=>v.type==="char"&&op!=="==="?
    v.ts+".codePointAt(0)! "+op+" "+rhs+".codePointAt(0)!":undefined;
  return o;
}
test("custom character comparisons can use scalar order and retain simple switch cases",()=>{
  const o=charOps();
  expect(lower("'🦀'","char","ch",o).arms[0].case).toEqual({key:"ch",value:'"🦀"'});
  expect(lower("''..='🦀'","char","ch",o).arms[0].condition).toContain("ch.codePointAt(0)!");
});

test("captures avoid shadowing and evaluate an input once across the match",()=>{
  const o=ops(),input=matchInput({type:"Maybe",ts:"load()"},o);
  const a=matchPattern(readPattern(rustTokens("Some(Ok(p))")),input.value,o);
  const b=matchPattern(readPattern(rustTokens("None")),input.value,o);
  expect(input.setup).toEqual(["const $p0 = load();"]);
  expect([...a.setup,...b.setup]).toEqual([]);
  expect(a.arms[0].condition).toBe("$p0 !== null && $p0.ok");
  expect(b.arms[0].condition).toBe("$p0 === null");
  const shadow=lower("Some(x)","Maybe","x");
  expect(shadow.setup).toEqual(["const $p0 = x;"]);
  expect(shadow.arms[0].declarations).toEqual(["const x = $p0;"]);
  expect(lower("Some(x)","Maybe","state.current").setup).toEqual(["const $p0 = state.current;"]);
});

test("compact bindings preserve names, tuple holes and the let-else failure scope",()=>{
  const o=ops();o.compact=true;
  expect(lower("Data {a, b: other}","Data","v",o).arms[0].declarations).toEqual(["const { a, right: other } = v;"]);
  expect(lower("(a, .., c)","Triple","v",o).arms[0].declarations).toEqual(["const [a, , c] = v;"]);
  expect(lower("(mut a, mut b, _)","Triple","v",o).arms[0].declarations).toEqual(["let [a, b] = v;"]);
  expect(lower("P::Start(a,b)","Packet","v",o).arms[0].declarations).toEqual(["const { _0: a, _1: b } = v;"]);
  expect(lower("P::Start(a,mut b)","Packet","v",o).arms[0].declarations).toEqual(["const a = v._0;","let b = v._1;"]);
  const some=readPattern(rustTokens("Some(node)")),v={type:"Maybe",ts:"load()"};
  const p=matchLetElse(some,v,o,n=>n==="node");
  expect(p.setup).toEqual(["const node = load();"]);
  expect(p.arms[0]).toMatchObject({condition:"node !== null",failure:"node === null",declarations:[]});
  expect(p.arms[0].bindings.get("node")).toMatchObject({source:"node",type:"Result"});
  const separate=matchLetElse(some,v,o,()=>false);
  expect(separate.arms[0].failure).toBeUndefined();
  expect(separate.arms[0].declarations.length).toBe(1);
  const shadow=matchLetElse(some,{...v,ts:"node"},o,()=>true);
  expect(shadow.arms[0].failure).toBeUndefined();
  expect(shadow.setup[0]).toEndWith(" = node;");
});

test("reject invalid variants, fields, rest lengths, binding modes and unresolved places",()=>{
  for(const [rs,t] of [
    ["P::Start","Packet"],["P::Start(x)","Packet"],["P::Start(x, y, z)","Packet"],["P::Gone","Packet"],
    ["P::Flag {name}","Packet"],["P::Flag {other,..}","Packet"],["P::Start {2: x, ..}","Packet"],
    ["P::Flag {#[cfg(test)] name, ..}","Packet"],["P::Empty()","Packet"],["Some()","Maybe"],["None(_)","Maybe"],
    ["P::Start(x,x)","Packet"],["P::Start(x,_) | P::Stop(_,y)","Packet"],["P::Start(x,_) | P::Empty","Packet"],
    ["P::Start(x,_) | P::Stop(_,ref x)","Packet"],["P::Start(x,_) | P::Stop(_,mut x)","Packet"],
    ["P::Start(x,_) | P::Flag { name:x, .. }","Packet"],["1","Packet"],["..UNK","number"],
    ["[x]","Array4"],["(x,x,..)","Triple"],["(x,y)","Triple"],["Foo!(x)","Data"],
    ["Data {ref mut a,..}","Data"],["[ref mut rest @ ..]","Slice"],["&mut Data {..}","&Data"]
  ])expect(()=>lower(rs,t),rs).toThrow(SyntaxError);
  let bound=0;
  const o=ops();
  o.bind=name=>{bound++;return {ts:name,type:"number"};};
  expect(()=>lower("P::Start(x,_) | P::Flag {name: x, ..}","Packet","v",o)).toThrow(SyntaxError);
  expect(bound).toBe(0);
  expect(()=>lower("Data {ref mut a, ..}","Data","v",o,true)).toThrow(SyntaxError);
  expect(()=>lower("ref mut x","Data","load()",ops(),true)).toThrow(SyntaxError);
  o.bind=(name,_,s)=>({ts:name,type:s.ts.endsWith("_0")?"left":"right"});
  expect(()=>lower("P::Start(x,_) | P::Stop(_,x)","Packet","v",o)).toThrow(SyntaxError);
  o.bind=()=>({ts:"const",type:"number"});
  expect(()=>lower("x","number","v",o)).toThrow(SyntaxError);
});

function branches(p:MatchPlan<string>,expr:string){
  return [...p.setup,...p.arms.map(a=>"if ("+a.condition+") { "+a.declarations.join(" ")+" return "+expr+"; }")].join("\n");
}
test("emitted TypeScript narrows before accessing payloads and runs equally in JIT and Native",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-pattern-"));
  try{
    const entry=join(dir,"main.ts");
    const test=lower("Some(Ok(P::Start(x, 2..) | P::Stop(_, x)))","Maybe","load(i)");
    const sw=lower("P::Start(x, _) | P::Stop(x, _)").arms[0],cases=sw.cases!;
    const compact=ops();compact.compact=true;
    const arg=lower("(a, .., c)","Triple","v",compact).arms[0];
    const data=lower("Data {a, b}","Data","v",compact).arms[0];
    const opt=matchLetElse(readPattern(rustTokens("Some(node)")),{type:"Maybe",ts:"load(i)"},compact,()=>true);
    const guarded=lower("x @ (0..=5 | 2..=7)","number","v",{...ops(),guarded:true});
    const range=lower("''..='🦀'","char","ch",charOps()).arms[0];
    const tail=lower("[a, .., b]","Slice","v").arms[0];
    const source=`
type Packet={tag:"start";_0:number;_1:number}|{tag:"stop";_0:number;_1:number}|{tag:"empty"};
type Result={ok:true;value:Packet}|{ok:false;error:Packet};
let calls=0;
function load(i:number):Result|null{
  calls++;
  if(i===0)return null;
  if(i===1)return {ok:false,error:{tag:"empty"}};
  if(i===2)return {ok:true,value:{tag:"start",_0:10,_1:0}};
  if(i===3)return {ok:true,value:{tag:"start",_0:20,_1:2}};
  return {ok:true,value:{tag:"stop",_0:30,_1:40}};
}
function pick(i:number){
  ${branches(test,"x")}
  return -1;
}
function first(v:Packet){
  switch(${cases.key}){
    ${cases.values.map(v=>"case "+v+":").join(" ")}
      ${sw.declarations.join(" ")}return x;
    default:return -2;
  }
}
const sum=(v:[number,number,number])=>{ ${arg.declarations.join(" ")}return a+c; };
const pair=(v:{a:number;right:number})=>{ ${data.declarations.join(" ")}return a+b; };
function present(i:number){
  ${opt.setup.join(" ")}
  if(${opt.arms[0].failure})return -1;
  return node.ok?1:0;
}
function repeated(v:number){
  let count=0;
  ${guarded.arms.map(a=>"if ("+a.condition+") { "+a.declarations.join(" ")+" if(++count===2)return x; }").join("\n")}
  return -1;
}
function contains(ch:string){return ${range.condition};}
function edges(v:number[]){
  if(!(${tail.condition}))return -1;
  ${tail.declarations.join(" ")}
  return a+b;
}
console.log(pick(0),pick(1),pick(2),pick(3),pick(4),calls);
console.log(first({tag:"empty"}),first({tag:"start",_0:8,_1:9}),first({tag:"stop",_0:12,_1:9}));
console.log(sum([1,2,3]),edges([]),edges([5]),edges([2,3,5]));
console.log(pair({a:2,right:6}),present(0),present(1),present(2),calls);
console.log(repeated(1),repeated(3),repeated(7),contains("a"),contains("𐀀"),contains("🦀"));
`;
    await Bun.write(entry,source);
    const checked=Bun.spawnSync([process.execPath,"check","--strict","--moduleDetection=force","--lib=esnext,dom",entry],{cwd:dir});
    expect(checked.exitCode,checked.stdout.toString()+checked.stderr.toString()).toBe(0);
    const {probe,causes,log}=buildProbe(dir,entry,null);
    expect(causes,log).toBe(0);
    for(const args of [[process.execPath,entry],[probe]]){
      const run=Bun.spawnSync(args);
      expect(run.exitCode,run.stderr.toString()).toBe(0);
      expect(run.stdout.toString()).toBe("-1 -1 -1 20 40 5\n-2 8 12\n4 -1 -1 7\n8 -1 0 1 8\n-1 3 -1 false true true\n");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);
