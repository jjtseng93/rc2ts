import {close,functionHeader,parameter,parts,type Row} from "./item-syntax";
import {attributeComment,metadataAttribute} from "./item-attributes";
import {RecordCode,indent,stringToken,type Expression,type Local} from "./record-code";
import {attributes,type RecordScope} from "./record-index";
import {memberName,pathAt} from "./record-fields";
import {builtin,derives,enumAttribute,type Ref,ref,RecordSchema,scalarVariants,tupleText,underlying,sameType,type Definition} from "./record-schema";
import {groupEnd,identifierToken,itemEnd,tsName} from "./rust";
import {readDirective,visibility,type Directives,type Visibility} from "./use";
import {entryClosure,matchStatement,equalityAssertion} from "./record-patterns";
import {recordDeref} from "./record-deref";
import {stringMacro,stringMacroCall,type StringMacro} from "./record-macros";
import {matchReturns,matchExpression,matches,selection} from "./record-cases";
import {literalIteration,nonzeroMethod} from "./record-iteration";
import {capturedFormat,environmentFallback} from "./record-strings";

export type FunctionItem={
  scope:RecordScope;
  name:string;vis:Visibility;receiver?:Definition;
  params:{name:string;type:Ref;mutable:boolean;borrow?:boolean;shared?:boolean;iterator?:boolean}[];
  result:Ref;body:Row;source:Row;
};

export function signature(schema:RecordSchema,scope:RecordScope,row:Row,start:number,vis:Visibility,self?:Definition):FunctionItem{
  const fn=functionHeader(row,start);
  if(!fn||fn.generics.length||fn.predicates.length||row[fn.body]!=="{"||groupEnd(row,fn.body)!==row.length)
    throw SyntaxError("unsupported record function signature");
  const receiver=self&&fn.params[0]?.join(" ")==="& mut self"?self:undefined;
  const params=fn.params.slice(receiver?1:0).map((p,i)=>{
    if(i===0&&self&&(self.choices||self.fields&&derives(self,"Copy"))&&p.length===1&&p[0]==="self")
      return {name:"self",type:ref(self.name,[],self),mutable:false};
    const param=parameter(p);
    if(!param)throw SyntaxError("unsupported record parameter");
    const t=param.type;
    if(t[0]==="&"&&t[1]==="mut"){
      const type=schema.type(scope,t.slice(2));
      if(underlying(type).name!=="BTreeMap")throw SyntaxError("unsupported mutable parameter "+param.name);
      return {...param,type,borrow:true};
    }
    if(t[0]==="&"&&!["[","str","'"].includes(t[1])){
      const type=schema.type(scope,t.slice(1));
      if(!underlying(type).def?.choices)throw SyntaxError("expected shared enum parameter");
      return {...param,type,shared:true};
    }
    if(t.slice(0,5).join(" ")==="impl Iterator < Item ="&&t.slice(-3).join(" ")==="> + Clone"&&
        close(t,2)===t.length-3&&scope.prelude("Iterator")&&scope.prelude("Clone")){
      const element=schema.type(scope,t.slice(5,-3));
      if(!sameType(element,ref("Cow",[ref("str")])))throw SyntaxError("unsupported iterator item");
      return {...param,type:ref("[]",[element]),iterator:true};
    }
    return {...param,type:schema.type(scope,t)};
  });
  const result=!fn.result.length?ref("void"):self&&fn.result.join("")==="Self"?ref(self.name,[],self):
    schema.type(scope,self?.owner===scope?fn.result.map(t=>t==="Self"?self.name:t):fn.result);
  return {scope,name:fn.name,vis,params,result,body:row.slice(fn.body+1,-1),source:row,receiver};
}

