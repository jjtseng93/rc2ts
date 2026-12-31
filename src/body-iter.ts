// Lower methods only for resolved standard types. Receiver expressions and
// closure bodies stay at their source evaluation sites, including on None.
import {ensure} from "./body-inputs";
import {ioResult,mappedIo} from "./body-io";
import {checkIteration,iteration,iteratorPayload as payload,sourceItem} from "./body-iterator-bounds";
import {inferEmpty,open} from "./body-construct";
import {containerVector} from "./body-container-calls";
import {parseBodyType,type BodyType} from "./body-type";
import {rustLiteral} from "./body-operators";
import type {Expr} from "./body-syntax";
import {big,bool,borrowed,compatible,integer,plain,primitive,str,term,unit,value,
  type BodyValues,type Term,type Value,type Variables} from "./body-values";
import type {Row} from "./item-syntax";

type Evaluate=(e:Expr,out:Row,want?:Term)=>Value;
const usize=term("usize"),string=term("String"),refStr=borrowed(str,"shared");
const builtIn=(t:Term)=>!t.def&&!t.binding&&!t.parameter&&!t.region;
const sequence=(t:Term)=>builtIn(t)&&["Vec","array","slice"].includes(t.name);
const text=(t:Term)=>builtIn(t)&&(t.name==="str"||t.name==="String");
const scalar=(t:Term)=>builtIn(t)&&(primitive(t.name)||t.name==="String");
const copy=(t:Term)=>t.borrow==="shared"||!t.borrow&&scalar(t)&&t.name!=="String"&&t.name!=="str";
const clone=(t:Term)=>copy(t)||!t.borrow&&builtIn(t)&&t.name==="String";
const option=(t:Term)=>term("Option",payload(t));
// Keep cmp::Ordering distinct from both integers and atomic::Ordering.
const ordering=term("core.cmp.Ordering");
const sliceView=Symbol("borrowed slice");
type SliceValue=Value&{[sliceView]?:{receiver:string;source:string;collect?:string;items?:string;copied?:boolean}};
const optionView=Symbol("Option method view");
type Optional=Value&{[optionView]?:string|false};
// Cursor results are bare nullable elements. Boxing those values at the
// same call sites as ordinary Options obscures the cursor receiver in AOT.
function pulled(item:Term,ts:string):Optional{
  return {...value(option(item),ts),[optionView]:false};
}
function optionMethod(item:Term,view:string):Optional{
  return {...value(option(item),view+".value"),[optionView]:view};
}
const ord=(t:Term)=>builtIn(t)&&!t.pointee&&t.borrow!=="mut"&&
  (integer(t.name)||t.name==="bool"||t.name==="char"||text(t));
function comparator(space:BodyValues,t:Term){
  ensure(ord(t),"unresolved Ord");
  return text(t)||t.name==="char"?space.helper("cmp_str"):"";
}
function sameRefs(a:Term,b:Term):boolean{
  return a.borrow===b.borrow&&(!a.pointee&&!b.pointee||!!a.pointee&&!!b.pointee&&sameRefs(a.pointee,b.pointee))
    &&a.args.length===b.args.length&&a.args.every((v,i)=>sameRefs(v,b.args[i]));
}
export function exact(a:Term,b:Term){
  inferEmpty(a,b);
  compatible(a,b);
  ensure(sameRefs(a,b),"incompatible argument references");
}
function expected(t:Term|undefined,kind:string,index=0){
  const wanted=t&&builtIn(t)&&t.name===kind?t.args[index]:undefined;
  return wanted?.name==="_"?undefined:wanted;
}
export function defaultValue(item:Term){
  ensure(builtIn(item)&&!item.borrow,"unresolved Default");
  const n=item.name;
  const d=n==="bool"?"false":n==="String"?'""':n==="char"?'"\\0"':n==="Vec"?"[]":big(n)?"0n":primitive(n)&&n!=="str"?"0":undefined;
  ensure(d!==undefined,"unsupported Default on "+n);
  return d;
}
class Call{
  constructor(readonly space:BodyValues,readonly input:Value,readonly name:string,readonly args:Expr[],
    readonly typeArgs:Row[],readonly out:Row,readonly want:Term|undefined,readonly expr:Evaluate,readonly vars:Variables){}
  arity(count:number,generics=0){
    ensure(this.args.length===count&&this.typeArgs.length<=generics,"invalid arguments for "+this.name);
  }
  mut(){
    ensure(this.input.mutable&&this.input.type.borrow!=="shared","E0596 immutable receiver of "+this.name);
    return this.input.write?.()??this.input.ts;
  }
  arg(i:number,t?:Term){
    // A statement hoisted out of a later argument would run before the
    // receiver and might even run on a short-circuited branch.
    const pre:Row=[];
    const v=this.expr(this.args[i],pre,t&&open(t)?undefined:t);
    ensure(!pre.length,"argument setup in "+this.name);
    if(t)exact(v.type,t);
    return v;
  }
  callback(i:number,inputs:Term[],result?:Term){
    const arg=this.args[i],expected=term("fn",...inputs,result??term("_"));
    const pre:Row=[];
    const v=this.expr(arg,pre,arg.kind==="closure"||result?expected:undefined);
    const sig=v.type;
    ensure(!pre.length&&builtIn(sig)&&sig.name==="fn"&&sig.args.length===inputs.length+1,"expected callback for "+this.name);
    inputs.forEach((t,k)=>exact(sig.args[k],t));
    const output=sig.args.at(-1)!;
    if(result)exact(output,result);
    return {ts:v.ts,output,identity:arg.kind==="closure"&&v.identity};
  }
  // Conditional expressions evaluate only one arm, so the function value
  // itself must be safe to construct inside that arm.
  branch(i:number,inputs:Term[],result?:Term){
    ensure(this.args[i].kind==="closure"||this.args[i].kind==="path","side-effectful callback constructor");
    return this.callback(i,inputs,result);
  }
  // A compound expression must run once, even when its value is both
  // inspected and returned. Bind it in the expression, never outside it.
  once(t:Term,render:(name:string)=>string,capture=false){
    const {ts,type}=this.input;
    if(!capture&&/^[\p{ID_Start}_$][\p{ID_Continue}$]*$/u.test(ts))return value(t,"("+render(ts)+")");
    return value(t,"(($input$: "+this.space.spelling(type)+") => "+render("$input$")+")("+ts+")");
  }
}

