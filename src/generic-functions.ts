import {groupEnd,identifierName,identifierToken} from "./rust";
import {parts,type Row} from "./item-syntax";
import {payloadCall,type PayloadInstance} from "./payload-enum";
import {recordInitializer} from "./record-syntax";
import {scalarName} from "./scalar-block";

type Value={type:string;code:string};
export type RecordInstance={name:string;fields:Map<string,string>;positional?:boolean};

// Resolve a field using the actual arguments at this use of a generic
// record. Only types are substituted. The function is emitted once.
export function instantiateFields(fields:Map<string,string>,params:string[],args:string[],tuples?:Map<string,string[]>){
  const bindings=new Map(params.map((p,i)=>[p,args[i]]));
  const out=new Map<string,string>();
  function substitute(ty:string):string{
    const type=ty.replace(/[$_\p{ID_Start}][$_\p{ID_Continue}]*/gu,
      (word,index)=>ty[index-1]==="."?word:bindings.get(word)??word);
    const fields=tuples?.get(ty);
    if(fields&&type!==ty)tuples!.set(type,fields.map(substitute));
    return type;
  }
  for(const [field,ty] of fields)out.set(field,substitute(ty));
  return out;
}

type Environment={
  records:Map<string,RecordInstance>;
  constructors:ReadonlyMap<string,{fields:Map<string,string>;params:string[]}>;
  tuples:Map<string,string[]>;
  payloads?:ReadonlyMap<string,PayloadInstance>;
  mutables:ReadonlySet<string>;
  annotation(start:number):{type:string;end:number};
};
type Local=Value&{mutable:boolean};

