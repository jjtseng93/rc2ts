// A generated method can take impl Trait<Key> instead of Key directly.
// A caller already holding Key can pass it unchanged only when the
// defining crate actually implements the identity conversion.
import {type RecordBinding,type RecordScope} from "./record-index";
import {decl,bind,equal,formals,members,method,resolve,scalar,type Type} from "./receiver-types";
import {pathAt} from "./record-fields";
import {parametersAt,type Row} from "./item-syntax";
import {metadataAttribute} from "./item-attributes";
import {MethodSyntax} from "./method-syntax";

function identity(b:RecordBinding){
  if(!b.owner.local||b.kind!=="trait")return false;
  const declaration=decl(b),g=formals(b);
  if(g.params.length!==1||g.params[0].length!==1||declaration.row[g.end]!=="{")return false;
  const [item,...others]=members(declaration.row,g.end);
  if(!item||others.length)return false;
  const op=method(item);
  if(!op||op.body||op.receiver!=="value"||op.params.length||op.generics.length||
      op.predicates.length||op.result.join(" ")!==g.params[0][0])return false;
  const matches=b.owner.source().implementations.filter(d=>{
    const {row,start}=d;
    if(row[start+1]!=="<"||row[start+3]!==">"||row[start+4]!==b.name)return false;
    const k=row[start+2],open=start+10;
    if(row.slice(start+5,open+1).join(" ")!=="< "+k+" > for "+k+" {"||
       d.attrs.some(a=>!metadataAttribute(a)))return false;
    const [fn,...rest]=members(row,open);
    if(!fn||rest.length||fn.attrs.some(a=>!metadataAttribute(a)))return false;
    const m=method(fn);
    return m&&m.name===op.name&&m.receiver==="value"&&!m.generics.length&&!m.params.length&&
      !m.predicates.length&&m.result.join(" ")===k&&m.body?.join(" ")==="self";
  });
  return matches.length===1;
}

// The supplied receiver accepts the source key itself. Prove that the
// declaring crate provides an impl of the same conversion trait, with
// exactly that source type and the query's declared target type.
function accepts(b:RecordBinding,source:Type,target:Type){
  if(!source.binding||source.args.length||source.borrow||!target.binding||target.args.length||target.borrow)return false;
  const scope=b.owner,body=decl(b),[fn]=members(body.row,formals(b).end),op=method(fn)!;
  const matches=scope.source().implementations.filter(d=>{
    const {row,start}=d,open=start+7;
    if(row[start+1]!==b.name||row[start+2]!=="<"||row[start+4]!==">"||row[start+5]!=="for"||
       row[open]!=="{"||d.attrs.some(a=>!metadataAttribute(a)))return false;
    if(!equal(resolve(scope,[row[start+3]],new Map()),target)||
       !equal(resolve(scope,[row[start+6]],new Map()),source))return false;
    const [item,...others]=members(row,open);
    if(!item||others.length||item.attrs.some(a=>!metadataAttribute(a)))return false;
    const m=method(item);
    return m&&m.name===op.name&&m.receiver==="value"&&m.body&&!m.generics.length&&!m.params.length&&
      !m.predicates.length&&equal(resolve(scope,m.result,new Map()),target);
  });
  return matches.length===1;
}

function argument(s:RecordScope,row:Row,vars:ReturnType<typeof bind>,actual?:Type):Type{
  const input=new MethodSyntax(row);
  input.need("self",",");
  input.take();
  input.need(":");
  const a=input.rest();
  if(!a.includes("!"))return resolve(s,a,vars);
  const path=pathAt(a),macro=new MethodSyntax(a.slice(path.end));
  macro.need("!");
  const key=macro.group("(");
  macro.done();
  const expanded=s.expand(path.path,key);
  if(!expanded||expanded[0]!=="impl")throw SyntaxError("unverified key parameter");
  const conversion=pathAt(expanded,1),t=s.find(conversion.path);
  const parameters=parametersAt(expanded,conversion.end);
  if(!t||parameters.params.length!==1||parameters.end!==expanded.length||!identity(t))
    throw SyntaxError("unverified identity conversion "+conversion.path.join("::"));
  const type=resolve(s,key,vars);
  if(!equal(type,resolve(s,parameters.params[0],vars)))throw SyntaxError("converted key type mismatch");
  if(actual&&!equal(actual,type)&&accepts(t,actual,type))return actual;
  return type;
}

export function generatedQuery(receiver:Type,name:string,key:Type,supplied=false){
  const b=receiver.binding;
  if(!b||b.kind!=="struct"||!b.owner.local||receiver.borrow||key.borrow)
    throw SyntaxError("expected a by-value query receiver and key");
  const found=b.owner.generatedMethod(b.name,name);
  if(!found)throw SyntaxError("missing generated query "+name);
  const {scope,signature}=found,c=new MethodSyntax(signature);
  const args=c.group("(");
  c.need("->");
  const vars=bind(formals(b).params,receiver.args);
  const input=argument(scope,args,vars,supplied?key:undefined);
  if(!equal(input,key))throw SyntaxError("unexpected query key "+name);
  const result=resolve(scope,c.rest(),vars);
  if(!result.binding&&!(supplied&&scalar(result.name))||result.borrow==="mut")throw SyntaxError("expected a record or enum result");
  return {input,result,scope,signature};
}
