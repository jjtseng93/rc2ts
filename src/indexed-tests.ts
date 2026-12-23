// Exercise public methods through a verified test provider. Resolve each
// signature in its defining module, then substitute the concrete scalar key.
import {collections} from "./collection-types";
import {indexedModel,type IndexedModel} from "./indexed-schema";
import {sameBinding} from "./input-shapes";
import {attributeComment} from "./item-attributes";
import {functionHeader,parts,type Row} from "./item-syntax";
import {typedIntegerText} from "./package-constants";
import {statementEnd} from "./receiver-control";
import {indent} from "./record-code";
import {typeName} from "./record-fields";
import {attributes,testProviderTokens,type RecordIndex} from "./record-index";
import {shape} from "./record-repetitions";
import {groupEnd} from "./rust";
import {readDirective,type Directives} from "./use";

function testBody(model:IndexedModel,id:string,tokens:Row,ctx:RecordIndex,imports:Set<string>){
  const {scope}=ctx,binds=new Map<string,string>();
  let key="";
  function scalar(token:string,t:string){
    const code=typedIntegerText(token,t);
    if(code===undefined)throw SyntaxError("invalid "+t+" literal");
    return code;
  }
  function name(s:string){
    if(!s||s===id||binds.has(s)||imports.has(s)||typeName(s)!==s)throw SyntaxError("duplicate test binding");
    return s;
  }
  function type(t:Row){
    const ty=model.ty(t);
    if(model.types.has(ty))return ty===model.key?key:ty;
    throw SyntaxError("non-scalar indexed assertion");
  }
  function call(method:string,args:Row,receiver?:string){
    const fn=model.methods.get(method);
    if(!fn||!!receiver!==!!fn.receiver)throw SyntaxError("unknown indexed method");
    const given=parts(args,true);
    if(given.length!==fn.params.length)throw SyntaxError("wrong indexed method arity");
    const values=given.map((r,i)=>operand(r,type(fn.params[i].type)).text);
    const callee=receiver?receiver+"."+method:id+"."+method+"<"+key+">";
    return {text:callee+"("+values.join(", ")+")",type:receiver?type(fn.result):model.name};
  }
  function operand(r:Row,expected?:string):{text:string;type:string}{
    const local=binds.get(r[0]);
    if(local===model.name&&r[1]==="."&&r[3]==="("&&groupEnd(r,3)===r.length){
      const value=call(r[2],r.slice(4,-1),r[0]);
      if(!expected||value.type===expected)return value;
    }
    if(r.length===1&&local&&local!==model.name&&(!expected||expected===local))return {text:r[0],type:local};
    if(r.length===1&&expected)return {text:scalar(r[0],expected),type:expected};
    throw SyntaxError("unsupported test operand");
  }
  function body(row:Row):string{
    const out:Row=[];
    for(let i=0;i<row.length;){
      const first=row[i];
      if(first.startsWith("//")){out.push(first);i++;continue;}
      if(first==="for"&&row[i+2]==="in"&&key){
        const open=row.indexOf("{",i+3),binding=name(row[i+1]);
        if(open<0)throw SyntaxError("missing test loop body");
        const range=row.slice(i+3,open),end=groupEnd(row,open);
        let head:string;
        if(range.length===3&&range[1]===".."){
          head="let "+binding+" = "+scalar(range[0],key)+"; "+binding+" < "+scalar(range[2],key)+"; "+binding+"++";
        }else if(range[0]==="["&&groupEnd(range,0)===range.length){
          const list=parts(range.slice(1,-1),true);
          if(!list.length||list.some(a=>a.length!==1))throw SyntaxError("invalid test loop values");
          head="const "+binding+" of ["+list.map(a=>scalar(a[0],key)).join(", ")+"]";
        }else throw SyntaxError("unsupported indexed test loop");
        binds.set(binding,key);
        out.push("for ("+head+") {\n"+indent(body(row.slice(open+1,end-1)))+"\n}");
        binds.delete(binding);
        i=end;
        continue;
      }
      const end=statementEnd(row,i);
      if(end<0)throw SyntaxError("unterminated indexed test action");
      const r=row.slice(i,end);
      if(first==="let"){
        const init=shape(r.slice(0,12),"let mut @binding = @id::<@t>::@method(",{id});
        if(!init||key||!model.supported.has(init.t)||!scope.primitive(init.t)||groupEnd(r,11)!==r.length)
          throw SyntaxError("unverified test constructor");
        key=init.t;
        imports.add(key);
        const local=name(init.binding);
        const value=call(init.method,r.slice(12,-1));
        binds.set(local,model.name);
        out.push("const "+local+" = "+value.text+";");
      }else if(["assert_eq","assert_ne"].includes(first)&&r[1]==="!"&&r[2]==="("&&groupEnd(r,2)===r.length){
        const [a,b,...extra]=parts(r.slice(3,-1),true);
        if(!a||!b||extra.length||!scope.prelude(first)||binds.has(first))throw SyntaxError("unsupported indexed assertion");
        const left=operand(a),right=operand(b,left.type);
        imports.add(first);
        out.push(first+"("+left.text+", "+right.text+");");
      }else if(binds.get(first)===model.name&&r[1]==="."){
        out.push(operand(r).text+";");
      }else throw SyntaxError("unsupported indexed test action");
      i=end+1;
    }
    return out.join("\n");
  }
  const result=body(tokens);
  if(!key)throw SyntaxError("test does not construct an indexed record");
  return result;
}

export function indexedTests(tokens:Row,ctx:RecordIndex){
  const dir:Directives={uses:[],modules:[]},imports=new Set<string>(),lines:Row=[],tests:Row=[],head:Row=[];
  let i=0;
  while(tokens[i]?.startsWith("//"))head.push(tokens[i++]);
  if(tokens[i]!=="use")return;
  i=readDirective(tokens,i,dir);
  const [u,...rest]=dir.uses;
  if(!u||rest.length||u.vis||u.extern||u.glob||u.selfImport)return;
  const b=ctx.scope.find(u.path),id=typeName(u.local);
  if(!b?.owner.local||b.kind!=="struct"||!sameBinding(ctx.scope.find([id]),b))return;
  const model=indexedModel(testProviderTokens(b.owner),b.owner);
  if(!model||model.name!==b.name||!ctx.testExport(b.owner,b.name,model.header))return;
  const item=id===b.name?id:b.name+" as "+id,names=new Set([id]);
  while(i<tokens.length){
    if(tokens[i].startsWith("//")){lines.push(tokens[i++]);continue;}
    const {attrs,end}=attributes(tokens,i),fn=functionHeader(tokens,end);
    if(attrs.length!==1||attrs[0].join("")!=="test"||!fn||fn.params.length||fn.result.length||
       fn.generics.length||fn.predicates.length||tokens[fn.body]!=="{")return;
    const name=typeName(fn.name),close=groupEnd(tokens,fn.body);
    if(names.has(name))return;
    names.add(name);
    const body=testBody(model,id,tokens.slice(fn.body+1,close-1),ctx,imports);
    lines.push(attributeComment(["#","[","test","]"]),"export function "+name+"() {",indent(body),"}","");
    tests.push(name+"();");
    i=close;
  }
  if(!tests.length||[...imports].some(id=>names.has(id)))return;
  return [...head,"import { "+item+" } from "+JSON.stringify(ctx.relative(b.owner))+";",
    "import { "+[...imports].sort().join(", ")+" } from "+JSON.stringify(collections)+";","",
    ...lines,"if (import.meta.main) {",...tests.map(indent),"}",""].join("\n");
}
