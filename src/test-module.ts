import {identityHashes} from "./path-identity-tests";
import {identityTests} from "./identity-tests";
import {pointTests} from "./point-tests";
import {sessionFileTests} from "./session-file-tests";
import {sourceTests} from "./source-tests";
import {maskTests} from "./mask-tests";
import {intervalTests} from "./interval-tests";
import {reverseIndexTests} from "./reverse-index-tests";
import {toolCommandTests} from "./tool-command";
import {enumParseTests} from "./enum-parse-tests";
import {internTests} from "./intern-tests";
import {streamTests} from "./stream-tests";
import {pathVectorTests} from "./path-vector-tests";
import {radixTests} from "./radix-tests";
import {byteWrapperTests} from "./byte-wrapper-tests";
// A unit-test module is executable when invoked directly. Importing it must
// have no side effects. Only verified Rust bindings may become TS imports.
import {attributeComment,metadataAttribute} from "./item-attributes";
import {recordTests} from "./record-tests";
import {traversalTests} from "./traversal-tests";
import {indexedConstTests} from "./indexed-const-tests";
import {linkedTests} from "./linked-tests";
import {orderedTests} from "./ordered-tests";
import {vectorTestCases} from "./vector-test-cases";
import {functionHeader,outside,parameter,parts,type Row} from "./item-syntax";
import {typedIntegerText} from "./package-constants";
import {indent,stringToken} from "./record-code";
import {typeName} from "./record-fields";
import {attributes,type RecordIndex} from "./record-index";
import {groupEnd,identifierToken} from "./rust";
import {caseFunctions} from "./case-predicates";
import {displayRecordCases} from "./display-record-tests";
import {textHeader,textScalars} from "./scalar-text";
import {readDirective,type Directives,type ResolveUse,type Use} from "./use";
import {SetCalls} from "./payload-set-calls";
import {splitRecordTests} from "./split-record";
import {argumentTests} from "./argument-tests";
import {sequenceTests} from "./sequence-tests";
import {symbolRecordTests} from "./symbol-record-tests";
import {lineTests} from "./line-tests";
import {indexSerializationTests} from "./index-serialization-tests";
import {optionTests} from "./option-tests";
import {snapshotTests} from "./snapshot-tests";
import {environmentTests} from "./environment-tests";

type Assertion={name:string;binding?:string;args:Row[];comments:Row};
export type Suite={name:string;comments:Row;checks:Assertion[];footer:Row};

function readTests(tokens:Row){
  const directives:Directives={uses:[],modules:[]},tests:Suite[]=[],header:Row=[];
  let comments:Row=[];
  const macros=new Set<string>();
  for(let i=0;i<tokens.length;){
    if(tokens[i].startsWith("//")){comments.push(tokens[i++]);continue;}
    if(tokens[i]==="use"){
      i=readDirective(tokens,i,directives);
      header.push(...comments);comments=[];
      continue;
    }
    const {attrs,end}=attributes(tokens,i);
    if(attrs.filter(a=>a.length===1&&a[0]==="test").length!==1)return;
    for(const a of attrs){
      if(a.length===1&&a[0]==="test")continue;
      if(!metadataAttribute(a))return;
      comments.push(attributeComment(["#","[",...a,"]"]));
    }
    const fn=functionHeader(tokens,end);
    if(!fn||fn.params.length||fn.generics.length||fn.predicates.length||fn.result.length||
       tokens[fn.body]!=="{"||fn.name==="main"||typeName(fn.name)!==fn.name)return;
    const last=groupEnd(tokens,fn.body)-1;
    const suite:Suite={name:fn.name,comments,checks:[],footer:[]};
    tests.push(suite);comments=[];
    i=fn.body+1;
    while(i<last){
      if(tokens[i].startsWith("//")){comments.push(tokens[i++]);continue;}
      const name=tokens[i];
      if(name==="let"&&identifierToken(tokens[i+1])&&tokens[i+2]==="="){
        const end=tokens.indexOf(";",i+3);
        if(end<=i+3||end>=last)return;
        suite.checks.push({name,binding:tokens[i+1],args:[tokens.slice(i+3,end)],comments});
        comments=[];i=end+1;
        continue;
      }
      if(name==="for"){
        const open=outside(tokens,"{",i+1);
        if(open>=last)return;
        const end=groupEnd(tokens,open);
        suite.checks.push({name,args:[tokens.slice(i,end)],comments});
        comments=[];i=end;macros.add("assert_eq");
        continue;
      }
      if(!["assert","assert_eq"].includes(name)||tokens[i+1]!=="!"||tokens[i+2]!=="(")return;
      const close=groupEnd(tokens,i+2);
      const args=parts(tokens.slice(i+3,close-1),true);
      if(args.length!==(name==="assert"?1:2)||args.some(t=>!t.length))return;
      if(close!==last&&tokens[close]!==";")return;
      macros.add(name);
      suite.checks.push({name,args,comments});comments=[];
      i=close+Number(close!==last);
    }
    if(!suite.checks.some(a=>!a.binding))return;
    suite.footer=comments;comments=[];
    i=last+1;
  }
  if(!tests.length||directives.uses.some(u=>u.vis||u.extern||u.local==="_"))return;
  return {header,footer:comments,tests,macros,uses:directives.uses};
}