function vector(c:Call){
  const {name,input:{type:t},space,want}=c,item=t.args[0];
  let {ts}=c.input;
  const mutate=(result:Term,...params:string[])=>{
    const receiver=c.mut();
    return value(result,space.helper("vecOps")+"."+name+"("+[receiver,...params].join(", ")+")");
  };
  switch(name){
    case "iter":case "iter_mut":case "into_iter":
      c.arity(0);
      // Reuse an imported sequence view for shared vector iteration.
      // Result items have a distinct short-circuiting cursor.
      if(name==="iter"&&t.name==="Vec"&&item.name!=="Result"&&space.helpers.has("seq")){
        return cursor(sourceItem(t,name),space.helper("seq")+"("+ts+").iter()",true);
      }
      if(name==="into_iter")ensure(!c.input.write||t.borrow,"E0507 cannot move out of Deref");
      return fromArray(space,name==="iter_mut"?{...c.input,ts:c.mut()}:c.input,name);
    case "split":case "chunks":case "windows":{
      c.arity(1);
      const arg=name==="split"?c.callback(0,[borrowed(item,"shared")],bool).ts:c.arg(0,usize).ts;
      const source=space.helper("Iter")+"."+name+"("+ts+", "+arg+")";
      return cursor(borrowed(term("slice",item),"shared"),source,false,name!=="split");
    }
    case "len":case "is_empty":
      c.arity(0);
      return name==="len"?value(usize,ts+".length"):value(bool,"("+ts+".length === 0)");
    case "get":case "first":case "last":case "get_mut":case "first_mut":case "last_mut":{
      const mutable=name.endsWith("_mut"),get=name.startsWith("get");
      c.arity(get?1:0);
      if(mutable){
        ts=c.mut();
        ensure(!scalar(item)&&!item.borrow,"mutable scalar alias");
      }
      const itemType=borrowed(item,mutable?"mut":"shared");
      const access=get?"["+c.arg(0,usize).ts+"]":name.startsWith("last")?".at(-1)":"[0]";
      return value(option(itemType),"("+ts+access+" ?? null)");
    }
    case "as_slice":case "as_mut_slice":case "as_ref":{
      if(name==="as_ref"&&want?.name!=="slice")return;
      ensure(t.name!=="slice"||name==="as_ref","expected array or Vec");
      c.arity(0);
      const mutable=name==="as_mut_slice";
      if(mutable)ts=c.mut();
      return value(borrowed(term("slice",item),mutable?"mut":"shared"),ts,mutable);
    }
    case "to_vec":case "clone":
      if(name==="clone"&&t.name==="slice")return;
      c.arity(0);
      ensure(clone(item)||space.scalarCopy(item),"unresolved Clone for "+item.name);
      return value(name==="clone"&&t.name==="array"?plain(t):term("Vec",item),ts+".slice()");
    case "contains":{
      c.arity(1);
      ensure(scalar(item),"unresolved PartialEq for "+item.name);
      const v=c.arg(0,borrowed(item,"shared"));
      // Rust float equality does not consider NaN equal to itself.
      return value(bool,"("+ts+".indexOf("+v.ts+") !== -1)");
    }
    case "join":{
      c.arity(1);
      ensure(text(item),"non-string slice join");
      return value(string,ts+".join("+c.arg(0,refStr).ts+")");
    }
    case "reverse":c.arity(0);ts=c.mut();return value(unit,"void "+ts+".reverse()");
    case "swap":
      c.arity(2);return mutate(unit,c.arg(0,usize).ts,c.arg(1,usize).ts);
    case "sort_by":case "sort_unstable_by":{
      c.arity(1);
      const receiver=c.mut(),ref=borrowed(item,"shared");
      const f=c.callback(0,[ref,ref],ordering);
      payload(item);
      return value(unit,space.helper("seq")+"("+receiver+")."+name+"("+f.ts+")");
    }
    case "sort":case "sort_unstable":{
      c.arity(0);
      ensure(builtIn(item)&&(integer(item.name)||["bool","char","String","str"].includes(item.name)),"unresolved Ord");
      const cmp=text(item)||item.name==="char"?comparator(space,item):
        item.name==="bool"?"(a, b) => Number(a) - Number(b)":"(a, b) => a < b ? -1 : a > b ? 1 : 0";
      ensure(item.name!=="bool"||!space.used.has("Number"),"shadowed sort helper");
      return value(unit,"void "+c.mut()+".sort("+cmp+")");
    }
  }
  if(t.name!=="Vec")return;
  switch(name){
    case "insert":case "resize":{
      c.arity(2);
      const index=c.arg(0,usize),v=c.arg(1,item);
      if(name==="resize")ensure(clone(item),"unsupported vector Clone");
      return mutate(unit,index.ts,v.ts);
    }
    case "remove":case "swap_remove":
      c.arity(1);return mutate(item,c.arg(0,usize).ts);
    case "truncate":case "split_off":
      c.arity(1);return mutate(name==="truncate"?unit:term("Vec",item),c.arg(0,usize).ts);
    case "dedup":
      c.arity(0);ensure(scalar(item),"unresolved PartialEq");return mutate(unit);
    case "retain":
      c.arity(1);return mutate(unit,c.callback(0,[borrowed(item,"shared")],bool).ts);
    case "append":{
      c.arity(1);
      const v=c.arg(0,borrowed(term("Vec",item),"mut"));
      ensure(v.ts!==ts,"cannot append a vector to itself");
      return mutate(unit,v.ts);
    }
    case "push":c.arity(1);ts=c.mut();return value(unit,"void "+ts+".push("+c.arg(0,item).ts+")");
    case "pop":c.arity(0);ts=c.mut();return value(option(item),"("+ts+".pop() ?? null)");
    case "clear":c.arity(0);ts=c.mut();return value(unit,"void ("+ts+".length = 0)");
    case "extend":case "extend_from_slice":{
      c.arity(1);ts=c.mut();
      const v=c.arg(0),rhs=v.type;
      if(name==="extend"&&builtIn(rhs)&&rhs.name==="Iterator"){
        exact(rhs.args[0],item);
        const source=(v as SliceValue)[sliceView];
        if(source?.receiver===v.ts&&source.copied&&source.items){
          ensure(source.items!==ts&&source.items!==c.input.ts,"cannot extend from the same vector");
          const vec=space.helper("Vec");
          return value(unit,vec+".extend("+ts+", "+vec+".iter("+source.items+").copied())");
        }
        return value(unit,space.helper("Iter")+".extend("+ts+", "+v.ts+")");
      }
      ensure(sequence(rhs)&&v.ts!==ts&&v.ts!==c.input.ts,"expected an independent sequence in "+name);
      exact(rhs.args[0],item);
      if(name==="extend_from_slice")ensure(rhs.borrow&&(clone(item)||space.scalarCopy(item)),"expected a Clone slice");
      else if(rhs.borrow)ensure(copy(item),"borrowed extend needs Copy");
      return value(unit,space.helper("Vec")+".extend_from_slice("+ts+", "+v.ts+")");
    }
  }
}
function byteRange(range:Extract<Expr,{kind:"range"}>,expr:Evaluate){
  ensure(range.op===".."||range.op==="..="&&range.stop,"invalid byte range");
  const bound=(x:Expr)=>{
    const setup:Row=[],v=expr(x,setup,usize);
    ensure(!v.type.borrow&&!setup.length,"invalid slice endpoint");
    return v.ts;
  };
  const start=range.start?bound(range.start):"0";
  if(!range.stop)return start;
  const stop=bound(range.stop);
  return start+", "+(range.op==="..="?"("+stop+" + 1)":stop);
}
export function textIndex(space:BodyValues,input:Value,index:Expr,expr:Evaluate){
  const t=input.type;
  if(!text(t)||index.kind!=="range")return;
  const source=input.ts+(t.name==="String"&&t.borrow==="mut"?".text":"");
  return value(str,space.helper("utf8")+"("+source+").slice("+byteRange(index,expr)+")");
}
function strings(c:Call){
  const {input:{type:t},name,space}=c;
  const ts=c.input.ts+(t.name==="String"&&t.borrow==="mut"?".text":"");
  const utf8=()=>space.helper("utf8")+"("+ts+")."+name;
  switch(name){
    case "truncate":case "insert":case "insert_str":case "remove":case "split_off":case "extend":{
      ensure(t.name==="String","expected owned String");
      const place=c.mut(),storage=t.borrow==="mut"?place:c.input.stringPlace;
      ensure(storage,"String method requires mutable storage");
      const insert=name==="insert"||name==="insert_str";
      c.arity(insert?2:1);
      const first=c.arg(0,name==="extend"?undefined:usize);
      if(name==="extend"){
        const input=first.type;
        const item=sequence(input)?sourceItem(input,"into_iter"):
          builtIn(input)&&input.name==="Iterator"?input.args[0]:undefined;
        ensure(item&&builtIn(item)&&(item.name==="char"||text(item))&&item.borrow!=="mut","expected text iterator");
      }
      const extra=insert?", "+c.arg(1,name==="insert"?term("char"):refStr).ts:"";
      const result=name==="remove"?term("char"):name==="split_off"?string:unit;
      return value(result,storage+"."+name+"("+first.ts+extra+")");
    }
    case "push":case "push_str":case "clear":case "pop":{
      ensure(t.name==="String","expected owned String");
      const place=c.mut(),storage=t.borrow==="mut"?place:c.input.stringPlace;
      const push=name==="push"||name==="push_str";
      c.arity(push?1:0);
      const arg=push?c.arg(0,name==="push"?term("char"):refStr).ts:"";
      if(storage)return value(name==="pop"?option(term("char")):unit,storage+"."+name+"("+arg+")");
      ensure(name!=="pop"&&/^[\w$]+(?:\.[\w$]+)*$/.test(place),"String method requires a place");
      return value(unit,"void ("+place+(push?" += "+arg:' = ""')+")");
    }
    case "chars":case "bytes":{
      c.arity(0);
      const input=space.helper("str")+"("+ts+")",it=space.helper("Iter");
      return name==="chars"?cursor(term("char"),it+".from("+input+".chars())"):
        cursor(term("u8"),it+".bytes("+input+".chars())",false,true);
    }
    case "as_str":
      if(t.name!=="String")return;
      c.arity(0);return value(refStr,ts);
    case "clone":c.arity(0);return value(t.name==="String"?string:refStr,ts);
    case "to_owned":case "to_string":c.arity(0);return value(string,ts);
    case "into":
      if(!c.want||!builtIn(c.want)||c.want.name!=="String"||c.want.borrow)return;
      c.arity(0);return value(string,ts);
    case "to_lowercase":case "to_uppercase":
      c.arity(0);return value(string,ts+(name==="to_lowercase"?".toLowerCase()":".toUpperCase()"));
    case "to_ascii_lowercase":case "to_ascii_uppercase":
      c.arity(0);return value(string,ts+(name==="to_ascii_lowercase"?
        ".replace(/[A-Z]/g, c => c.toLowerCase())":".replace(/[a-z]/g, c => c.toUpperCase())"));
    case "replace":{
      c.arity(2);
      const pattern=c.arg(0),v=pattern.type;
      ensure(builtIn(v)&&(v.name==="char"&&!v.borrow||text(v)&&v.borrow==="shared"),"unsupported string pattern");
      return value(string,space.helper("replaceStr")+"("+ts+", "+pattern.ts+", "+c.arg(1,refStr).ts+")");
    }
    case "len":case "is_empty":
      c.arity(0);
      if(name==="is_empty"&&space.helpers.has("utf8"))return value(bool,utf8()+"()");
      return name==="len"?value(usize,space.helper("str")+"("+ts+").len()"):value(bool,"("+ts+".length === 0)");
    case "as_bytes":
      c.arity(0);return value(borrowed(term("slice",term("u8")),"shared"),"[..."+space.helper("str")+"("+ts+").as_bytes()]");
    case "char_indices":c.arity(0);return cursor(term("tuple",usize,term("char")),utf8()+"()",true,false);
    case "is_char_boundary":case "split_at":{
      c.arity(1);
      return value(name==="split_at"?term("tuple",refStr,refStr):bool,utf8()+"("+c.arg(0,usize).ts+")");
    }
    case "get":{
      c.arity(1);
      const range=c.args[0];
      ensure(range.kind==="range","expected a byte range");
      return value(option(refStr),utf8()+"("+byteRange(range,c.expr)+")");
    }
    case "lines":c.arity(0);return cursor(refStr,utf8()+"()");
    case "repeat":c.arity(1);return value(string,ts+".repeat("+c.arg(0,usize).ts+")");
    case "split":case "rsplit":case "find":case "rfind":case "strip_suffix":
    case "split_once":case "rsplit_once":case "trim_matches":
    case "contains":case "starts_with":case "ends_with":case "strip_prefix":{
      c.arity(1);
      const arg=c.args[0],borrow=arg.kind==="unary"&&arg.op==="&",pattern=borrow?arg.value:arg;
      const empty=pattern.kind==="array"&&!pattern.items.length;
      const hint=borrow?borrowed(term("slice",term("char")),"shared"):{...term("array",term("char")),length:0};
      const v=c.arg(0,empty?hint:undefined);
      const ch=v.type.name==="char"&&!v.type.borrow;
      const item=v.type.args[0];
      const list=builtIn(v.type)&&(v.type.name==="array"||v.type.name==="slice"&&v.type.borrow==="shared")&&
        v.type.borrow!=="mut"&&builtIn(item)&&item.name==="char"&&!item.borrow;
      ensure(list||builtIn(v.type)&&(ch||text(v.type)&&v.type.borrow),"unsupported string pattern");
      const call=()=>utf8()+"("+v.ts+")";
      if(name==="trim_matches"){
        ensure(ch||list,"trim_matches requires a scalar pattern");
        return value(refStr,call());
      }
      // A multi-character substring can overlap itself. Only a scalar
      // separator exposes the same partition in both directions.
      if(name==="split"||name==="rsplit")return cursor(refStr,call(),ch||list,false);
      if(name==="split_once"||name==="rsplit_once")return value(option(term("tuple",refStr,refStr)),call());
      if(name==="find"||name==="rfind")return value(option(usize),call());
      if(name==="strip_suffix"||name==="strip_prefix"&&list)return value(option(refStr),call());
      if(name==="strip_prefix")return value(option(refStr),space.helper("str")+"("+ts+").strip_prefix("+v.ts+").value");
      if(list)return value(bool,call());
      const op=name==="contains"?"includes":name==="starts_with"?"startsWith":"endsWith";
      return value(bool,ts+"."+op+"("+v.ts+")");
    }
    case "trim":c.arity(0);return value(refStr,utf8()+"()");
    case "trim_start":case "trim_end":case "trim_ascii":case "trim_ascii_start":case "trim_ascii_end":{
      c.arity(0);
      // Unicode White_Space includes NEL and excludes BOM, unlike JS trim.
      const ws=name.startsWith("trim_ascii")?"[\\t\\n\\f\\r ]":"\\p{White_Space}";
      const begin="^"+ws+"+",end=ws+"+$";
      const re=name.endsWith("_start")?begin:name.endsWith("_end")?end:begin+"|"+end;
      return value(refStr,ts+".replace(/"+re+'/gu, "")');
    }
    case "is_ascii":c.arity(0);return value(bool,"/^[\\x00-\\x7f]*$/.test("+ts+")");
  }
}

