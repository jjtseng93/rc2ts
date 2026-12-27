// Check each expanded test against its parent's generated signatures.
// The same test closure is both the named export and the direct entry.
import {ident} from "./byte-scans";
import {bits} from "./host-word-expr";
import {sameBinding} from "./input-shapes";
import type {Row} from "./item-syntax";
import {importRules,expandImports} from "./macro-imports";
import {MethodSyntax} from "./method-syntax";
import {indent} from "./record-code";
import {testProviderTokens} from "./record-index";
import {shape,type Capture} from "./record-repetitions";
import {hostCfg} from "./rust";
import {ensure,variable} from "./sequence-expr";
import {readDirective,type Directives,type ResolveUse} from "./use";
import {codecProgram,emitted,logicalNotes} from "./word-codec";

type Plan=ReturnType<typeof codecProgram>;
function number(c:MethodSyntax){
  const n=c.take();ensure(/^\d+$/.test(n)&&BigInt(n)<=0x7fffffffn);return n;
}
function suite(input:Row,plan:Plan,caps:Capture,test:string,writer:string,reader:string,kind:string){
  const c=new MethodSyntax(input),d=plan.record.name,{suffix,position}=plan.names;
  const id=()=>variable(ident(c));
  const ty="$"+caps.ty,fn="$"+caps.test,write="$"+caps.writer,read="$"+caps.reader;
  c.need("#","[","test","]","fn",test,"(",")","{","let","mut");const values=id();
  c.need("=","Vec","::","new","(",")",";");
  const lines=[`let ${values}: bigint[] = [];`];
  let value="";
  if(c.accept("let","mut")){
    value=id();c.need("=",kind,"::","MIN",";");
    lines.push(`let ${value} = ${ty}.MIN;`);
  }
  c.need("let");const step=id();c.need("=","(","1","as",kind,")","<","<","(",kind,"::","BITS","-");
  const n=number(c);ensure(+n>0&&+n<bits(kind));c.need(")",";");
  lines.push(`let ${step} = 1n << BigInt(${ty}.BITS - ${n});`);
  if(value){
    c.need("for","_","in","0","..");const end=number(c);
    c.need("{",values,".","push","(",value,")",";",value,"=",value,".","wrapping_add","(",step,")",";","}");
    lines.push(`for (let $i = 0; $i < ${end}; $i++) {`,`    ${values}.push(${value});`,
      `    ${value} = ${ty}.wrapping_add(${value}, ${step});`,"}");
  }else{
    c.need(values,".","extend","(","(","0","..");const end=number(c);
    ensure(kind.startsWith("u")&&BigInt(end)<=(1n<<BigInt(n)));c.need(")",".","map","(","|");
    const index=id();c.need("|",kind,"::","MIN","+",index,"*",step,")",")",";");
    lines.push(`for (let ${index} = 0n; ${index} < ${end}n; ${index}++) ${values}.push(${ty}.MIN + ${index} * ${step});`);
  }
  c.need(values,".","push","(",kind,"::","MAX",")",";");
  lines.push(`${values}.push(${ty}.MAX);`);
  c.need(values,".","extend","(","(","-");const start=number(c);c.need("..");const end=number(c);
  c.need(")",".","map","(","|");const i=id();
  c.need("|","(",i,"as",kind,")",".","wrapping_mul","(");
  const literal=/^(0x[\da-fA-F]+|\d+)([ui]64)$/.exec(c.take());ensure(literal&&BigInt(literal[1])<1n<<(literal[2]==="u64"?64n:63n));
  c.need("as",kind,")",")");c.accept(",");c.need(")",";");
  // Multiplication modulo 2^BITS is unchanged by narrowing both inputs first.
  lines.push(`for (let ${i} = -${start}n; ${i} < ${end}n; ${i}++) ${values}.push(${ty}.wrapping_mul(${i}, ${literal[1]}n));`);
  c.need("let","mut");const stream=id();c.need("=","Vec","::","new","(",")",";");
  c.need("let","mut");const buf=id();c.need("=","Default","::","default","(",")",";");
  c.need("for","&");const x=id();c.need("in","&",values,"{","let");const len=id();
  c.need("=",writer,"(","&","mut",buf,",",x,")",";",stream,".","extend","(","&",buf,"[","..",len,"]",")",";","}");
  c.need("let");const stop=id();c.need("=",stream,".","len","(",")",";",stream,".","extend","(",suffix,")",";");
  c.need("let","mut");const decoder=id();c.need("=",d,"::",plan.names.new,"(","&",stream,",","0",")",".","unwrap","(",")",";");
  c.need("for","&");const expected=id();c.need("in","&",values,"{","let");const actual=id();
  c.need("=",reader,"(","&","mut",decoder,")",";","assert_eq","!","(",expected,",",actual,")",";","}",
    "assert_eq","!","(",stop,",",decoder,".",position,"(",")",")",";","}");c.done();
  lines.push(`let ${stream} = new ByteVec();`,`let ${buf} = Bytes.zero($.${plan.max}(${ty}));`,
    `for (let ${x} of ${values}) {`,`    let ${len} = ${write}(${buf}, ${x});`,`    ${stream}.extend(${buf}, ${len});`,"}",
    `let ${stop} = ${stream}.len();`,`${stream}.extend(${suffix});`,
    `let ${decoder} = unwrap(${d}.${plan.names.new}(${stream}.bytes(), 0n));`,
    `for (let ${expected} of ${values}) {`,`    let ${actual} = ${read}(${decoder});`,
    `    assert_eq(${expected}, ${actual});`,"}",`assert_eq(${stop}, ${decoder}.${position}());`);
  return [`(${fn}: string, ${write}: Writer, ${read}: Reader<${d}>, ${ty}: Word) {`,
    `    const run = tests[${fn}] = function() {`,indent(indent(lines.join("\n"))),"    };","    if (import.meta.main) run();","}"].join("\n");
}
export function codecTests(input:Row,resolver:ResolveUse){
  if(!resolver.recordIndex||!["macro_rules","assert_eq","wrapping_mul","extend","BITS","test"].every(t=>input.includes(t)))return;
  const {row:tokens,through}=logicalNotes(input),directives:Directives={uses:[],modules:[]};
  let i=0;
  while(tokens[i]==="use")i=readDirective(tokens,i,directives);
  const glob=directives.uses.filter(u=>u.glob);
  if(glob.length!==1||glob[0].path.join("::")!=="super"||directives.uses.length!==4)return;
  ensure(directives.uses.every(u=>!u.vis&&!u.extern));
  const c=new MethodSyntax(tokens.slice(i)),ctx=resolver.recordIndex(),scope=ctx.scope;
  ensure(resolver.standardPrelude?.([],["test","assert_eq"],glob)&&scope.prelude("Vec")&&scope.prelude("Default"));
  let program:Plan|undefined,path="";
  const ids=new Set<string>(),kinds=new Set<string>(),functions:Row=[];
  while(c.accept("macro_rules","!")){
    const name=variable(ident(c)),rules=importRules(c.group("{"),true);ensure(rules.length===1);
    const caps=shape(rules[0].pattern,"$@test:ident,$@writer:ident,$@reader:ident,$@ty:ident");
    ensure(caps&&new Set(Object.values(caps)).size===4);
    const calls:Row=[];let code="";
    while(c.accept(name,"!")){
      const args=c.group("(");c.need(";");
      const captures=shape(args,"@test,@writer,@reader,@kind");ensure(captures);
      const {test,writer,reader,kind}=captures;ensure(!ids.has(test)&&scope.primitive(kind));ids.add(variable(test));kinds.add(kind);
      const b=scope.find(["super",writer]),r=scope.find(["super",reader]);
      ensure(b?.owner.local&&r?.owner===b.owner&&sameBinding(scope.find([writer]),b)&&sameBinding(scope.find([reader]),r));
      if(!program){
        program=codecProgram(testProviderTokens(b.owner),ctx,resolver.cfg??hostCfg(),b.owner);
        emitted(ctx,b,program.ts);path=ctx.relative(b.owner);
        const {record,trait,names}=program;
        const suffix=scope.find([names.suffix]);
        ensure(suffix?.kind==="const"&&suffix.owner===record.owner&&sameBinding(scope.find([record.name]),record)&&sameBinding(scope.find([trait.name]),trait));
        for(const id of [record.name,trait.name,names.suffix])ensure(directives.uses.some(u=>!u.glob&&u.local===id));
      }
      ensure(ctx.relative(b.owner)===path&&program.write.get(writer)===kind&&program.read.get(reader)===kind);
      const expanded=expandImports(rules,args);ensure(expanded);
      const next=suite(expanded,program,caps,test,writer,reader,kind);
      ensure(!code||code===next);code=next;
      calls.push(`${name}("${test}", $.${writer}, $.${reader}, ${kind});`);
    }
    ensure(code);functions.push(...through(c),"function "+name+code,...calls,"");
  }
  c.done();ensure(program);
  return [
    `import * as $ from "${path}";`,
    `import {${program.names.suffix}, ${program.record.name}} from "${program.spec}";`,
    `import {Word, Bytes, ByteVec, Writer, Reader, assert_eq, unwrap, ${[...kinds].join(", ")}} from "@rc2ts/host";`,
    "const tests: Record<string, () => void> = {};","",...functions,...through(),`export const {${[...ids].join(", ")}} = tests;`,""
  ].join("\n");
}