type Value={code:string;type:string};
type Call={params:string[];result:string;module:string;name:string};
class TestExpressions {
  readonly cases=new Map<string,string>();
  readonly functions=new Map<string,Call>();
  readonly used=new Set<Use>();

  readonly sets:SetCalls;
  constructor(readonly index:RecordIndex,readonly uses:Use[],readonly reserved:Set<string>){
    this.sets=new SetCalls(index,uses,reserved,this.used);
  }

  function(id:string){
    const cached=this.functions.get(id);
    if(cached)return cached;
    const {scope}=this.index,b=scope.find([id]);
    if(!b||b.kind!=="fn"||!b.owner.local||b.owner===scope||this.reserved.has(id)||typeName(id)!==id)
      throw SyntaxError("unresolved test function "+id);
    const u=this.uses.find(u=>{
      if(!u.glob&&u.local!==id)return false;
      const target=scope.find(u.glob?[...u.path,id]:u.path);
      return target?.owner===b.owner&&target.name===b.name;
    });
    if(!u)throw SyntaxError("missing test import "+id);
    const decl=b.owner.source().items.get(b.name);
    const fn=decl&&functionHeader(decl.row,decl.start);
    if(fn&&!u.glob&&fn.params.length===1&&parameter(fn.params[0])?.type.join("")==="&str"){
      let module=this.cases.get(b.owner.id);
      if(!module){
        const wanted=new Set(this.uses.flatMap(route=>{
          if(route.glob)return [];
          const other=scope.find(route.path);
          return other?.kind==="fn"&&other.owner===b.owner?[other.name]:[];
        }));
        if(!wanted.has(b.name))throw SyntaxError("missing explicit import "+id);
        module=caseFunctions(this.index,b.owner,wanted);
        this.cases.set(b.owner.id,module);
      }
      const call={name:b.name,module,params:["&str"],result:fn.result[0]};
      this.used.add(u);this.functions.set(id,call);
      return call;
    }
    if(!fn||fn.generics.length||fn.predicates.length||fn.result.length!==1||!textScalars.has(fn.result[0]))
      throw SyntaxError("unsupported test function "+id);
    const args=new Map<string,{type:string}>();
    for(const row of fn.params){
      const p=parameter(row);
      if(!p||p.type.length!==1||!textScalars.has(p.type[0])||args.has(p.name))
        throw SyntaxError("unsupported test parameter "+id);
      args.set(p.name,{type:p.type[0]});
    }
    const result=fn.result[0],header="export "+textHeader(b.name,args,result);
    if(!this.index.testExport(b.owner,b.name,header))throw SyntaxError("unverified test provider "+id);
    const call={name:b.name,module:this.index.relative(b.owner),params:[...args.values()].map(a=>a.type),result};
    this.used.add(u);this.functions.set(id,call);
    return call;
  }