function character(c:Call){
  const {name,input:{type,ts},space}=c;
  const ch=type.name==="char";
  if(ch&&(name==="to_digit"||name==="is_digit")){
    c.arity(1);
    const radix=c.arg(0,term("u32"));
    const digit=space.helper("to_digit")+"("+ts+", "+radix.ts+")";
    return name==="to_digit"?value(option(term("u32")),digit):value(bool,"("+digit+" !== null)");
  }
  if(ch&&(name==="to_ascii_lowercase"||name==="to_ascii_uppercase")){
    c.arity(0);
    return value(term("char"),ts+(name==="to_ascii_lowercase"?
      ".replace(/[A-Z]/, c => c.toLowerCase())":".replace(/[a-z]/, c => c.toUpperCase())"));
  }
  if(ch&&name==="len_utf8"){c.arity(0);return value(usize,space.helper("str")+"("+ts+").len()");}
  if(ch&&name==="len_utf16"){c.arity(0);return value(usize,ts+".length");}
  if(ch&&name==="is_whitespace"){c.arity(0);return value(bool,"/^\\p{White_Space}$/u.test("+ts+")");}
  if(name==="is_ascii"){
    c.arity(0);
    return value(bool,ch?"("+ts+".codePointAt(0)! < 128)":"("+ts+" < 128)");
  }
  const classes:Record<string,string>={
    is_ascii_alphanumeric:"0-9A-Za-z",is_ascii_lowercase:"a-z",is_ascii_uppercase:"A-Z",
    is_ascii_hexdigit:"0-9A-Fa-f",is_ascii_whitespace:"\\t\\n\\f\\r ",is_ascii_control:"\\x00-\\x1f\\x7f",
    is_ascii_graphic:"\\x21-\\x7e",is_ascii_punctuation:"\\x21-\\x2f\\x3a-\\x40\\x5b-\\x60\\x7b-\\x7e",
  };
  const helper=name==="is_ascii_digit"||name==="is_ascii_alphabetic";
  if(!helper&&!Object.hasOwn(classes,name))return;
  c.arity(0);
  ensure(ch||!space.used.has("String"),"shadowed String.fromCharCode");
  const input=ch?ts:"String.fromCharCode("+ts+")";
  return value(bool,helper?space.helper(name)+"("+input+")":"/^["+classes[name]+"]$/.test("+input+")");
}