// A record module may contain multiple helpers. Match the complete stream
// before translating any item or registering an import on the module graph.
export function recordItems(input:Row,allowStatic=false,allowTrack=false,extra?:{plainStruct?:boolean;lifetime?:boolean}){
  const directives:Directives={uses:[],modules:[]};
  const items:{row:Row;start:number;vis:Visibility;comments:string[];offset:number}[]=[];
  let comments:string[]=[],header:string[]=[];
  for(let i=0;i<input.length;){
    if(input[i].startsWith("//")){comments.push(input[i++]);continue;}
    const {attrs,end}=attributes(input,i);
    const access=visibility(input,end);
    const start=access.end;
    if(!attrs.every(a=>input[start]==="enum"||extra?.plainStruct&&input[start]==="struct"?enumAttribute(a,allowStatic):metadataAttribute(a)||
      allowTrack&&input[start]==="fn"&&a.length===1&&a[0]==="track_caller"))return;
    for(const attr of attrs)comments.push(attributeComment(["#","[",...attr,"]"]));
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
      if(!fn||fn.generics.length&&!(extra?.lifetime&&fn.generics.every(p=>p.length===2&&p[0]==="'"))||fn.predicates.length||input[fn.body]!=="{")return;
      next=groupEnd(input,fn.body);
    }else if((input[start]==="const"||allowStatic&&input[start]==="static")&&input[start+2]===":"){
      next=itemEnd(input,start);
      if(input[next-1]!==";")return;
    }else if(input[start]==="type"&&input[start+2]==="="){
      next=input.indexOf(";",start)+1;
      if(!next)return;
    }else if(["struct","enum"].includes(input[start])&&input[start+2]==="{")next=groupEnd(input,start+2);
    else return;
    items.push({row:input.slice(i,next),start:start-i,vis:access.scope,comments,offset:i});
    comments=[];
    i=next;
  }
  if(directives.uses.some(u=>u.glob||u.vis||u.extern||u.local==="_"))return;
  return {uses:directives.uses,items,header,footer:comments};
}

