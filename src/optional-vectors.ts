// A one-field tuple struct storing an optional vector. Keep its methods,
// short-circuit guards and moves, including which input becomes empty.
import {functionHeader,parts,type Row} from "./item-syntax";
import {groupEnd} from "./rust";
import {metadataAttribute} from "./item-attributes";
import {type RecordBinding} from "./record-index";
import {typeName} from "./record-fields";
import {bind,decl,formals,region,types,type Method} from "./receiver-types";
import {CollectionTypes,type ElementType} from "./collection-types";
import {availableMethods,derivesDefault} from "./shared-storage";
import {MethodSyntax} from "./method-syntax";
import {retainMembers} from "./optional-retain";
import {indent} from "./record-code";

const flat=(row:Row)=>row.join(" ");

// Adapt only optimization wrappers with no computation of their own.
// In particular, a function that logs or drops anything is not a hint.
export function coldForwarder(b:RecordBinding){
  if(!b.owner.local||b.kind!=="fn")return false;
  const {row,start,attrs,vis}=decl(b);
  if(vis!=="pub"||attrs.length!==2||!attrs.some(a=>flat(a)==="inline ( never )")||
     !attrs.some(a=>flat(a)==="cold")||!b.owner.prelude("FnOnce"))return false;
  const h=functionHeader(row,start);
  if(!h||h.generics.length!==2||h.params.length!==1||h.result.length!==1||h.predicates.length)return false;
  const [call,ret]=h.generics,arg=h.params[0][0];
  return ret.length===1&&ret[0]===h.result[0]&&call[0]!==ret[0]&&
    flat(call)===call[0]+" : FnOnce ( ) -> "+ret[0]&&flat(h.params[0])===arg+" : "+call[0]&&
    flat(row.slice(h.body))==="{ "+arg+" ( ) }";
}

type Effect="empty"|"clear"|"push"|"append"|"extend"|"prepend"|"slice"|"sliceMut"|"retain";
type Operation={effect:Effect;ts:string;requires?:[string,Effect][]};

function thunk(env:CollectionTypes,row:Row){
  const input=new MethodSyntax(row),name=typeName(input.take()),b=env.scope.find([name]);
  if(!b||!coldForwarder(b))throw SyntaxError("unverified callback wrapper "+name);
  const callee=env.imports.path([name],b,{spec:"@rc2ts/collections",name:"outline"});
  const value=new MethodSyntax(input.group("("));
  input.accept(";");
  input.done();
  value.need("move","||");
  return {body:value.rest(),call:(text:string)=>callee+"(() => "+text+")()"};
}

function matchOption(env:CollectionTypes,fn:Method,vars:Set<string>,elem:ElementType):Operation{
  const input=new MethodSyntax(fn.body!);
  input.need("match","&");
  const mut=input.accept("mut");
  if(fn.params.length>1||(mut?"mut":"shared")!==fn.receiver||!env.scope.prelude("None")||!env.scope.prelude("Some"))
    throw SyntaxError("invalid optional match");
  input.need("self",".","0");
  const [empty,some,...others]=parts(input.group("{"),true);
  input.done();
  if(!empty||!some||others.length||flat(empty.slice(0,2))!=="None =>")throw SyntaxError("expected Option arms");
  const arm=new MethodSyntax(some);
  arm.need("Some","(");
  const value=typeName(arm.take());
  arm.need(")","=>");
  const inner=thunk(env,arm.rest()),call=new MethodSyntax(inner.body);
  if(fn.params.length){
    if(flat(empty.slice(2))!=="( )")throw SyntaxError("unexpected missing filter value");
    return {effect:"retain",ts:retainMembers(env,fn,elem,value,inner)};
  }
  call.need(value,".");
  const op=call.take();
  call.need("(",")");
  call.done();
  const whenMissing=flat(empty.slice(2)),expr=inner.call(value+"."+op+"()");
  if(fn.result[0]==="&"){
    const type=env.read(fn.result,vars);
    if(type.name!=="slice"||type.args[0].text!==elem.text||
        type.borrow!==fn.receiver||op!==(mut?"as_mut_slice":"as_slice")||
        whenMissing!==(mut?"& mut [ ]":"& [ ]"))throw SyntaxError("unsupported slice borrow");
    if(mut){
      const ts=[fn.name+"(): "+type.text+" {","    return "+env.host("match")+"(this.#_0, {",
        "        None: () => [],","        Some: "+value+" => "+expr+",","    });","}"].join("\n");
      return {effect:"sliceMut",ts};
    }
    // Keep both shared slice results at the read site so that AOT can
    // distinguish the element types of adjacent collection traversals.
    const ts=[fn.name+"(): readonly "+type.text+" {","    let "+value+" = this.#_0.get();",
      "    return !"+value+" ? [] : "+expr+";","}"].join("\n");
    return {effect:"slice",ts};
  }
  const clear=op==="clear"&&mut&&whenMissing==="( )"&&!fn.result.length;
  const emptyCheck=op==="is_empty"&&!mut&&whenMissing==="true"&&flat(fn.result)==="bool";
  if(!clear&&!emptyCheck)throw SyntaxError("unsupported Option visitor");
  const result=clear?"":": "+env.host("bool"),prefix=clear?"":"return ";
  const ts=[fn.name+"()"+result+" {","    "+prefix+env.host("match")+"(this.#_0, {",
    "        None: () => "+(clear?"{}":"true")+",","        Some: "+value+" => "+expr+",","    });","}"].join("\n");
  return {effect:clear?"clear":"empty",ts};
}