function optional(c:Call){
  const {input:{type:t,ts},name,space,want}=c,item=payload(t.args[0]);
  const direct=(c.input as Optional)[optionView];
  const view=direct&&ts===direct+".value"?direct:undefined;
  const wrap=()=>view?view+".":space.helper("Option")+"("+ts+").";
  switch(name){
    case "is_some":case "is_none":
      c.arity(0);return value(bool,"("+ts+(name==="is_some"?" !==":" ===")+" null)");
    case "unwrap":{
      c.arity(0);
      return value(payload(item),view||direct!==false&&space.helpers.has("Option")?wrap()+"unwrap()":space.helper("unwrapOption")+"("+ts+")");
    }
    case "as_ref":c.arity(0);return value(option(borrowed(item,"shared")),ts);
    case "as_deref":{
      c.arity(0);
      const pointee=item.borrow?plain(item):builtIn(item)&&item.name==="Box"?item.args[0]:
        builtIn(item)&&item.name==="String"?str:builtIn(item)&&item.name==="Vec"?term("slice",item.args[0]):undefined;
      ensure(pointee,"unresolved Deref for "+item.name);
      return value(option(borrowed(pointee,"shared")),ts);
    }
    case "iter":case "into_iter":{
      c.arity(0);
      return cursor(sourceItem(t,name),space.helper("Iter")+".option("+ts+")",true);
    }
    case "into_flat_iter":{
      c.arity(0);
      ensure(!t.borrow&&!item.pointee,"borrowed Option flatten");
      const v=containerVector(value(item,ts),"into_iter",true);
      const source=v?.type??item;
      ensure(sequence(source),"unverified OptionFlatten input");
      const got=sourceItem(source,"into_iter"),snapshot=source.name==="array"&&!source.borrow&&copy(got);
      const items=snapshot?"("+ts+")?.slice()":v?.ts??ts;
      return cursor(got,space.helper("Iter")+".into_flat_iter("+items+")",true);
    }
    case "ok_or":case "ok_or_else":{
      c.arity(1);
      const error=expected(want,"Result",1);
      if(name==="ok_or_else"){
        const f=c.callback(0,[],error);
        return value(term("Result",item,f.output),space.helper("ok_or_else")+"("+ts+", "+f.ts+")");
      }
      // The error expression is eager even when the receiver is Some.
      const fallback=c.arg(0,error),target=term("Result",item,fallback.type);
      return value(target,space.helper("ok_or")+"("+ts+", "+fallback.ts+")");
    }
    case "or":case "or_else":{
      c.arity(1);
      const target=option(item);
      if(name==="or_else"){
        const fn=c.branch(0,[],target);
        return value(target,"("+ts+" ?? ("+fn.ts+")())");
      }
      const ty=space.spelling(target),fallback=c.arg(0,target);
      return value(target,"(($a: "+ty+", $b: "+ty+") => $a ?? $b)("+ts+", "+fallback.ts+")");
    }
    case "filter":{
      c.arity(1);
      const test=c.branch(0,[borrowed(item,"shared")],bool);
      // The predicate may reassign the original Copy local.
      return c.once(option(item),v=>v+" !== null && ("+test.ts+")("+v+") ? "+v+" : null",true);
    }
    case "copied":case "cloned":{
      c.arity(0);
      const target=plain(item);
      ensure(item.borrow&&(name==="copied"?copy(target):clone(target)),"non-copyable optional reference");
      return value(option(target),ts);
    }
    case "expect":
      c.arity(1);return value(payload(item),wrap()+"expect("+c.arg(0,refStr).ts+")");
    case "is_some_and":case "is_none_or":{
      c.arity(1);
      const fn=c.callback(0,[payload(item)],bool);
      return value(bool,wrap()+name+"("+fn.ts+")");
    }
    case "unwrap_or":{
      c.arity(1);
      const fallback=c.arg(0,item);
      return value(payload(item),wrap()+"unwrap_or("+fallback.ts+")");
    }
    case "unwrap_or_else":{
      c.arity(1);
      const f=c.branch(0,[],item);
      return value(item,"("+ts+" ?? ("+f.ts+")())");
    }
    case "unwrap_or_default":{
      c.arity(0);
      if(view&&item.name==="String"&&!item.borrow&&builtIn(item))return value(item,view+".unwrap_or_default()");
      return value(item,"("+ts+" ?? "+defaultValue(item)+")");
    }
    case "map":{
      c.arity(1);
      const f=c.callback(0,[payload(item)],expected(want,"Option"));
      // A borrowed payload in a local can stay narrowed through the call.
      // A compound receiver and a constructed callback must still run once.
      if(item.borrow==="shared"&&c.args[0].kind==="closure"&&/^[\p{ID_Start}_$][\p{ID_Continue}$]*$/u.test(ts))
        return optionMethod(f.output,space.helper("Option")+"("+ts+" === null ? null : ("+f.ts+")("+ts+"))");
      return optionMethod(f.output,wrap()+"map("+f.ts+")");
    }
    case "and_then":{
      c.arity(1);
      const f=c.callback(0,[payload(item)],want);
      ensure(builtIn(f.output)&&f.output.name==="Option","expected an Option callback");
      const r=option(f.output.args[0]);
      return value(r,wrap()+"map_or<"+space.spelling(r)+">(null, "+f.ts+")");
    }
    case "map_or":{
      c.arity(2);
      const fallback=c.arg(0,want),f=c.callback(1,[payload(item)],fallback.type);
      return value(f.output,wrap()+"map_or("+fallback.ts+", "+f.ts+")");
    }
  }
}
function result(c:Call){
  const {input:{type:t,ts},name,space,want}=c,[item,error]=t.args;
  switch(name){
    case "is_ok":case "is_err":
      c.arity(0);return value(bool,(name==="is_err"?"!":"")+ts+".ok");
    case "ok":case "err":{
      c.arity(0);
      const ok=name==="ok";
      return c.once(option(t.args[ok?0:1]),v=>v+".ok ? "+(ok?v+".value : null":"null : "+v+".error"));
    }
    case "unwrap":
      c.arity(0);ensure(scalar(t.args[1]),"Result::unwrap needs Debug");
      return value(t.args[0],space.helper("unwrap")+"("+ts+")");
    case "as_ref":
      c.arity(0);
      return value(term("Result",borrowed(item,"shared"),borrowed(error,"shared")),ts);
    case "unwrap_or":{
      c.arity(1);
      const fallback=c.arg(0,item);
      const args="$r: "+space.spelling(t)+", $other: "+space.spelling(item);
      return value(item,"(("+args+") => $r.ok ? $r.value : $other)("+ts+", "+fallback.ts+")");
    }
    case "unwrap_or_default":
      c.arity(0);
      return c.once(item,v=>v+".ok ? "+v+".value : "+defaultValue(item));
    case "unwrap_or_else":{
      c.arity(1);
      const f=c.branch(0,[error],item);
      return c.once(item,v=>v+".ok ? "+v+".value : ("+f.ts+")("+v+".error)");
    }
    case "is_ok_and":case "is_err_and":{
      c.arity(1);
      const ok=name==="is_ok_and",f=c.branch(0,[ok?item:error],bool);
      return c.once(bool,v=>(ok?"":"!")+v+".ok ? ("+f.ts+")("+v+(ok?".value":".error")+") : false");
    }
    case "map":case "map_err":case "and_then":case "or_else":{
      c.arity(1);
      const ok=name==="map"||name==="and_then",chain=name==="and_then"||name==="or_else";
      const fn=c.branch(0,[ok?item:error],chain?want:expected(want,"Result",ok?0:1));
      let target:Term;
      if(chain){
        target=fn.output;
        ensure(builtIn(target)&&target.name==="Result"&&!target.borrow,"expected a Result callback");
        const other=target.args[ok?1:0];
        if(other.name!=="!")exact(other,ok?error:item);
        target=ok?term("Result",target.args[0],error):term("Result",item,target.args[1]);
      }else target=ok?term("Result",fn.output,error):term("Result",item,fn.output);
      if(name==="map_err"&&ioResult(c.input)==="native")return mappedIo(target,ts+".map_err("+fn.ts+")");
      return c.once(target,v=>{
        const invoke="("+fn.ts+")("+v+(ok?".value":".error")+")";
        const arm=chain?invoke:space.helper(ok?"Ok":"Err")+"("+invoke+")";
        return v+".ok ? "+(ok?arm+" : "+v:v+" : "+arm);
      });
    }
  }
}

