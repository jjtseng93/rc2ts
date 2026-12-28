import {parts,type Row} from "./item-syntax";
import {integerText} from "./package-constants";
import {pathAt,memberName} from "./record-fields";
import {type RecordScope} from "./record-index";
import {builtin,derives,orderedKey,ref,sameType,scalar,tupleText,typeText,underlying,RecordSchema,type Ref,type Definition} from "./record-schema";
import {recordInitializer} from "./record-syntax";
import {groupEnd,tsName} from "./rust";
import {decodeRustString} from "./unescape";
import {importRules} from "./macro-imports";

export type Expression={code:string;type:Ref;literal?:string};
export type Local=Expression&{mutable?:boolean;borrow?:boolean;shared?:boolean;iterator?:boolean;input?:Ref};
export type Imports=Map<string,{id:string;scope?:RecordScope;value:boolean}>;
export const indent=(s:string)=>s.split("\n").map(line=>line?"    "+line:line).join("\n");
export const hasDefaults=(d:Definition)=>!!d.fields?.size&&[...d.fields.values()].every(f=>f.initial);

export function stringToken(text:string){
  const raw=/^r(#{0,255})"([\s\S]*)"\1$/.exec(text);
  if(raw)return raw[2];
  if(text.startsWith('"')&&text.endsWith('"'))return decodeRustString(text.slice(1,-1));
}

export class RecordCode {
  imports:Imports=new Map();
  locals=new Map<string,Local>();
  constructor(readonly schema:RecordSchema,readonly scope:RecordScope,readonly env:ReadonlyMap<string,string>,
    readonly self?:Definition){}
  use(id:string,value=false,owner?:RecordScope,name=id){
    if(owner===(this.self?.owner??this.scope))return id;
    const prior=this.imports.get(name);
    if(prior&&(prior.id!==id||prior.scope!==owner))throw SyntaxError("conflicting record import "+name);
    this.imports.set(name,{id,scope:owner,value:!!prior?.value||value});
    return name;
  }
  name(def:Definition,value=true,local=def.name){
    const scope=this.self?.owner??this.scope;
    if(def.owner!==scope&&this.schema.modules.get(scope)?.has(local))
      local=tsName(def.owner.id.split("::").at(-1)!+"_"+local);
    return this.use(def.name,value,def.owner,local);
  }
  type(t:Ref){
    const resolve=(ty:Ref):Ref=>{
      if(ty.staticStr)return ref(this.use("str")+'<"static">');
      if(!ty.def&&ty.name==="String")return ref("string");
      const name=ty.def?this.name(ty.def,false,ty.name):ty.name;
      if(!ty.def&&(scalar.test(name)||["Cow","Option","Vec","Result","BTreeMap","Symbol","NonZero"].includes(name)))this.use(name);
      return ref(name,ty.args.map(resolve),ty.def);
    };
    return typeText(resolve(t));
  }
  receiver(path:Row){
    if(path.length===1&&path[0]==="Self"&&this.self)return this.self;
    return this.schema.find(this.scope,path);
  }
  binding(path:Row){
    const b=this.receiver(path);
    const d=b&&this.schema.modules.get(b.owner)?.get(b.name);
    if(!d)throw SyntaxError("unknown record binding "+path.join("::"));
    return d;
  }
  builder(def:Definition,local:string){
    return this.name(def,true,local)+".with";
  }
  noneValue(){
    return this.use("None",true);
  }
  literal(def:Definition,name:string,body:Row){
    const layout=def.fields;
    if(!layout)throw SyntaxError("not a named record "+name);
    const defaults=hasDefaults(def);
    const parsed=recordInitializer(body,layout.keys(),defaults?new Set(layout.keys()):undefined);
    const fields:string[]=[];
    for(const f of layout.values())if(!this.scope.accessible(def.owner,f.vis))
      throw SyntaxError("private field "+name+"."+f.name);
    for(const f of parsed.fields){
      const field=layout.get(f.key)!;
      const expr=this.expr(f.value,field.ref);
      fields.push(f.shorthand&&expr.code===f.key?f.key:f.key+": "+expr.code);
    }
    if(def===this.self)name=def.name;
    const type=ref(name,[],def);
    const base=parsed.base?.length?this.expr(parsed.base,type).code:undefined;
    const text=fields.length?"{\n"+indent(fields.join(",\n")+",")+"\n}":"{}";
    let code=text;
    if(defaults){
      code=this.builder(def,name)+"("+text+(base?", "+base:"")+")";
    }else if(base){
      code=this.use("update",true)+"<"+this.name(def,false,name)+">("+text+", "+base+")";
    }else if(def.owner!==(this.self?.owner??this.scope))code=text+" satisfies "+this.name(def,false,name);
    return {type,code,literal:!defaults&&!base?text:undefined};
  }
  expr(row:Row,expected?:Ref):Expression{
    const result=this.expression(row,expected);
    if(expected&&!sameType(result.type,expected))
      throw SyntaxError("expected "+typeText(expected)+", got "+typeText(result.type)+" for "+row.slice(0,5).join(" "));
    return result;
  }
  // The native Map adapter always consumes JS entry pairs, independently
  // of how a tuple returned from a Rust function is represented.
  entryPair(row:Row,types:Ref[]){
    if(types.some(t=>underlying(t).def?.fields)){
      if(row[0]!=="("||groupEnd(row,0)!==row.length)throw SyntaxError("expected map entry tuple");
      const fields=parts(row.slice(1,-1),true);
      if(fields.length!==2)throw SyntaxError("expected pair in map");
      return "["+fields.map((f,i)=>this.expr(f,types[i]).code).join(", ")+"]";
    }
    return this.expr(row,ref("()",types)).code;
  }
  condition(row:Row):string{
    const check=row.at(-3);
    if(row.at(-4)==="."&&row.at(-2)==="("&&row.at(-1)===")"&&(check==="is_some"||check==="is_none")){
      const option=this.expr(row.slice(0,-4));
      if(underlying(option.type).name!=="Option")throw SyntaxError("expected Option in condition");
      return option.code+(check==="is_some"?" !== null":" === null");
    }
    for(let i=0;i<row.length;i++){
      if(["(","["].includes(row[i])){i=groupEnd(row,i)-1;continue;}
      if(row[i]==="=="||row[i]==="!="){
        const left=this.expr(row.slice(0,i));
        const type=underlying(left.type);
        const inner=type.name==="Option"?underlying(type.args[0]):type;
        if(!scalar.test(inner.name)){
          // Numeric tags can be compared to a unit variant even when
          // other variants are represented by payload objects.
          const rhs=row.slice(i+1);
          const some=type.name==="Option"&&!type.def&&rhs[0]==="Some"&&this.scope.prelude("Some")&&
            rhs[1]==="("&&groupEnd(rhs,1)===rhs.length;
          const target=some?rhs.slice(2,-1):rhs;
          const def=some?inner.def:type.def,other=pathAt(target,0);
          const choice=def?.choices?.get(other.path.at(-1)!);
          if(!def||!choice||choice.tuple||choice.fields||other.end!==target.length||other.path.length<2||
              this.binding(other.path.slice(0,-1))!==def||!def.partialEq&&!derives(def,"PartialEq"))
            throw SyntaxError("unsupported record equality "+inner.name);
        }
        const right=this.expr(row.slice(i+1),left.type);
        return left.code+" "+row[i]+"= "+right.code;
      }
    }
    return this.expr(row,ref("bool")).code;
  }
  private expression(row:Row,expected?:Ref):Expression{
    if(!row.length)throw SyntaxError("expected record value");
    const t=expected&&underlying(expected);
    const head=row[0];
    if(row.length>=5&&row.slice(-4).join("")===".into()"&&t&&sameType(t,ref("Cow",[ref("str")]))){
      const inner=this.expr(row.slice(0,-4));
      if(!sameType(inner.type,ref("str"))&&!sameType(inner.type,ref("String")))throw SyntaxError("expected string conversion");
      return {type:t,code:inner.code};
    }
    if(head==="if"){
      const open=row.indexOf("{"),end=groupEnd(row,open);
      if(row[end]!=="else"||row[end+1]!=="{"||groupEnd(row,end+1)!==row.length)
        throw SyntaxError("expected if expression with both branches");
      const test=this.condition(row.slice(1,open));
      const yes=this.expr(row.slice(open+1,end-1),expected);
      const no=this.expr(row.slice(end+2,-1),yes.type);
      return {code:"("+test+" ? "+yes.code+" : "+no.code+")",type:yes.type};
    }
    if(row.length===1){
      const local=this.locals.get(head);
      if(local)return local;
      if(head==="true"||head==="false")return {type:ref("bool"),code:head};
      if(/^\d/.test(head)){
        const suffix=/(u(?:8|16|32|64))$/.exec(head)?.[1];
        const type=t??(suffix?ref(suffix):undefined);
        const literal=integerText(head,type?.name);
        if(literal===undefined||!type)throw SyntaxError("invalid integer "+head+" as "+type?.name);
        return {type,code:literal};
      }
      if(t?.name==="Option"&&head==="None"&&this.scope.prelude(head))
        return {type:t,code:this.noneValue()};
    }
    if(row.length===1){
      const value=stringToken(head);
      if(value!==undefined)return {type:ref("str"),code:JSON.stringify(value)};
    }
    if(head==="&"&&row[1]==="["&&groupEnd(row,1)===row.length&&(!t||t.name==="[]")){
      const items=parts(row.slice(2,-1),true);
      if(!t&&!items.length)throw SyntaxError("cannot infer empty slice");
      const element=t?.args[0]??this.expr(items[0]).type;
      const values=items.map(p=>this.expr(p,element).code);
      return {type:ref("[]",[element]),code:"["+values.join(", ")+"]"};
    }
    if(head==="("&&groupEnd(row,0)===row.length){
      const values=parts(row.slice(1,-1),true);
      if(values.length===1&&row.at(-2)!==",")return this.expr(values[0],expected);
      if(t?.name==="()"&&values.length===t.args.length)
        return {type:t,code:tupleText(t,values.map((v,i)=>this.expr(v,t.args[i]).code))};
      if(!t&&values.length){
        const fields=values.map(v=>this.expr(v));
        const type=ref("()",fields.map(f=>f.type));
        return {type,code:tupleText(type,fields.map(f=>f.code))};
      }
    }
    if(head==="match"&&t?.name==="Option")return this.optionMatch(row,t);
    if(t?.def?.flags&&row.includes("|")){
      const terms:string[]=[];
      let start=0;
      for(let i=0;i<=row.length;i++){
        if(["(","[","{"].includes(row[i])){i=groupEnd(row,i)-1;continue;}
        if(row[i]==="|"||i===row.length){
          if(!terms.length&&i===row.length)break;
          terms.push(this.expr(row.slice(start,i),t).code);start=i+1;
        }
      }
      if(terms.length)return {type:t,code:t.def.flagClass?
        terms.reduce((a,b)=>a+".union("+b+")"):terms.join(" | ")};
    }
    const {path,end}=pathAt(row);
    const id=path.at(-1)!;
    if(row[end]==="!"&&["(","[","{"].includes(row[end+1])&&groupEnd(row,end+1)===row.length){
      const input=row.slice(end+2,-1);
      if(path.length===1&&id==="option_env"&&this.scope.prelude(id)&&input.length===1){
        const key=stringToken(input[0]);
        if(key===undefined)throw SyntaxError("invalid option_env key");
        const configured=this.env.get(key);
        const args=configured===undefined?JSON.stringify(key):JSON.stringify(key)+", "+JSON.stringify(configured);
        return {type:ref("Option",[ref("str")]),code:this.use(id,true)+"("+args+")"};
      }
      return this.macro(path,input,expected);
    }
    if(row[end]==="{"&&groupEnd(row,end)===row.length)return this.literal(this.binding(path),id,row.slice(end+1,-1));
    const call=row[end]==="("&&groupEnd(row,end)===row.length;
    if(!call&&end!==row.length)throw SyntaxError("unsupported record value "+row.slice(0,10).join(" "));
    const args=call?parts(row.slice(end+1,-1),true):[];
    if(call&&args.length===1&&!this.locals.has(path[0])&&
       /^(?:std|core)::hint::black_box$/.test(this.schema.find(this.scope,path)?.external??"")){
      const arg=this.expr(args[0],expected);
      return {type:arg.type,code:this.use("black_box",true,undefined,tsName(id))+"("+arg.code+")"};
    }
    if(path.length===1&&id==="Some"&&this.scope.prelude(id)&&args.length===1&&t?.name==="Option"){
      const value=this.expr(args[0],t.args[0]);
      if(underlying(value.type).name==="Option")throw SyntaxError("nested Option");
      return {type:t,code:this.use(id,true)+"("+value.code+")"};
    }
    if(path.length>1){
      const prefix=path.slice(0,-1),local=prefix.at(-1)!;
      const b=this.receiver(prefix);
      const def=b&&this.schema.modules.get(b.owner)?.get(b.name);
      const native=b&&builtin(b);
      if(native==="NonZero"&&call&&id==="new"&&args.length===1){
        const inner=t?.name==="Option"&&!t.def&&underlying(t.args[0]);
        const hint=inner&&inner.name==="NonZero"&&!inner.def?inner.args[0]:undefined;
        const value=this.expr(args[0],hint),width=underlying(value.type);
        if(width.def||!/^u(8|16|32|64)$/.test(width.name))throw SyntaxError("unsupported NonZero width");
        const type=ref("Option",[ref("NonZero",[value.type])]);
        return {type,code:this.use("NonZero",true,undefined,local)+".new("+value.code+")"};
      }
      if(call&&args.length===1&&id==="Borrowed"&&t?.name==="Cow"&&
          (native==="Cow"||def?.alias?.name==="Cow")){
        const value=this.expr(args[0],t.args[0]).code;
        const cow=def?this.name(def,true,local):this.use("Cow",true);
        return {type:t,code:cow+".Borrowed("+value+")"};
      }
      const alias=def?.alias?.name==="BTreeMap"&&!def.params?.length?ref(local,[],def):undefined;
      if(call&&id==="from"&&args.length===1&&(native==="BTreeMap"||alias)){
        const out=alias?underlying(alias):t;
        if(out?.name!=="BTreeMap"||!orderedKey(out.args[0],true))throw SyntaxError("expected ordered map");
        const rows=args[0];
        if(rows[0]!=="["||groupEnd(rows,0)!==rows.length)throw SyntaxError("expected array of map entries");
        const items=parts(rows.slice(1,-1),true).map(p=>this.entryPair(p,out.args));
        const ctor=def?this.name(def,true,local):this.use("BTreeMap",true);
        return {type:alias??out,code:ctor+".from(["+items.join(", ")+"])"};
      }
      if(call&&!args.length&&id==="new"&&(native==="BTreeMap"&&t?.name==="BTreeMap"||alias)){
        const ctor=def?this.name(def,true,local):this.use("BTreeMap",true);
        return {type:alias??t!,code:ctor+".new()"};
      }
      if(def){
        const constant=def.constants?.get(id);
        if(constant&&!call&&this.scope.accessible(def.owner,constant.vis))
          return {type:ref(local,[],def),code:this.name(def,true,local)+"."+id};
        const choice=def.choices?.get(id);
        if(choice&&!!choice.tuple===call&&!choice.fields&&choice.args.length===args.length){
          const values=args.map((arg,i)=>this.expr(arg,choice.args[i]).code);
          return {type:ref(local,[],def),code:this.name(def,true,local)+"."+id+(call?"("+values.join(", ")+")":"")};
        }
        if(def.flags&&(!call&&def.flags.members.has(id)||call&&!args.length&&id==="empty"))
          return {type:ref(local,[],def),code:this.name(def,true,local)+"."+id+(call?"()":"")};
      }
    }
    return this.invoke(path,args,call,expected);
  }
  private optionMatch(row:Row,type:Ref):Expression{
    const open=row.indexOf("{");
    if(open<0||groupEnd(row,open)!==row.length||!this.scope.prelude("None")||!this.scope.prelude("Some"))
      throw SyntaxError("expected Option match");
    const subject=open===2?this.locals.get(row[1]):undefined;
    const input=subject?.type.name==="Option"&&!subject.type.def?subject.type.args[0]:ref("str");
    const value=this.expr(row.slice(1,open),ref("Option",[input]));
    const arms=parts(row.slice(open+1,-1),true);
    const names=new Set<string>();
    const code=arms.map(arm=>{
      const some=arm[0]==="Some"&&arm[1]==="("&&arm[3]===")";
      const at=some?4:1;
      if((!some&&arm[0]!=="None")||names.has(arm[0])||arm[at]!=="=>")throw SyntaxError("invalid Option arm");
      names.add(arm[0]);
      const param=some?memberName(arm[2]):"";
      const old=this.locals;
      this.locals=new Map(old);
      if(some)this.locals.set(param,{code:tsName(param),type:input});
      const rhs=this.expr(arm.slice(at+1),type).code;
      this.locals=old;
      return arm[0]+": ("+tsName(param)+") => "+rhs;
    });
    if(names.size!==2)throw SyntaxError("incomplete Option match");
    if(subject)return {type,code:this.use("match",true)+"("+value.code+", { "+code.join(", ")+", })"};
    return {type,code:this.use("match",true)+"<"+this.type(input)+", "+this.type(type)+">("+value.code+", { "+code.join(", ")+" })"};
  }
  macro(path:Row,input:Row,expected?:Ref):Expression{
    if(path.length===1&&path[0]==="concat"&&this.scope.prelude("concat")){
      const args=parts(input,true).map(p=>{
        if(p.length!==1||stringToken(p[0])===undefined)throw SyntaxError("expected string literal in concat");
        return this.expr(p,ref("str")).code;
      });
      return {type:ref("str"),code:this.use("concat",true)+"("+args.join(", ")+")"};
    }
    const expanded=this.scope.expand(path,input);
    if(!expanded||expanded.includes("!"))throw SyntaxError("unsupported value macro "+path.join("::"));
    const macro=this.scope.macro(path);
    const type=expected&&underlying(expected);
    if(macro&&type?.name==="Cow"&&type.args[0].name==="[]"){
      const {owner,name}=macro;
      let group=this.schema.sliceMacros.get(owner);
      if(!group?.has(name)&&!this.schema.sealed&&owner===this.scope){
        // Prove both arms including the optional comma. A same-named macro,
        // a changed inner conversion or another Cow binding is not enough.
        const row=owner.source().macros.get(name);
        const rules=row&&importRules(row.slice(4,-1),true);
        if(row&&rules?.length===2&&!rules[0].pattern.length){
          const param=rules[1].pattern[3];
          const prefix=rules[0].expansion.slice(0,-4),p=pathAt(prefix);
          const cow=p.path.at(-1)==="Borrowed"&&this.schema.find(owner,p.path.slice(0,-1));
          const call=prefix.slice(0,p.end+1);
          if(cow&&builtin(cow)==="Cow"&&prefix.length===p.end+1&&prefix[p.end]==="("&&
              rules[0].expansion.slice(-4).join("")==="&[])"&&
              rules[1].pattern.join(" ")==="$ ( $ "+param+" : expr ) , + $ ( , ) ?"&&
              rules[1].expansion.join(" ")===[...call,"&","[","$","(",...call,"$",param,")",",",")","*","]",")"].join(" ")){
            if(!group)this.schema.sliceMacros.set(owner,group=new Map());
            group.set(name,row);
          }
        }
      }
      if(group?.has(name)){
        const element=underlying(type.args[0].args[0]);
        if(input.length&&element.name!=="Cow")throw SyntaxError("unexpected borrowed element");
        const values=parts(input,true).map(p=>this.expr(p,element.args[0]).code);
        return {type,code:this.use(name,true,owner,path.at(-1)!)+"("+values.join(", ")+")"};
      }
    }
    return this.expr(expanded,expected);
  }
  invoke(path:Row,_args:Row[],_call:boolean,_expected?:Ref):Expression{
    throw SyntaxError("unsupported associated value "+this.scope.id+" "+path.join("::"));
  }
}