  expression(row:Row,expected?:string):Value{
    const value=this.read(row,expected);
    if(expected&&expected!==value.type)throw SyntaxError("expected "+expected+", found "+value.type);
    return value;
  }

  read(row:Row,expected?:string):Value{
    const [head,op]=row;
    if(!head)throw SyntaxError("empty assertion operand");
    if(head==="!")return {code:"!"+this.expression(row.slice(1),"bool").code,type:"bool"};
    if(op==="("&&identifierToken(head)&&groupEnd(row,1)===row.length){
      const fn=this.function(head),args=parts(row.slice(2,-1),true);
      if(args.length!==fn.params.length)throw SyntaxError("incorrect test call arity "+head);
      const inputs=args.map((a,i)=>this.expression(a,fn.params[i]).code);
      return {code:head+"("+inputs.join(", ")+")",type:fn.result};
    }
    const literal=stringToken(head);
    if(literal!==undefined&&(row.length===1||row.slice(1).join(" ")===". to_string ( )"))
      return {code:JSON.stringify(literal),type:row.length===1?"&str":"String"};
    if(row.length===1&&(head==="true"||head==="false"))return {code:head,type:"bool"};
    const neg=head==="-",token=row[Number(neg)];
    if(row.length===1+Number(neg)&&/^\d/.test(token)){
      if(/^(\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?[\d_]*\d[\d_]*)?)(?:f64)?$/.test(token)&&
         /[.eE]|f64$/.test(token)){
        const raw=token.replace(/f64$/,""),digits=raw.replaceAll("_","");
        if(Number.isFinite(Number(digits))){
          const text=/^0\d/.test(digits)||/_(?!\d)|\D_/.test(raw)?digits.replace(/^0+(?=\d)/,""):raw;
          return {code:(neg?"-":"")+text,type:"f64"};
        }
      }
      const ty=expected??token.match(/(?:usize|isize|[ui](?:8|16|32))$/)?.[0]??"i32";
      const code=typedIntegerText(token,ty,neg);
      if(code!==undefined)return {code,type:ty};
    }
    throw SyntaxError("unsupported test operand "+row.slice(0,5).join(" "));
  }

  assertion({name,binding,args,comments}:Assertion){
    if(binding)return [...comments,this.sets.bind(binding,args[0])];
    if(name==="assert_eq"&&args.some(a=>a[1]==="::"||this.sets.locals.has(a[0])))
      return [...comments,this.sets.equal(args[0],args[1])];
    const input=args.map(row=>this.expression(row));
    if(name==="assert"&&input[0].type!=="bool")throw SyntaxError("expected a boolean assertion");
    if(name==="assert_eq"&&input[0].type!==input[1].type&&
        !input.every(x=>["&str","String"].includes(x.type)))throw SyntaxError("mismatched test operands");
    return [...comments,name+"("+input.map(x=>x.code).join(", ")+");"];
  }
}