// Only slices (and a reversed view of one) support all three operations
// len, rev and next_back in this adapter. Filtering loses that guarantee.
export function rangeCursor(space:BodyValues,first:Value,last:Value){
  return cursor(first.type,space.helper("Iter")+".range("+first.ts+", "+last.ts+")",true);
}
export function cursor(item:Term,ts:string,doubleEnded=false,exactSize=doubleEnded){
  const type:Term={...term("Iterator",payload(item)),doubleEnded,exactSize};
  return value(type,ts,true);
}
export function coerceIterator(space:BodyValues,v:Value,want:Term){
  if(v.type.name==="!")return v;
  checkIteration(v.type,want);
  const t=iteration(v.type);
  if(want.name!=="IntoIterator"||t.name==="IntoIterator")return {...v,type:want};
  const snapshot=t.name==="array"&&!t.borrow&&copy(t.args[0]);
  const ctor=space.helper("IntoIterator")+(t.name==="Iterator"?".cursor(":".from(");
  return value(want,ctor+v.ts+(snapshot?".slice()":"")+")");
}
function fromArray(space:BodyValues,v:Value,name:string){
  const item=sourceItem(v.type,name);
  // A by-value Copy array must retain the original elements even if
  // the caller subsequently mutates its own copy.
  const snapshot=name==="into_iter"&&v.type.name==="array"&&!v.type.borrow&&copy(item);
  const cls=space.helper("Iter");
  const rows=sequence(item)||item.container?.kind==="SmallVec";
  const ctor=builtIn(item)&&item.name==="Result"?cls+".results":rows?cls+".rows":"new "+cls;
  const result:SliceValue=cursor(item,ctor+"("+v.ts+(snapshot?".slice()":"")+")",true);
  if(name==="iter"&&item.name!=="Result")result[sliceView]={receiver:result.ts,source:cls+".slice("+v.ts+")",items:v.ts};
  if(name==="into_iter"&&v.type.name==="Vec"&&!v.type.borrow)result.intoItems=v.ts;
  return result;
}
// Resolve every concrete segment in its original scope, even when the
// argument list contains holes. Never treat a user-defined Vec as std Vec.
export function collectionHint(space:BodyValues,row:Row,vars:Variables){
  function hint(type:BodyType):Term{
    if(type.kind==="infer")return term("_");
    if(type.kind==="group")return hint(type.inner);
    if(type.kind==="tuple"&&type.items.length)return term("tuple",...type.items.map(hint));
    if(type.kind==="path"&&!type.path.call&&!type.path.qualifier&&type.path.args.slice(0,-1).every(a=>!a.length)){
      const args=(type.path.args.at(-1)??[]).map(a=>a.kind==="type"?hint(a.type):space.argument(a,vars));
      return space.named(type.path.segments,args,vars);
    }
    return space.resolve(type,vars);
  }
  return hint(parseBodyType(row));
}
export function inferred(pattern:Term,found:Term):Term{
  ensure(found.name!=="_","unresolved type placeholder");
  if(pattern.name==="_")return found;
  ensure(pattern.args.length===found.args.length,"mismatched collection arguments");
  const args=pattern.args.map((a,i)=>inferred(a,found.args[i]));
  exact(found,{...pattern,args});
  return found;
}
// Consume a fresh, unbound slice map directly. Once the cursor is
// assigned or another adapter intervenes, its current state is required.
export function collectedItems(input:Value){
  const source=(input as SliceValue)[sliceView];
  const direct=source?.receiver===input.ts?source.collect:undefined;
  return direct??input.intoItems??input.ts+".collect()";
}
function collected(c:Call,item:Term){
  c.arity(0,1);
  const row=c.typeArgs[0],{space,vars,input:{ts}}=c;
  const target=row&&row.join("")!=="_"?collectionHint(space,row,vars):c.want;
  ensure(target&&!target.borrow,"unknown collect target");
  const specialized=space.collect?.(target,item,c.input);
  if(specialized)return specialized;
  ensure(builtIn(target),"unknown collect target");
  if(target.name==="Vec"){
    return value(inferred(target,term("Vec",item)),collectedItems(c.input));
  }
  if(target.name==="Result"){
    ensure(builtIn(item)&&item.name==="Result"&&!item.borrow,"expected a Result iterator");
    const [ok,err]=item.args,values=term("Vec",ok);
    const inner=target.args[0].name==="_"?expected(c.want,"Result"):target.args[0];
    ensure(inner&&builtIn(inner)&&inner.name==="Vec"&&!inner.borrow,"unknown Result collection");
    inferred(inner,values);
    return value(inferred(target,term("Result",values,err)),ts+".collect_result()");
  }
  ensure(target.name==="String"&&builtIn(item)&&(item.name==="char"||text(item)),"unresolved FromIterator");
  return value(target,ts+'.collect().join("")');
}
function parameter(x:Expr,id:string){
  return x.kind==="path"&&!x.path.qualifier&&x.path.segments.length===1&&x.path.segments[0]===id&&!x.path.args[0].length;
}
// Compare only an already-checked char parameter and literal scalars.
// Any capture or executable right-hand side must stay in the callback.
function charPredicate(c:Call,item:Term){
  const fn=c.args[0];
  if(!builtIn(item)||item.borrow||item.name!=="char"||fn.kind!=="closure"||fn.params[0].length!==1)return;
  const values:Row=[];
  const id=fn.params[0][0];
  let include:boolean|undefined;
  function read(x:Expr):boolean{
    if(x.kind==="group")return read(x.inner);
    if(x.kind!=="binary")return false;
    if(x.op==="&&"||x.op==="||"){
      include??=x.op==="||";
      return include===(x.op==="||")&&read(x.lhs)&&read(x.rhs);
    }
    if(x.op!=="=="&&x.op!=="!=")return false;
    include??=x.op==="==";
    const a=x.lhs,b=x.rhs;
    if(include!==(x.op==="==")||a.kind!=="unary"||a.op!=="*"||!parameter(a.value,id)||
       b.kind!=="literal"||!b.token.startsWith("'"))return false;
    values.push(rustLiteral(b.token).ts);
    return true;
  }
  if(read(fn.body))return c.space.helper("charTest")+"("+include+", "+values.join(", ")+")";
}