function guarded(env:CollectionTypes,fn:Method,key:string):Operation{
  const arg=fn.params[0],param=typeName(arg.name),input=new MethodSyntax(fn.body!);
  const mut=flat(arg.type)==="& mut Self";
  if(!mut&&flat(arg.type)!=="& Self")throw SyntaxError("expected a reference to Self");
  input.need("if",param,".");
  const guard=typeName(input.take());
  input.need("(",")","{","return",";","}");
  input.accept(";");
  const inner=thunk(env,input.rest()),line=new MethodSyntax(inner.body);
  const requires:[string,Effect][]=[[guard,"empty"]];
  let effect:Effect,action:string;
  if(line.peek()==="{"){
    if(!mut)throw SyntaxError("cannot swap a shared reference");
    const block=new MethodSyntax(line.group("{"));
    block.need(param,".");
    const method=typeName(block.take());
    block.need("(","self",")",";");
    requires.push([method,"append"]);
    const path=[block.take()];
    while(block.accept("::"))path.push(block.take());
    const swap=env.scope.find(path);
    if(!swap?.external||!/^(?:std|core)::mem::swap$/.test(swap.external)||path.length!==3)
      throw SyntaxError("unverified memory swap");
    block.need("(",param,",","self",")",";");
    block.done();
    effect="prepend";
    action=["{","    "+param+"."+method+"(this);",
      "    "+env.host("swap")+"("+param+".#_0, this.#_0);","}"].join("\n");
  }else{
    line.need("self",".","0",".","get_or_insert_default","(",")",".");
    const operation=line.take();
    line.need("(",param,".");
    let value:string;
    if(mut&&operation==="append"){
      line.need("0",".","as_mut","(",")",".","unwrap","(",")");
      effect="append";
      value=param+".#_0.as_mut().unwrap()";
    }else if(!mut&&operation==="extend_from_slice"){
      const slice=typeName(line.take());
      line.need("(",")");
      requires.push([slice,"slice"]);
      effect="extend";
      value=param+"."+slice+"()";
    }else throw SyntaxError("unsupported collection transfer");
    line.need(")");
    action="this.#_0.get_or_insert_default()."+operation+"("+value+")";
  }
  line.done();
  const ts=[fn.name+"("+param+": "+key+") {","    if ("+param+"."+guard+"()) { return; }",
    indent(inner.call(action)+";"),"}"].join("\n");
  return {effect,ts,requires};
}

export function optionalVector(env:CollectionTypes,b:RecordBinding){
  const d=decl(b),{row}=d,g=formals(b),vars=new Set(bind(g.params).keys()),name=typeName(b.name);
  if(b.owner!==env.scope||b.kind!=="struct"||d.vis!=="pub"||!derivesDefault(d)||
     d.attrs.some(a=>!metadataAttribute(a)&&a[0]!=="derive")||
     g.params.some(r=>r.length!==(r[0]==="'"?2:1))||
     row[g.end]!=="("||groupEnd(row,g.end)!==row.length-1||row.at(-1)!==";")
    throw SyntaxError("expected a defaulted tuple struct");
  const fields=parts(row.slice(g.end+1,-2));
  if(fields.length!==1)throw SyntaxError("expected a single storage field");
  const type=env.read(fields[0],vars);
  if(type.borrow||type.storage!=="Option"||type.args[0].storage!=="ThinVec")
    throw SyntaxError("expected an optional ThinVec");
  const elem=type.args[0].args[0],generic=types(g.params.map(region)),key=name+generic;
  const ts=["export class "+key+" {","    #_0 = new "+type.text+"();",
    "    static default"+generic+"() { return new "+key+"(); }"];
  const methods=availableMethods(b),ops=new Map<string,Operation>(),groups=new Map<string,string[]>();
  for(const [id,{fn,head}]of methods){
    const r=fn.body!;
    let op:Operation;
    if(typeName(id)==="constructor"||id==="default")throw SyntaxError("reserved optional method");
    if(r[0]==="match"&&(!fn.params.length||r.includes("retain")))op=matchOption(env,fn,vars,elem);
    else if(fn.params.length===1&&fn.receiver==="mut"&&!fn.result.length){
      const param=fn.params[0],arg=typeName(param.name);
      if(param.type.at(-1)==="Self"&&r[0]==="if")op=guarded(env,fn,key);
      else if(flat(r)==="self . 0 . get_or_insert_default ( ) . push ( "+arg+" ) ;"){
        const t=env.read(param.type,vars);
        if(t.borrow||t.text!==elem.text)throw SyntaxError("wrong vector element");
        op={effect:"push",ts:id+"("+arg+": "+t.text+") { this.#_0.get_or_insert_default().push("+arg+"); }"};
      }else continue;
    }else continue;
    ops.set(id,op);
    ts.push(indent(op.ts));
    const source=groups.get(head)??[];
    source.push(flat(fn.decl.row));
    groups.set(head,source);
  }
  for(const op of ops.values())for(const [id,effect]of op.requires??[]){
    if(ops.get(id)?.effect!==effect)throw SyntaxError("unverified collection operation "+id);
  }
  ts.push("}");
  const source=[flat(row),...[...groups].map(([head,items])=>head+" { "+items.join(" ")+" }")].join("\n");
  return {ts:ts.join("\n"),source,ops,elem};
}