export class RecordFunctions extends RecordCode{
  functions=new Map<string,FunctionItem>();
  constants=new Map<string,Local>();
  macros=new Map<string,StringMacro>();
  methods=new Map<Definition,Map<string,FunctionItem>>();
  private plainCalls=new Set<string>();
  private receiverPlace(place:Local,name:string,method=false){
    const visited=new Set<Definition>();
    for(;;){
      const def=underlying(place.type).def;
      if(!def||visited.has(def))return place;
      if(method?this.methods.get(def)?.has(name)||def.unavailable?.has(name):def.fields?.has(name))return place;
      visited.add(def);
      const via=recordDeref(this.schema,def);
      if(!via)return place;
      place={code:place.code+"."+via.field.name,type:via.field.ref,mutable:via.mutable&&!!(place.mutable||place.borrow)};
    }
  }
  // Resolve a place only through the actual fields and visibility of its
  // receiver. A mutable borrow must refer to the existing storage.
  place(row:Row):Local{
    const local=this.locals.get(row[0]);
    if(!local||local.iterator||local.input)throw SyntaxError("invalid record place "+row[0]);
    let value=local;
    for(let i=1;i<row.length;i+=2){
      if(row[i]!==".")throw SyntaxError("expected field access");
      const name=memberName(row[i+1]);
      value=this.receiverPlace(value,name);
      const def=underlying(value.type).def,field=def?.fields?.get(name);
      if(!def||!field||!this.scope.accessible(def.owner,field.vis))throw SyntaxError("unknown or private field "+name);
      value={code:value.code+"."+name,type:field.ref,mutable:value.mutable||value.borrow};
    }
    return value;
  }
  invoke(path:Row,args:Row[],call:boolean,expected?:Ref):Expression{
    const closure=path.length===1?this.locals.get(path[0]):undefined;
    if(call&&closure?.input){
      if(args.length!==1)throw SyntaxError("invalid closure argument count");
      return {type:ref("void"),code:closure.code+"("+this.expr(args[0],closure.input).code+")"};
    }
    const fn=path.length===1&&this.functions.get(path[0]);
    if(fn&&call&&!closure)return this.call(fn,tsName(fn.name),args);
    if(call&&path.length>1){
      const def=this.receiver(path.slice(0,-1));
      const type=def&&this.schema.modules.get(def.owner)?.get(def.name);
      const method=type&&this.methods.get(type)?.get(path.at(-1)!);
      const unavailable=type?.unavailable?.get(path.at(-1)!);
      if(unavailable)throw unavailable;
      if(type&&method&&!method.receiver&&this.scope.accessible(method.scope,method.vis))
        return this.call(method,this.name(type,true,path.at(-2)!)+"."+method.name,args);
    }
    return super.invoke(path,args,call,expected);
  }
  call(fn:FunctionItem,name:string,args:Row[]):Expression{
    if(fn.params.length!==args.length)throw SyntaxError("argument count for "+fn.name);
    const borrowed=new Set<string>();
    const values=args.map((arg,i)=>{
      const p=fn.params[i];
      if(p.shared){
        if(arg[0]==="&")return this.expr(arg.slice(1),p.type).code;
        if(arg.length!==1||!this.locals.get(arg[0])?.shared)throw SyntaxError("expected immutable reference for "+p.name);
        return this.expr(arg,p.type).code;
      }
      if(p.borrow){
        const explicit=arg[0]==="&"&&arg[1]==="mut";
        const value=this.place(explicit?arg.slice(2):arg);
        if(!sameType(p.type,value.type)||!(value.borrow||explicit&&value.mutable))
          throw SyntaxError("expected mutable borrow for "+p.name);
        if(borrowed.has(value.code))throw SyntaxError("duplicate mutable borrow");
        borrowed.add(value.code);
        return value.code;
      }
      if(p.iterator)return this.borrowedIterator(arg);
      return this.expr(arg,p.type).code;
    });
    return {type:fn.result,code:name+"("+values.join(", ")+")"};
  }
  private borrowedIterator(row:Row){
    // Eager materialisation is valid only for a slice of immutable strings
    // and the side-effect-free Cow::Borrowed constructor.
    if(![".iter().copied().map(",".iter().cloned().map("].includes(row.slice(1,12).join(""))||groupEnd(row,11)!==row.length)
      throw SyntaxError("unsupported iterator conversion");
    const {path,end}=pathAt(row,12);
    const binding=path.length>1&&this.schema.find(this.scope,path.slice(0,-1));
    const convert=path.at(-1)!;
    if(end!==row.length-1||!["Borrowed","from"].includes(convert)||!binding||builtin(binding)!=="Cow")
      throw SyntaxError("expected borrowed Cow mapping");
    const slice=this.expr([row[0]],ref("[]",[ref("str")]));
    return slice.code+".map("+this.use("Cow",true,undefined,path.at(-2)!)+"."+convert+")";
  }
  emit(fn:FunctionItem,method:boolean|"class"=false,infer=false,arrow=false){
    this.locals=new Map(this.constants);
    this.macros=new Map();
    this.plainCalls=new Set(fn.body.filter((_,i,row)=>row[i+1]==="("&&row[i-1]!=="::"&&row[i-1]!=="."));
    if(fn.receiver){
      if(method!=="class")throw SyntaxError("expected class receiver");
      this.locals.set("self",{type:ref(fn.receiver.name,[],fn.receiver),code:"this",mutable:true});
    }
    const params=fn.params.map(p=>{
      const code=tsName(p.name);
      if(this.locals.has(p.name))throw SyntaxError("duplicate argument "+p.name);
      this.locals.set(p.name,{type:p.type,code,mutable:p.mutable,borrow:p.borrow,shared:p.shared,iterator:p.iterator});
      return code+": "+this.type(p.type);
    });
    if(arrow&&infer&&method){
      const result=this.expr(fn.body,fn.result);
      return fn.name+": ("+params.join(", ")+") => "+result.code;
    }
    if(arrow&&!method&&!fn.receiver){
      const expression=this.expr(fn.body,fn.result);
      const access=fn.vis&&fn.vis!=="self"?"export ":"";
      return access+"const "+tsName(fn.name)+" = ("+params.join(", ")+"): "+this.type(fn.result)+" => "+expression.code+";";
    }
    const head=method==="class"?(fn.receiver?fn.name+" = function":"static "+fn.name):
      method?fn.name:(fn.vis&&fn.vis!=="self"?"export ":"")+"function "+tsName(fn.name);
    if(fn.receiver)params.unshift("this: "+fn.receiver.name);
    const result=fn.result.name==="void"?undefined:fn.result;
    return head+"("+params.join(", ")+")"+(infer||!result?"":": "+this.type(result))+" {\n"+
      indent(this.body(fn.body,result))+"\n}"+(fn.receiver?";":"");
  }
  body(row:Row,result?:Ref):string{
    const lines:string[]=[];
    let start=0;
    for(let i=0;i<=row.length;i++){
      if(i===start&&row[i]?.startsWith("//")){
        lines.push(row[i]);start++;continue;
      }
      if(i===start&&row[i]==="macro_rules"&&row[i+1]==="!"&&row[i+3]==="{"){
        const end=groupEnd(row,i+3);
        lines.push(stringMacro(this,row.slice(i,end)));
        start=end;i=end-1;continue;
      }
      if(i===start&&row[i]==="for"){
        const loop=literalIteration(this,row,i);
        lines.push(loop.code);
        start=loop.end;i=start-1;continue;
      }
      if(i===start&&row[i]==="if"){
        const open=row.indexOf("{",i+1),end=groupEnd(row,open);
        if(row[end]!=="else"){
          const test=this.condition(row.slice(i+1,open));
          const outer=this.locals,macros=this.macros;
          this.locals=new Map(outer);
          this.macros=new Map(macros);
          const branch=this.body(row.slice(open+1,end-1));
          this.locals=outer;this.macros=macros;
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
        if(this.enumMatch(tail)){
          lines.push(matchReturns(selection(this,tail,result)));
          break;
        }
        const value=this.expr(tail,result);
        // The declared return type already checks this exact literal. Keep
        // the explicit type for nested records and aliases at other sites.
        const checked=value.type.name===result.name&&value.type.def===result.def&&value.literal;
        lines.push("return "+(checked||value.code)+";");
      }else if(stmt.length)lines.push(this.statement(stmt));
    }
    return lines.join("\n");
  }
  statement(row:Row):string{
    if(row[0]==="const")return this.constant(row,this.locals);
    if(row[0]==="let"&&row[1]==="(")return this.bindTuple(row);
    if(row[0]==="let"){
      const mutable=row[1]==="mut",start=mutable?2:1;
      const key=memberName(row[start]),eq=row.indexOf("=");
      // A Rust let sees the outer name throughout its initializer. Keep
      // that name visible until the right hand side has been translated.
      let id=tsName(key);
      const previous=this.locals.get(key);
      if(previous||this.plainCalls.has(key)&&(this.functions.has(key)||this.schema.find(this.scope,[key])?.kind==="fn")){
        if(previous?.borrow||previous?.iterator||previous?.input||this.constants.has(key))
          throw SyntaxError("unsupported shadowed binding "+key);
        id="$"+(previous?.code??id);
      }
      if(this.macros.has(key)||
          eq<start+1||eq>start+1&&row[start+1]!==":")
        throw SyntaxError("unsupported local binding "+key);
      const annotation=row.slice(start+2,eq),rhs=row.slice(eq+1);
      if(annotation.join("")==="&[_]"&&rhs[0]==="match"&&id===tsName(key))return this.sliceMatch(rhs,key,mutable);
      if(mutable&&!annotation.length&&rhs[0]==="|"&&id===tsName(key))return entryClosure(this,key,rhs);
      const declared=annotation.length?this.schema.type(this.scope,annotation):undefined;
      const value=this.expr(rhs,declared);
      if(value.type.name==="void")throw SyntaxError("unsupported unit binding");
      this.locals.set(key,{type:value.type,code:id,mutable});
      // A satisfies expression would narrow the mutable field to its
      // initial variant or boolean literal and reject later Rust writes.
      if(mutable&&value.literal)
        return "let "+id+": "+this.type(declared??value.type)+" = "+value.literal+";";
      const explicit=declared??(value.code.endsWith(".new()")?value.type:undefined);
      return (mutable?"let ":"const ")+id+(explicit?": "+this.type(explicit):"")+" = "+value.code+";";
    }
    if(row[0]==="match")return matchStatement(this,row);
    if(row[0]==="assert_eq"&&row[1]==="!")return equalityAssertion(this,row);
    const local=this.locals.get(row[0]);
    if(local&&row[1]==="."){
      if(row.slice(1,9).join(" ")===". values_mut ( ) . for_each ( |")
        return this.extendValues(row,local);
      let end=1;
      while(row[end]==="."&&identifierToken(row[end+1]))end+=2;
      if(row[end]==="="){
        const target=this.place(row.slice(0,end));
        if(!target.mutable)throw SyntaxError("E0594 immutable binding "+row[0]);
        return target.code+" = "+this.expr(row.slice(end+1),target.type).code+";";
      }
      if(end>1&&row[end]==="("&&groupEnd(row,end)===row.length){
        const method=memberName(row[end-1]);
        const place=this.receiverPlace(this.place(row.slice(0,end-2)),method,true);
        const def=underlying(place.type).def;
        const fn=def&&this.methods.get(def)?.get(method);
        const unavailable=def?.unavailable?.get(method);
        if(unavailable)throw unavailable;
        if(!fn?.receiver||fn.result.name!=="void"||!this.scope.accessible(fn.scope,fn.vis))
          throw SyntaxError("unknown or private record method "+method);
        if(!place.mutable)throw SyntaxError("E0596 immutable receiver "+row[0]);
        return this.call(fn,place.code+"."+method,parts(row.slice(end+1,-1),true)).code+";";
      }
    }
    if(identifierToken(row[0])&&row.at(-1)===")")return this.expr(row,ref("void")).code+";";
    throw SyntaxError("unsupported record statement "+row.slice(0,6).join(" "));
  }
  macro(path:Row,input:Row,expected?:Ref):Expression{
    const local=path.length===1&&this.macros.get(path[0]);
    if(local)return stringMacroCall(local,input);
    if(path.length===1&&path[0]==="format")return capturedFormat(this,input);
    if(path.length===1&&path[0]==="matches")return {type:ref("bool"),code:matches(this,input)};
    return super.macro(path,input,expected);
  }
  private enumMatch(row:Row){
    const local=row[0]==="match"&&this.locals.get(row[1]);
    return !!local&&!!underlying(local.type).def?.choices;
  }
  private bindTuple(row:Row){
    const end=groupEnd(row,1),names=parts(row.slice(2,end-1),true);
    if(row[end]!=="="||!names.length||names.length===1&&row[end-2]!==",")
      throw SyntaxError("expected tuple pattern");
    const value=this.expr(row.slice(end+1)),tuple=underlying(value.type);
    if(tuple.name!=="()"||tuple.args.length!==names.length)throw SyntaxError("tuple arity mismatch");
    let mutable=false;
    const ids=names.map((p,i)=>{
      const mut=p[0]==="mut",key=memberName(p[mut?1:0]),code=tsName(key);
      if(p.length!==(mut?2:1)||this.locals.has(key)||this.macros.has(key)||this.plainCalls.has(key))
        throw SyntaxError("duplicate or unsupported tuple binding "+key);
      mutable||=mut;
      this.locals.set(key,{code,type:tuple.args[i],mutable:mut});
      return code;
    });
    // A literal with unlike fields would infer an array of unions in TS.
    // A function returning a declared tuple already supplies the context.
    const literal=row[end+1]==="match"||row[end+1]==="(";
    const annotation=literal&&tuple.args.some(t=>!sameType(t,tuple.args[0]))?": "+this.type(tuple):"";
    return (mutable?"let ":"const ")+tupleText(tuple,ids)+annotation+" = "+value.code+";";
  }
  private extendValues(row:Row,local:Local){
    const map=underlying(local.type),vector=map.name==="BTreeMap"&&underlying(map.args[1]);
    const param=memberName(row[9]);
    if(!vector||vector.name!=="Vec"||!sameType(vector.args[0],ref("Cow",[ref("str")]))||
        !local.mutable&&!local.borrow||row[10]!=="|"||row[11]!==row[9]||row[15]===param||
        row.slice(12,15).join("")!==".extend_from_slice("||row.slice(16).join(" ")!==") )")
      throw SyntaxError("unsupported mutable value closure");
    const extra=this.expr([row[15]],ref("[]",[vector.args[0]]));
    return local.code+".values_mut().for_each("+tsName(param)+" => "+this.use("Vec",true)+
      ".extend_from_slice("+tsName(param)+", "+extra.code+"));";
  }
  constant(row:Row,bindings=this.constants){
    const key=memberName(row[1]),name=tsName(key),eq=row.indexOf("=");
    if(row[2]!==":"||eq<4||bindings.has(key)||this.functions.has(key))
      throw SyntaxError("invalid record constant "+key);
    const type=this.schema.type(this.scope,row.slice(3,eq)),body=row.slice(eq+1);
    const t=underlying(type),element=t.name==="[]"?underlying(t.args[0]):t;
    const cow=sameType(element,ref("Cow",[ref("str")]));
    if(!cow&&element.name!=="str")throw SyntaxError("unsupported record constant type");
    const items=t.name==="[]"&&body[0]==="&"&&body[1]==="["&&groupEnd(body,1)===body.length?
      parts(body.slice(2,-1),true):[body];
    for(const item of items){
      if(!cow&&item.length===1&&stringToken(item[0])!==undefined)continue;
      const {path,end}=pathAt(item);
      if(!cow||path.at(-1)!=="Borrowed"||item[end]!=="("||item.length!==end+3||
          stringToken(item[end+1])===undefined)throw SyntaxError("expected constant string");
    }
    const value=this.expr(body,type);
    bindings.set(key,{type,code:name});
    return "const "+name+": "+this.type(type)+" = "+value.code+";";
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
    if(row.slice(-4).join("")===".collect()"&&row[2]==="iter"&&["cloned","copied"].includes(row[6])){
      const strings=ref("Cow",[ref("str")]);
      if(!sameType(type,ref("Cow",[ref("[]",[strings])]))&&!sameType(type,ref("Vec",[strings])))
        throw SyntaxError("expected collection of borrowed strings");
      return {type,code:this.borrowedIterator(row.slice(0,-4))};
    }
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
    const body=closure.slice(close+1);
    const value=map?this.entryPair(body,output.args):this.expr(body,target).code;
    this.locals=prev;
    const param=tuple?"("+tupleText(element,names)+")":names[0];
    const callback=param+" => "+value;
    const mapped=!map&&sameType(element,ref("str"))&&sameType(target,ref("Cow",[ref("str")]))?
      "Array.from("+input.code+", "+callback+")":input.code+".map("+callback+")";
    return {code:map?this.use("BTreeMap",true)+".collect("+mapped+")":mapped,type};
  }
  expr(row:Row,expected?:Ref):Expression{
    const numeric=nonzeroMethod(this,row,expected);
    if(numeric)return numeric;
    if(row.length>4&&row.slice(-4).join("")===".unwrap()"){
      const result=this.expr(row.slice(0,-4)),t=underlying(result.type);
      if(!t.def&&t.name==="Option"&&underlying(t.args[0]).name!=="Option"&&(!expected||sameType(t.args[0],expected)))
        return {type:t.args[0],code:this.use("Option",true)+"("+result.code+").unwrap()"};
      if(t.def||t.name!=="Result"||!t.args[1]?.def||!scalarVariants(t.args[1].def)||
        expected&&!sameType(expected,t.args[0]))throw SyntaxError("expected matching Result with scalar error payloads");
      return {type:t.args[0],code:this.use("unwrap",true)+"("+result.code+")"};
    }
    if(this.enumMatch(row))return matchExpression(selection(this,row,expected));
    if(row.at(-11)==="unwrap_or_else"){
      const value=environmentFallback(this,row);
      if(expected&&!sameType(value.type,expected))throw SyntaxError("expected owned string");
      return value;
    }
    if(row.length===5&&row.slice(1).join("")===".leak()"){
      const local=this.locals.get(row[0]);
      if(!local||!sameType(local.type,ref("String"))||!expected||!sameType(expected,ref("str")))
        throw SyntaxError("expected owned string converted to a string slice");
      return {code:local.code,type:expected};
    }
    if(this.locals.has(row[0])){
      if(row.slice(-4).join("")===".clone()"){
        const place=this.place(row.slice(0,-4)),type=underlying(place.type);
        const key=type.name==="BTreeMap"&&underlying(type.args[0]);
        if(!key||key.def&&!derives(key.def,"Copy")||!sameType(type.args[1],ref("Vec",[ref("Cow",[ref("str")])]))||
            expected&&!sameType(type,expected))throw SyntaxError("unsupported map clone");
        return {type:place.type,code:place.code+".clone()"};
      }
      if(row.length===1&&(this.locals.get(row[0])?.iterator||this.locals.get(row[0])?.input))
        throw SyntaxError("unsupported use of iterator or closure");
      if(row[1]==="."&&row.every((t,i)=>i%2?t===".":identifierToken(t))){
        const place=this.place(row);
        if(expected&&!sameType(place.type,expected))throw SyntaxError("unexpected field type "+place.code);
        return place;
      }
    }
    if(expected&&row.length>7){
      const value=this.collection(row,expected);
      if(value)return value;
    }
    if(row.length===2&&row[0]==="*"){
      const local=this.locals.get(row[1]);
      if(local?.shared&&(!expected||sameType(local.type,expected)))return local;
      if(local&&expected&&sameType(local.type,expected)&&(local.type.name==="str"||local.type.def?.choices))return local;
    }
    if(expected&&row[0]==="("&&row.slice(groupEnd(row,0)).join("")===".into()"&&
        sameType(expected,ref("Cow",[ref("str")]))){
      const value=this.expr(row.slice(1,groupEnd(row,0)-1),ref("str"));
      return {code:this.use("Cow",true)+".Borrowed("+value.code+")",type:expected};
    }
    return super.expr(row,expected);
  }
}