function iterator(c:Call){
  const {input:{type},name,space,want}=c;
  let {ts}=c.input;
  const {doubleEnded,exactSize,peek,args:[item]}=type;
  const call=(args="")=>ts+"."+name+"("+args+")";
  switch(name){
    case "into_iter":c.arity(0);return value(type,ts,true);
    case "by_ref":c.arity(0);ts=c.mut();return value(borrowed(type,"mut"),ts,true);
    case "peekable":{
      c.arity(0);
      const t:Term={...term("Iterator",item),peek:true};
      return value(t,call(),true);
    }
    case "peek":
      c.arity(0);ts=c.mut();ensure(peek,"expected a Peekable");
      return pulled(borrowed(item,"shared"),call());
    case "len":c.arity(0);ensure(exactSize,"unknown iterator length");return value(usize,call());
    case "rev":case "next_back":
      c.arity(0);
      ensure(doubleEnded,"missing double-ended cursor");
      if(name==="rev")return cursor(item,call(),true,exactSize);
      ts=c.mut();return pulled(item,call());
    case "next":c.arity(0);ts=c.mut();return pulled(item,call());
    case "last":c.arity(0);return pulled(item,call());
    case "min":case "max":case "min_by":case "max_by":{
      const by=name.endsWith("_by");
      c.arity(by?1:0);
      const ref=borrowed(item,"shared");
      const cmp=by?c.callback(0,[ref,ref],ordering).ts:comparator(space,item);
      const view=cmp&&!by?ts+"."+name+"_by("+cmp+")":call(cmp);
      return optionMethod(item,view);
    }
    case "nth":c.arity(1);ts=c.mut();return pulled(item,call(c.arg(0,usize).ts));
    case "count":c.arity(0);return value(usize,call());
    case "collect":return collected(c,item);
    case "cloned":case "copied":{
      c.arity(0);
      const t=plain(item);
      ensure(item.borrow==="shared"&&(name==="copied"?copy(t):clone(t)),"non-copyable iterator reference");
      // A scalar or shared handle already has the representation of its copy.
      const result:SliceValue=cursor(t,ts,doubleEnded,exactSize);
      const source=(c.input as SliceValue)[sliceView];
      if(name==="copied"&&source?.receiver===ts&&source.items&&!source.collect)
        result[sliceView]={...source,copied:true};
      return result;
    }
    case "map":case "filter_map":case "find_map":{
      c.arity(1);
      if(name==="find_map")ts=c.mut();
      const f=c.callback(0,[item],name==="find_map"?want:undefined);
      if(name==="map"){
        // &str and String are immutable JS strings. The type conversion
        // still changes the ownership of the cursor's returned values.
        if(f.identity&&text(item)&&item.borrow==="shared"&&text(f.output)&&
          f.output.name==="String"&&!f.output.borrow)return cursor(f.output,ts,doubleEnded,exactSize);
        // TS otherwise widens an inferred tuple from a callback to T[].
        const tuple=f.output.name==="tuple"&&builtIn(f.output);
        const method=(tuple?".map<"+space.spelling(f.output)+">":".map")+"("+f.ts+")";
        const mapped:SliceValue=cursor(f.output,ts+method);
        const source=(c.input as SliceValue)[sliceView];
        if(source&&ts===source.receiver&&!source.collect&&c.args[0].kind==="closure")
          mapped[sliceView]={receiver:mapped.ts,source:source.source,collect:source.source+method+".collect()"};
        return mapped;
      }
      ensure(builtIn(f.output)&&f.output.name==="Option","expected optional callback in "+name);
      const t=payload(f.output.args[0]);
      return name==="find_map"?pulled(t,call(f.ts)):cursor(t,call(f.ts));
    }
    case "flatten":{
      c.arity(0);
      ensure(sequence(item),"flatten needs an array, vector or slice");
      return cursor(sourceItem(item,"into_iter"),call());
    }
    case "flat_map":{
      c.arity(1);
      const f=c.callback(0,[item]),output=iteration(f.output);
      if(builtIn(output)&&(output.name==="Iterator"&&output.borrow!=="shared"||
        output.name==="IntoIterator"&&!output.borrow))
        return cursor(output.args[0],space.helper("Iter")+".cursors("+ts+").flat_map("+f.ts+")");
      ensure(sequence(output),"flat_map needs an array, vector, slice or cursor");
      return cursor(sourceItem(output,"into_iter"),call(f.ts));
    }
    case "filter":case "take_while":case "find":{
      c.arity(1);
      if(name==="find")ts=c.mut();
      const f=c.callback(0,[borrowed(item,"shared")],bool);
      const test=charPredicate(c,item)??f.ts;
      return name==="find"?pulled(item,call(test)):cursor(item,call(test));
    }
    case "all":case "any":case "position":{
      c.arity(1);ts=c.mut();
      const f=c.callback(0,[item],bool);
      return value(name==="position"?option(usize):bool,call(f.ts));
    }
    case "skip":case "take":c.arity(1);return cursor(item,call(c.arg(0,usize).ts));
    case "enumerate":c.arity(0);return cursor(term("tuple",usize,item),call());
    case "for_each":c.arity(1);return value(unit,call(c.callback(0,[item],unit).ts));
    case "fold":{
      c.arity(2);
      const initial=c.arg(0,want),f=c.callback(1,[initial.type,item],initial.type);
      return value(initial.type,call(initial.ts+", "+f.ts));
    }
    case "chain":case "zip":{
      c.arity(1);
      const v=c.arg(0),type=iteration(v.type);
      const other=sequence(type)?fromArray(space,{...v,type},"into_iter"):v;
      ensure(builtIn(other.type)&&other.type.name==="Iterator","expected iterator in "+name);
      const right=other.type.args[0];
      if(name==="chain")exact(item,right);
      return cursor(name==="chain"?item:term("tuple",item,right),call(other.ts));
    }
  }
}
export function iteratorMethod(space:BodyValues,input:Value,name:string,args:Expr[],typeArgs:Row[],out:Row,
    want:Term|undefined,expr:Evaluate,vars:Variables=new Map()):Value|undefined{
  const t=iteration(input.type);
  if(t!==input.type)input={...input,type:t};
  if(!builtIn(t))return;
  const c=new Call(space,input,name,args,typeArgs,out,want,expr,vars);
  if(name==="cmp"&&ord(t)&&(text(t)||t.name==="char")){
    c.arity(1);
    const other=c.arg(0,borrowed(plain(t),"shared"));
    return value(ordering,space.helper("cmp_str")+"("+input.ts+", "+other.ts+")");
  }
  if(sequence(t))return vector(c);
  if(text(t))return strings(c);
  if(t.name==="Iterator"){
    ensure(t.borrow!=="shared"||name==="len","expected a mutable iterator");
    return iterator(c);
  }
  if(t.name==="IntoIterator"&&name==="into_iter"&&!t.borrow){
    c.arity(0);
    return cursor(t.args[0],input.ts+".into_iter()");
  }
  if(t.name==="Option")return optional(c);
  if(t.name==="Result")return result(c);
  if(t.name==="bool"&&(name==="then"||name==="then_some")){
    c.arity(1);
    const target=expected(want,"Option");
    if(name==="then"){
      const f=c.callback(0,[],target);
      if(c.args[0].kind==="closure"&&!c.args[0].move)
        return value(option(f.output),"("+input.ts+" ? ("+f.ts+")() : null)");
      return value(option(f.output),space.helper("then_lazy")+"("+input.ts+", "+f.ts+")");
    }
    const arg=c.arg(0,target);
    return value(option(arg.type),space.helper("then_some")+"("+input.ts+", "+arg.ts+")");
  }
  if(name==="to_string"&&(integer(t.name)||t.name==="char"||t.name==="bool")){
    c.arity(0);return value(string,"("+input.ts+").toString()");
  }
  if(t.name==="char"||t.name==="u8")return character(c);
  return;
}
