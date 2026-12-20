import {groupEnd,identifierName,identifierToken} from "./rust";
import {parts,type Row} from "./item-syntax";
import {recordInitializer} from "./record-syntax";
import {scalarName} from "./scalar-block";

type Value={type:string;code:string};
export type RecordInstance={name:string;fields:Map<string,string>};

// Resolve a field using the actual arguments at this use of a generic
// record. Only types are substituted. The function is emitted once.
export function instantiateFields(fields:Map<string,string>,params:string[],args:string[]){
  const bindings=new Map(params.map((p,i)=>[p,args[i]]));
  const out=new Map<string,string>();
  for(const [field,ty] of fields){
    const type=ty.replace(/[$_\p{ID_Start}][$_\p{ID_Continue}]*/gu,
      (word,index)=>ty[index-1]==="."?word:bindings.get(word)??word);
    out.set(field,type);
  }
  return out;
}

// Keep signatures with shared borrows on the item path, without running
// the compiler's move analysis, specialization or MIR lowering.
export function parameterBlock(body:Row,params:string[],result:string,records:Map<string,RecordInstance>){
  const values=new Map<string,string>();
  for(const p of params){
    const split=p.indexOf(": ");
    values.set(p.slice(0,split),p.slice(split+2));
  }
  function binding(id:string):Value{
    if(!identifierToken(id))throw SyntaxError("預期參數名稱");
    const code=scalarName(identifierName(id).normalize("NFC"));
    const type=values.get(code);
    if(!type||id==="_")throw SyntaxError("找不到參數 "+id);
    return {code,type};
  }
  function read(row:Row):Value{
    if(row[0]==="("&&groupEnd(row,0)===row.length){
      const inner=row.slice(1,-1);
      if(!inner.length)return {type:"undefined",code:"undefined"};
      const fields=parts(inner,true).map(read);
      if(fields.length===1&&inner.at(-1)!==",")return fields[0];
      return {type:"readonly ["+fields.map(f=>f.type).join(", ")+"]",code:"["+fields.map(f=>f.code).join(", ")+"]"};
    }
    const source=binding(row[0]);
    for(let i=1;i<row.length;i+=2){
      if(row[i]!=="."||!identifierToken(row[i+1]))throw SyntaxError("未支援的參數運算式 "+row[i]);
      const name=identifierName(row[i+1]);
      const ty=records.get(source.type)?.fields.get(name);
      if(!ty)throw SyntaxError("無法確認結構欄位 "+source.type+"."+name);
      source.type=ty;
      source.code+="."+name;
    }
    return source;
  }
  function expression(row:Row,expected:string):string{
    const record=records.get(expected);
    if(record&&record.name===row[0]&&row[1]==="{"&&groupEnd(row,1)===row.length){
      const {fields,base}=recordInitializer(row.slice(2,-1),record.fields.keys());
      if(base)throw SyntaxError("泛型結構更新需要確認剩餘欄位的所有權");
      const entries=fields.map(({key,value,shorthand})=>{
        const code=expression(value,record.fields.get(key)!);
        return shorthand&&key===code?key:key+": "+code;
      });
      return "{ "+entries.join(", ")+" }";
    }
    const value=read(row);
    if(value.type!==expected)throw SyntaxError("參數型別不符 "+value.type+" / "+expected);
    return value.code;
  }
  function block(row:Row,indent:string):string{
    const pad=indent+"    ";
    if(row[0]==="if"&&row[2]==="{"){
      const end=groupEnd(row,2);
      if(row[end]!=="else"||row[end+1]!=="{"||groupEnd(row,end+1)!==row.length)
        throw SyntaxError("預期完整的 if 和 else 分支");
      const cond=expression([row[1]],"bool");
      return "{\n"+pad+"if ("+cond+") "+block(row.slice(3,end-1),pad)+
        " else "+block(row.slice(end+2,-1),pad)+"\n"+indent+"}";
    }
    if(result==="void"){
      if(!row.length)return "{}";
      if(["( )","( ) ;","return ( ) ;"].includes(row.join(" ")))return "{ return undefined; }";
      if(row[0]!=="*"||row[2]!=="="||row.at(-1)!==";")throw SyntaxError("未支援的可變借用敘述 "+row.slice(0,4).join(" "));
      const slot=binding(row[1]),value=read(row.slice(3,-1));
      if(slot.type!=="mut<"+value.type+">"&&!slot.type.startsWith("mut<"+value.type+", $"))
        throw SyntaxError("可變借用型別不符 "+slot.code);
      return "{\n"+pad+slot.code+".value = "+value.code+";\n"+indent+"}";
    }
    if(row[0]==="return")row=row.slice(1,row.at(-1)===";"?-1:undefined);
    return "{\n"+pad+"return "+expression(row,result)+";\n"+indent+"}";
  }
  return block(body,"");
}