export function testModule(tokens:Row,resolver:ResolveUse,compat:string){
  if(!resolver.cfg?.has("test")||!resolver.recordIndex||!tokens.includes("test"))return;
  if(resolver.cfg.has("unix")&&tokens.includes("unwrap_err")&&tokens.includes("exists")&&tokens.includes("var_os"))
    return toolCommandTests(tokens,resolver.recordIndex());
  if(tokens.includes("FromStr")&&tokens.includes("sort_unstable")&&tokens.includes("assert_matches"))
    return enumParseTests(tokens,resolver.recordIndex());
  const pathCases=pathVectorTests(tokens,resolver);
  if(pathCases)return pathCases;
  const nums=radixTests(tokens,resolver);
  if(nums)return nums;
  const args=argumentTests(tokens,resolver);
  if(args)return args;
  const identity=identityTests(tokens,resolver);if(identity)return identity;
  const interns=internTests(tokens,resolver,compat);
  if(interns)return interns;
  const sequence=sequenceTests(tokens,resolver,compat);
  if(sequence)return sequence;
  if(["compute_stable_hash","DefPathData","stable_crate_id","assert_ne"].every(k=>tokens.includes(k)))
    return identityHashes(tokens,resolver.recordIndex(),compat);
  const symbols=symbolRecordTests(tokens,resolver,compat);
  if(symbols)return symbols;
  const lineSuite=lineTests(tokens,resolver,compat);
  if(lineSuite)return lineSuite;
  const positions=sourceTests(tokens,resolver);if(positions)return positions;
  const points=pointTests(tokens,resolver);if(points)return points;
  const files=sessionFileTests(tokens,resolver);if(files)return files;
  const masks=maskTests(tokens,resolver);if(masks)return masks;
  const intervals=intervalTests(tokens,resolver);if(intervals)return intervals;
  const reverse=reverseIndexTests(tokens,resolver);if(reverse)return reverse;
  const indices=indexSerializationTests(tokens,resolver);if(indices)return indices;
  const snapshots=snapshotTests(tokens,resolver,compat);
  if(snapshots)return snapshots;
  const options=optionTests(tokens,resolver);
  if(options)return options;
  const environment=environmentTests(tokens,resolver);
  if(environment)return environment;
  const splits=splitRecordTests(tokens,resolver);
  if(splits)return splits;
  if(tokens.includes("macro_rules")){
    const cases=vectorTestCases(tokens,resolver.recordIndex());
    if(cases)return cases;
  }
  if(tokens.includes("collect")&&tokens.includes("use")){
    const traversal=traversalTests(tokens,resolver);
    if(traversal)return traversal;
    const indexed=indexedConstTests(tokens,resolver);
    if(indexed)return indexed;
  }
  const bytes=byteWrapperTests(tokens,resolver,compat);
  if(bytes)return bytes;
  const linked=linkedTests(tokens,resolver);
  if(linked)return linked;
  const ordered=orderedTests(tokens,resolver);
  if(ordered)return ordered;
  const p=readTests(tokens);
  if(!p)return;
  const names=new Set(["test",...p.macros,"ToString"]);
  if(!resolver.standardPrelude?.([],[...names],p.uses.filter(u=>u.glob)))
    throw SyntaxError("unverified test macro or ToString binding");
  for(const test of p.tests){
    if(names.has(test.name))throw SyntaxError("duplicate test name "+test.name);
    names.add(test.name);
  }
  if(p.tests.some(t=>t.checks.some(a=>a.name==="for"||a.args[0]?.[2]==="parse")))
    return recordTests(resolver.recordIndex(),p,names,compat);
  const streams=streamTests(resolver.recordIndex().scope,p);
  if(streams)return streams;
  const ctx=new TestExpressions(resolver.recordIndex(),p.uses,names);
  if(p.tests.some(t=>t.checks.some(a=>a.binding&&a.args[0][1]==="{")&&t.checks.some(a=>a.args[0].includes("to_string"))))
    return displayRecordCases(ctx.index,p,compat,(row,ty)=>ctx.expression(row,ty).code);
  const tests=p.tests.map(test=>{
    ctx.sets.locals.clear();
    const checks=test.checks.flatMap(a=>ctx.assertion(a));
    return [...test.comments,"export function "+test.name+"() {",indent([...checks,...test.footer].join("\n")),"}"].join("\n");
  });
  if(p.uses.some(u=>!ctx.used.has(u)))throw SyntaxError("unverified or unused test import");
  const imports=new Map([[compat,[...p.macros]]]);
  for(const [local,{module,name}] of [...ctx.functions,...ctx.sets.imports]){
    if(!imports.has(module))imports.set(module,[]);
    imports.get(module)!.push(local===name?name:name+" as "+local);
  }
  const lines=[...imports].map(([path,ids])=>"import { "+ids.join(", ")+" } from "+JSON.stringify(path)+";");
  const run=indent(p.tests.map(t=>t.name+"();").join("\n"));
  return [...p.header,...lines,"",tests.join("\n\n"),...p.footer,"","if (import.meta.main) {",run,"}",""].join("\n");
}
