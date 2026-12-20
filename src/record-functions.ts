import {functionHeader,parameter,parts,type Row} from "./item-syntax";
import {attributeComment,metadataAttribute} from "./item-attributes";
import {RecordCode,indent,type Expression} from "./record-code";
import {attributes,type RecordScope} from "./record-index";
import {memberName,pathAt} from "./record-fields";
import {type Ref,ref,RecordSchema,underlying,sameType,type Definition} from "./record-schema";
import {groupEnd,identifierToken,tsName} from "./rust";
import {readDirective,visibility,type Directives,type Visibility} from "./use";

export type FunctionItem={
  scope:RecordScope;
  name:string;vis:Visibility;params:{name:string;type:Ref;mutable:boolean}[];result:Ref;body:Row;source:Row;
};

export function signature(schema:RecordSchema,scope:RecordScope,row:Row,start:number,vis:Visibility,self?:Definition):FunctionItem{
  const fn=functionHeader(row,start);
  if(!fn||fn.generics.length||fn.predicates.length||row[fn.body]!=="{"||groupEnd(row,fn.body)!==row.length)
    throw SyntaxError("unsupported record function signature");
  const params=fn.params.map(p=>{
    const param=parameter(p);
    if(!param)throw SyntaxError("unsupported record parameter");
    return {...param,type:schema.type(scope,param.type)};
  });
  const result=self&&fn.result.join("")==="Self"?ref(self.name,[],self):schema.type(scope,fn.result);
  return {scope,name:fn.name,vis,params,result,body:row.slice(fn.body+1,-1),source:row};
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
    if(attrs.some(a=>!metadataAttribute(a)))return;
    for(const attr of attrs)comments.push(attributeComment(["#","[",...attr,"]"]));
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
  methods=new Map<Definition,Map<string,FunctionItem>>();
  invoke(path:Row,args:Row[],call:boolean,expected?:Ref):Expression{
    const fn=path.length===1&&this.functions.get(path[0]);
    if(fn&&call)return this.call(fn,tsName(fn.name),args);
    if(call&&path.length>1){
      const def=this.receiver(path.slice(0,-1));
      const type=def&&this.schema.modules.get(def.owner)?.get(def.name);
      const method=type&&this.methods.get(type)?.get(path.at(-1)!);
      if(type&&method&&this.scope.accessible(method.scope,method.vis))
        return this.call(method,this.name(type,true,path.at(-2)!)+"."+method.name,args);
    }
    return super.invoke(path,args,call,expected);
  }
  call(fn:FunctionItem,name:string,args:Row[]):Expression{
    if(fn.params.length!==args.length)throw SyntaxError("argument count for "+fn.name);
    const values=args.map((arg,i)=>this.expr(arg,fn.params[i].type).code);
    return {type:fn.result,code:name+"("+values.join(", ")+")"};
  }
  emit(fn:FunctionItem,method=false,infer=false,arrow=false){
    this.locals=new Map();
    const params=fn.params.map(p=>{
      const code=tsName(p.name);
      if(this.locals.has(p.name))throw SyntaxError("duplicate argument "+p.name);
      this.locals.set(p.name,{type:p.type,code,mutable:p.mutable});
      return code+": "+this.type(p.type);
    });
    if(arrow&&infer&&method){
      const result=this.expr(fn.body,fn.result);
      return fn.name+": ("+params.join(", ")+") => "+result.code;
    }
    const head=method?fn.name:(fn.vis&&fn.vis!=="self"?"export ":"")+"function "+tsName(fn.name);
    return head+"("+params.join(", ")+")"+(infer?"":": "+this.type(fn.result))+" {\n"+
      indent(this.body(fn.body,fn.result))+"\n}";
  }
  body(row:Row,result?:Ref):string{
    const lines:string[]=[];
    let start=0;
    for(let i=0;i<=row.length;i++){
      if(i===start&&row[i]?.startsWith("//")){
        lines.push(row[i]);start++;continue;
      }
      if(i===start&&row[i]==="if"){
        const open=row.indexOf("{",i+1),end=groupEnd(row,open);
        if(row[end]!=="else"){
          const test=this.condition(row.slice(i+1,open));
          const outer=this.locals;
          this.locals=new Map(outer);
          const branch=this.body(row.slice(open+1,end-1));
          this.locals=outer;
          lines.push("if ("+test+") {\n"+indent(branch)+"\n}");
          start=end;i=end-1;continue;
        }
      }
      if(["(","[","{"].includes(row[i])){i=groupEnd(row,i)-1;continue;}
      if(i<row.length&&row[i]!==";")continue;
      const stmt=row.slice(start,i).filter(t=>{
        if(!t.startsWith("//"))return true;
        lines.push(t);return false;
      });
      start=i+1;
      if(i===row.length){
        if(!result){
          if(stmt.length)lines.push(this.statement(stmt));
          break;
        }
        const tail=stmt[0]==="return"?stmt.slice(1):stmt;
        lines.push("return "+this.expr(tail,result).code+";");
      }else if(stmt.length)lines.push(this.statement(stmt));
    }
    return lines.join("\n");
  }
  statement(row:Row):string{
    if(row[0]==="let"){
      const mutable=row[1]==="mut",start=mutable?2:1;
      const key=memberName(row[start]),id=tsName(key),eq=row.indexOf("=");
      if(this.locals.has(key)||this.functions.has(key)||eq<start+1||eq>start+1&&row[start+1]!==":")
        throw SyntaxError("unsupported local binding "+key);
      const annotation=row.slice(start+2,eq),rhs=row.slice(eq+1);
      if(annotation.join("")==="&[_]"&&rhs[0]==="match")return this.sliceMatch(rhs,key,mutable);
      const declared=annotation.length?this.schema.type(this.scope,annotation):undefined;
      const value=this.expr(rhs,declared);
      this.locals.set(key,{type:value.type,code:id,mutable});
      // A satisfies expression would narrow the mutable field to its
      // initial variant or boolean literal and reject later Rust writes.
      if(mutable&&value.literal)
        return "let "+id+": "+this.type(declared??value.type)+" = "+value.literal+";";
      return (mutable?"let ":"const ")+id+(declared?": "+this.type(declared):"")+" = "+value.code+";";
    }
    const local=this.locals.get(row[0]);
    if(local&&row[1]==="."&&row[3]==="="){
      const name=memberName(row[2]),def=local.type.def,field=def?.fields?.get(name);
      if(!local.mutable)throw SyntaxError("E0594 immutable binding "+row[0]);
      if(!def||!field||!this.scope.accessible(def.owner,field.vis))throw SyntaxError("unknown or private field "+name);
      return local.code+"."+name+" = "+this.expr(row.slice(4),field.ref).code+";";
    }
    throw SyntaxError("unsupported record statement "+row.slice(0,6).join(" "));
  }
  // Bind an inferred slice only after checking the complete set of unit
  // variants, and check every element against the first nonempty arm.
  private sliceMatch(row:Row,key:string,mutable:boolean){
    if(!identifierToken(row[1])||row[2]!=="{"||groupEnd(row,2)!==row.length)
      throw SyntaxError("expected enum match");
    const arg=this.expr([row[1]]),def=arg.type.def;
    if(!def?.choices||[...def.choices.values()].some(c=>c.tuple||c.fields))throw SyntaxError("expected unit enum");
    const remaining=new Set(def.choices.keys());
    const cases=parts(row.slice(3,-1),true).map(arm=>{
      const {path,end}=pathAt(arm);
      if(arm[end]!=="=>"||arm[end+1]!=="&"||arm[end+2]!=="["||groupEnd(arm,end+2)!==arm.length||
         !remaining.delete(path.at(-1)!))throw SyntaxError("invalid slice arm");
      return {test:this.expr(arm.slice(0,end),arg.type).code,rhs:arm.slice(end+1)};
    });
    const first=cases.find(c=>c.rhs.length>3);
    if(!first||remaining.size)throw SyntaxError("cannot infer exhaustive slice match");
    const element=this.expr(parts(first.rhs.slice(2,-1),true)[0]).type;
    const slice=ref("[]",[element]),name=tsName(key);
    const lines=cases.map(c=>"    case "+c.test+": "+name+" = "+this.expr(c.rhs,slice).code+"; break;");
    this.locals.set(key,{code:name,type:slice,mutable});
    return ["let "+name+": "+this.type(slice)+";","switch ("+arg.code+") {",...lines,"}"].join("\n");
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