// Resolve types while the item's lifetime and generic parameters are in
// scope. Each block has its own bindings. Read the initializer in the old
// scope before introducing a shadowing name (JS has a temporal dead zone).
export function parameterBlock(body:Row,params:string[],result:string,env:Environment){
  const {records,tuples}=env;
  let values=new Map<string,Local>();
  const taken=new Set<string>();
  for(const p of params){
    const split=p.indexOf(": "),code=p.slice(0,split);
    values.set(code,{code,type:p.slice(split+2),mutable:false});
    taken.add(code);
  }
  for(const id of env.mutables)values.get(scalarName(id))!.mutable=true;
  function localName(id:string){
    if(!identifierToken(id)||id==="_")throw SyntaxError("預期區域變數名稱");
    return scalarName(identifierName(id).normalize("NFC"));
  }
  function binding(id:string):Local{
    const local=values.get(localName(id));
    if(!local)throw SyntaxError("找不到區域變數或參數 "+id);
    return local;
  }
  function read(row:Row,expected?:string):Value{
    if(row[0]==="("&&groupEnd(row,0)===row.length){
      const inner=row.slice(1,-1);
      if(!inner.length)return {type:"undefined",code:"undefined"};
      const items=parts(inner,true);
      if(items.length===1&&inner.at(-1)!==",")return read(items[0],expected);
      const types=expected&&tuples.get(expected);
      const fields=items.map((item,i)=>expression(item,types?types[i]:undefined));
      const names=fields.map(f=>f.type),type="readonly ["+names.join(", ")+"]";
      tuples.set(type,names);
      return {type,code:"["+fields.map(f=>f.code).join(", ")+"]"};
    }
    const def=row[1]==="("&&env.constructors.get(row[0]);
    if(def&&!values.has(localName(row[0]))){
      const name=row[0],end=groupEnd(row,1),fields=parts(row.slice(2,end-1),true);
      if(fields.length!==def.fields.size)throw SyntaxError("tuple struct 欄位數量不符 "+name);
      const target=expected&&end===row.length?records.get(expected):undefined;
      if(target&&(!target.positional||target.name!==name))throw SyntaxError("tuple struct 建構子不符 "+name);
      // Inference is local to this call. A previous function might use the
      // same constructor with completely different generic arguments.
      const bindings=new Map<string,string>();
      const args=fields.map((arg,i)=>{
        const ty=(target??def).fields.get(String(i))!;
        if(target||!def.params.includes(ty))return expression(arg,ty).code;
        const val=expression(arg,bindings.get(ty));
        bindings.set(ty,val.type);
        return val.code;
      });
      let type=target?expected!:name;
      if(!target&&def.params.length){
        const types=def.params.map(p=>{
          const ty=bindings.get(p);
          if(!ty)throw SyntaxError("無法推斷 tuple struct 的型別參數 "+p);
          return ty;
        });
        type+="<"+types.join(", ")+">";
        records.set(type,{name,positional:true,fields:instantiateFields(def.fields,def.params,types)});
      }
      const code="new "+(target?type:name)+"("+args.join(", ")+")";
      return project({type,code},row,end);
    }
    if(expected&&row[1]==="::"){
      const instance=env.payloads?.get(expected);
      if(instance){
        if(values.has(scalarName(row[0])))throw SyntaxError("列舉建構名稱遭遮蔽 "+row[0]);
        const code=payloadCall(row,instance,(arg,type)=>expression(arg,type).code);
        return {type:expected,code};
      }
    }
    if(row[1]==="{"&&groupEnd(row,1)===row.length){
      const candidates=expected?[expected]:[...records].filter(([,r])=>r.name===row[0]).map(([key])=>key);
      const type=candidates[0],record=records.get(type);
      if(candidates.length!==1||!record||record.positional||record.name!==row[0])
        throw SyntaxError("無法推斷結構的型別參數 "+row[0]);
      const {fields,base}=recordInitializer(row.slice(2,-1),record.fields.keys());
      if(base)throw SyntaxError("泛型結構更新需要確認剩餘欄位的所有權");
      const entries=fields.map(({key,value,shorthand})=>{
        const {code}=expression(value,record.fields.get(key)!);
        return shorthand&&key===code?key:key+": "+code;
      });
      return {type,code:"{ "+entries.join(", ")+" }"};
    }
    if(row.length===1&&(row[0]==="true"||row[0]==="false"))return {type:"bool",code:row[0]};
    if(row[0]==="!"&&row.length===2)return {type:"bool",code:"!"+expression([row[1]],"bool").code};
    if(["&","*","match","if","loop"].includes(row[0]))
      throw SyntaxError("未支援的泛型函式運算式 "+row[0]);
    return project(binding(row[0]),row,1);
  }
  function project({type,code}:Value,row:Row,start:number):Value{
    for(let i=start;i<row.length;i+=2){
      const key=row[i+1];
      if(row[i]!=="."||!key)throw SyntaxError("未支援的參數運算式 "+row[i]);
      if(/^(0|[1-9]\d*)$/.test(key)){
        const r=records.get(type);
        const ty=r?.positional?r.fields.get(key):tuples.get(type)?.[+key];
        if(!ty)throw SyntaxError("無效的 tuple 欄位 "+key);
        type=ty;
        code+=r?.positional?".v"+key:"["+key+"]";
      }else{
        if(!identifierToken(key))throw SyntaxError("預期欄位名稱");
        const name=identifierName(key).normalize("NFC");
        const ty=records.get(type)?.fields.get(name);
        if(!ty)throw SyntaxError("無法確認結構欄位 "+type+"."+name);
        type=ty;
        code+="."+name;
      }
    }
    return {type,code};
  }
  function expression(row:Row,expected?:string):Value{
    const value=read(row,expected);
    if(expected&&value.type!==expected)throw SyntaxError("參數型別不符 "+value.type+" / "+expected);
    return value;
  }

  function declaration(start:number,end:number){
    let i=start,mutable=false;
    const pattern=body[i]==="("?groupEnd(body,i):body[i+1]==="("?groupEnd(body,i+1):i+(body[i]==="mut"?2:1);
    i=pattern;
    let annotation="";
    if(body[i]===":"){
      const local=env.annotation(i+1);
      annotation=local.type;
      i=local.end;
    }
    if(body[i]!=="=")throw SyntaxError("未支援的泛型函式綁定 "+body[i]);
    const value=expression(body.slice(i+1,end),annotation);
    const seen=new Set<string>();
    function bind(row:Row,type:string):string{
      if(row[0]==="("&&groupEnd(row,0)===row.length){
        const fields=parts(row.slice(1,-1),true);
        if(fields.length===1&&row.at(-2)!==",")return bind(fields[0],type);
        const types=tuples.get(type);
        if(!types||fields.length!==types.length)throw SyntaxError("tuple 綁定數量不符");
        return "["+fields.map((r,n)=>bind(r,types[n])).join(", ")+"]";
      }
      if(row[1]==="("&&groupEnd(row,1)===row.length){
        const def=records.get(type),fields=parts(row.slice(2,-1),true);
        if(!def?.positional||def.name!==row[0])throw SyntaxError("tuple struct 模式不符 "+row[0]);
        if(fields.length!==def.fields.size)throw SyntaxError("tuple struct 綁定數量不符 "+row[0]);
        const names=fields.map((r,n)=>{
          const alias=bind(r,def.fields.get(String(n))!);
          return alias&&"v"+n+": "+alias;
        });
        return "{ "+names.filter(Boolean).join(", ")+" }";
      }
      const mut=row[0]==="mut";
      if(row.length!==(mut?2:1))throw SyntaxError("未支援的泛型函式模式");
      if(!mut&&row[0]==="_")return "";
      const base=localName(row.at(-1)!);
      if(seen.has(base))throw SyntaxError("重複的綁定 "+base);
      seen.add(base);
      let code=base;
      for(let n=1;taken.has(code);n++)code=base+"$"+n;
      taken.add(code);
      mutable||=mut;
      values.set(base,{code,type,mutable:mut});
      return code;
    }
    const name=bind(body.slice(start,pattern),value.type);
    if(!name)return "void ("+value.code+");";
    // Preserve tuples and records across TS array/object inference.
    const typed=annotation||!name.startsWith("[")&&(value.code.startsWith("[")||value.code.startsWith("{"));
    return (mutable?"let ":"const ")+name+(typed?": "+value.type:"")+" = "+value.code+";";
  }

  function statementEnd(i:number,end:number){
    while(i<end&&body[i]!==";")i="([{".includes(body[i])?groupEnd(body,i):i+1;
    return i;
  }
  function block(start:number,end:number,indent:string,tail:boolean):string{
    const outer=values;
    values=new Map(outer);
    const pad=indent+"    ",lines:string[]=[];
    let returned=false;
    for(let i=start;i<end;){
      const id=body[i];
      if(id.startsWith("//")){lines.push(pad+id);i++;continue;}
      if(id===";"){i++;continue;}
      if(returned)throw SyntaxError("尚未支援 return 後的敘述");
      if(id==="if"){
        let open=i+1;
        while(open<end&&body[open]!=="{")open++;
        if(open===end)throw SyntaxError("缺少 if 區塊");
        const cond=expression(body.slice(i+1,open),"bool").code;
        const then=groupEnd(body,open),other=body[then]==="else";
        if(other&&body[then+1]!=="{")throw SyntaxError("預期 else 區塊");
        i=other?groupEnd(body,then+1):then;
        const last=tail&&other&&i===end;
        let line=pad+"if ("+cond+") "+block(open+1,then-1,pad,last);
        if(other)line+=" else "+block(then+2,i-1,pad,last);
        lines.push(line);
        returned=last;
        continue;
      }
      const stop=statementEnd(i,end);
      if(id==="let"){
        if(stop===end)throw SyntaxError("let 缺少分號");
        lines.push(pad+declaration(i+1,stop));
      }else if(id==="*"&&body[i+2]==="="){
        const slot=binding(body[i+1]),value=expression(body.slice(i+3,stop));
        if(slot.type!=="mut<"+value.type+">"&&!slot.type.startsWith("mut<"+value.type+", $"))
          throw SyntaxError("可變借用型別不符 "+slot.code);
        lines.push(pad+slot.code+".value = "+value.code+";");
      }else if(body[i+1]==="="){
        const local=binding(id);
        if(!local.mutable)throw SyntaxError("不可修改唯讀變數 "+id);
        lines.push(pad+local.code+" = "+expression(body.slice(i+2,stop),local.type).code+";");
      }else if(id==="return"||tail&&stop===end){
        const row=body.slice(i+(id==="return"?1:0),stop);
        if(!row.length&&result==="void")lines.push(pad+"return;");
        else lines.push(pad+"return "+expression(row,result==="void"?"undefined":result).code+";");
        returned=true;
      }else if(stop===i+2&&id==="("&&body[i+1]===")"){
        lines.push(pad+"void 0;");
      }else throw SyntaxError("未支援的泛型函式敘述 "+body.slice(i,i+4).join(" "));
      i=stop+1;
    }
    if(tail&&result!=="void"&&!returned)throw SyntaxError("泛型函式缺少回傳值");
    values=outer;
    return lines.length?"{\n"+lines.join("\n")+"\n"+indent+"}":"{}";
  }
  return block(0,body.length,"",true);
}
