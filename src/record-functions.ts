import {functionHeader,parameter,parts,type Row} from "./item-syntax";
import {RecordCode,indent,type Expression} from "./record-code";
import {attributes,type RecordScope} from "./record-index";
import {memberName} from "./record-fields";
import {type Ref,ref,RecordSchema,underlying,sameType} from "./record-schema";
import {groupEnd,tsName} from "./rust";
import {readDirective,visibility,type Directives,type Visibility} from "./use";

export type FunctionItem={
  name:string;vis:Visibility;params:{name:string;type:Ref;mutable:boolean}[];result:Ref;body:Row;source:Row;
};

export function signature(schema:RecordSchema,scope:RecordScope,row:Row,start:number,vis:Visibility):FunctionItem{
  const fn=functionHeader(row,start);
  if(!fn||fn.generics.length||fn.predicates.length||row[fn.body]!=="{"||groupEnd(row,fn.body)!==row.length)
    throw SyntaxError("unsupported record function signature");
  const params=fn.params.map(p=>{
    const param=parameter(p);
    if(!param)throw SyntaxError("unsupported record parameter");
    return {...param,type:schema.type(scope,param.type)};
  });
  return {name:fn.name,vis,params,result:schema.type(scope,fn.result),body:row.slice(fn.body+1,-1),source:row};
}

// A record module may contain multiple helpers. Match the complete stream
// before translating any item or registering an import on the module graph.
export function recordItems(input:Row){
  const directives:Directives={uses:[],modules:[]};
  const items:{row:Row;start:number;vis:Visibility;comments:string[]}[]=[];
  let comments:string[]=[],header:string[]=[];
  for(let i=0;i<input.length;){
    if(input[i].startsWith("//")){comments.push(input[i++]);continue;}
    const {attrs,end}=attributes(input,i);
    if(attrs.some(a=>!["allow","warn","deny","expect","doc","inline","must_use","cold"].includes(a[0])))return;
    const access=visibility(input,end);
    const start=access.end;
    if(input[start]==="use"&&!access.scope){
      const next=readDirective(input,end,directives);
      if(next<=i)return;
      header.push(...comments);comments=[];
      i=next;
      continue;
    }
    let next:number;
    if(input[start]==="fn"){
      const fn=functionHeader(input,start);
      if(!fn||fn.generics.length||fn.predicates.length||input[fn.body]!=="{")return;
      next=groupEnd(input,fn.body);
    }else if(input[start]==="type"&&input[start+2]==="="){
      next=input.indexOf(";",start)+1;
      if(!next)return;
    }else if(input[start]==="struct"&&input[start+2]==="{")next=groupEnd(input,start+2);
    else return;
    items.push({row:input.slice(i,next),start:start-i,vis:access.scope,comments});
    comments=[];
    i=next;
  }
  if(directives.uses.some(u=>u.glob||u.vis||u.extern||u.local==="_"))return;
  return {uses:directives.uses,items,header,footer:comments};
}

export class RecordFunctions extends RecordCode{
  functions=new Map<string,FunctionItem>();
  invoke(path:Row,args:Row[],call:boolean,expected?:Ref):Expression{
    const fn=path.length===1&&this.functions.get(path[0]);
    if(fn&&call)return this.call(fn,tsName(fn.name),args);
    return super.invoke(path,args,call,expected);
  }
  call(fn:FunctionItem,name:string,args:Row[]):Expression{
    if(fn.params.length!==args.length)throw SyntaxError("argument count for "+fn.name);
    const values=args.map((arg,i)=>this.expr(arg,fn.params[i].type).code);
    return {type:fn.result,code:name+"("+values.join(", ")+")"};
  }
  emit(fn:FunctionItem,method=false){
    this.locals=new Map();
    const params=fn.params.map(p=>{
      const code=tsName(p.name);
      if(this.locals.has(p.name))throw SyntaxError("duplicate argument "+p.name);
      this.locals.set(p.name,{type:p.type,code,mutable:p.mutable});
      return code+": "+this.type(p.type);
    });
    const head=method?fn.name:(fn.vis&&fn.vis!=="self"?"export ":"")+"function "+tsName(fn.name);
    return head+"("+params.join(", ")+"): "+this.type(fn.result)+" {\n"+
      indent(this.body(fn.body,fn.result))+"\n}";
  }
  body(row:Row,result:Ref):string{
    const comments=row.filter(t=>t.startsWith("//"));
    return [...comments,"return "+this.expr(row.filter(t=>!t.startsWith("//")),result).code+";"].join("\n");
  }
  // A slice iterator's map closure borrows each source element. Only
  // eliminate an explicit dereference for scalars and immutable strings.
  collection(row:Row,type:Ref):Expression|undefined{
    if(row[1]!=="."||row.slice(2,7).join("")!=="iter().map"||row[7]!=="(")return;
    const end=groupEnd(row,7);
    if(row.slice(end).join("")!==".collect()")return;
    const input=this.locals.get(row[0]);
    if(input?.type.name!=="[]")throw SyntaxError("expected borrowed collection");
    const output=underlying(type),element=input.type.args[0];
    const map=output.name==="BTreeMap";
    if(!map&&output.name!=="Vec")throw SyntaxError("unsupported collection");
    if(map&&!output.args[0].def?.choices)throw SyntaxError("unsupported map key");
    if(map&&[...output.args[0].def!.choices!.values()].some(v=>v.tuple||v.fields))
      throw SyntaxError("ordered collection requires unit keys");
    const closure=row.slice(8,end-1);
    if(closure[0]!=="|")throw SyntaxError("expected mapping closure");
    const tuple=closure[1]==="(";
    const close=tuple?groupEnd(closure,1):2;
    if(closure[close]!=="|"||tuple&&element.name!=="()")throw SyntaxError("invalid map pattern");
    const bindings=tuple?parts(closure.slice(2,close-1)):[[closure[1]]];
    const types=tuple?element.args:[element];
    if(types.length!==bindings.length)throw SyntaxError("invalid map pattern arity");
    const prev=this.locals;
    this.locals=new Map(prev);
    const names=bindings.map((p,i)=>{
      if(p.length!==1)throw SyntaxError("unsupported map binding");
      const key=memberName(p[0]),code=tsName(key);
      this.locals.set(key,{type:types[i],code});
      return code;
    });
    const target=map?ref("()",output.args):output.args[0];
    const value=this.expr(closure.slice(close+1),target);
    this.locals=prev;
    const param=tuple?"(["+names.join(", ")+"])":names[0];
    const mapped=input.code+".map("+param+" => "+value.code+")";
    return {code:map?this.use("BTreeMap",true)+".collect("+mapped+")":mapped,type};
  }
  expr(row:Row,expected?:Ref):Expression{
    if(expected&&row.length>7){
      const value=this.collection(row,expected);
      if(value)return value;
    }
    if(expected&&row.length===2&&row[0]==="*"){
      const local=this.locals.get(row[1]);
      if(local&&sameType(local.type,expected)&&(local.type.name==="str"||local.type.def?.choices))return local;
    }
    if(expected&&row[0]==="("&&row.slice(groupEnd(row,0)).join("")===".into()"&&
        sameType(expected,ref("Cow",[ref("str")]))){
      const value=this.expr(row.slice(1,groupEnd(row,0)-1),ref("str"));
      return {code:this.use("Cow",true)+".Borrowed("+value.code+")",type:expected};
    }
    return super.expr(row,expected);
  }
}
