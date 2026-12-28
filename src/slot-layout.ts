// Memory-observing operations are limited to a single i128 load. Packed
// records have one leading u8. A one-field aligned record has offset zero
// and tail padding. Reject pointers escaping the checked read expression.
import {ensure} from "./body-inputs";
import {bodyItems} from "./body-module";
import {VectorImports} from "./host-vector-syntax";
import {width,wordLiteral} from "./host-word-expr";
import {attributeComment} from "./item-attributes";
import {functionHeader,parts,type Row} from "./item-syntax";
import {indent} from "./record-code";
import {typeName} from "./record-fields";
import {shape} from "./record-repetitions";
import {groupEnd} from "./rust";

type Layout={type:string;field?:string;prefix?:string;bytes?:number};
export function layoutItems(tokens:Row){
  const attrs=new Map<string,Row>(),items:Row=[];
  for(let i=0;i<tokens.length;){
    if(tokens[i]==="#"&&tokens[i+1]==="["&&tokens[i+2]==="repr"){
      const j=groupEnd(tokens,i+1),key=tokens[j+1];
      ensure(tokens[j]==="struct"&&!attrs.has(key),"unexpected record layout");
      attrs.set(key,tokens.slice(i+2,j-1));
      items.push(attributeComment(tokens.slice(i,j)));i=j;
    }else items.push(tokens[i++]);
  }
  return {...bodyItems(items),attrs};
}

function natural(s:string){
  ensure(/^(?:0|[1-9]\d*)$/.test(s)&&Number.isSafeInteger(+s),"invalid layout constant");
  return +s;
}
function integer(row:Row){
  if(row.length===3&&row[0]==="i128"&&row[1]==="::"&&["MIN","MAX"].includes(row[2]))return "i128."+row[2];
  const n=wordLiteral(row);ensure(n,"expected integer");return width(n,"i128").code;
}

export class Layouts{
  readonly names=new Set<string>();
  readonly layouts=new Map<string,Layout>();
  readonly makers=new Map<string,Layout>();
  readonly readers=new Map<string,Layout>();
  readonly impls=new Map<string,string>();
  readonly tables=new Set<string>();
  constructor(readonly env:VectorImports){}
  bind(id:string){
    ensure(!this.names.has(id)&&this.env.bind(id)===id,"slot binding collision "+id);this.names.add(id);
    return id;
  }
  layout(row:Row):Layout{
    if(row.length===1){
      const type=this.layouts.get(row[0]);ensure(type,"unresolved record");return type;
    }
    ensure(row.length===5&&shape(row,"[u8;"+natural(row[3])+"]"),"expected fixed byte array");
    return {type:"Slot",bytes:+row[3]};
  }
  record(row:Row,attr:Row){
    const name=this.bind(row[1]);
    ensure(attr&&row[2]==="{"&&groupEnd(row,2)===row.length,"invalid layout record");
    const args=parts(row.slice(3,-1)),field=shape(args.at(-1)??[],"@name:i128")?.name;
    ensure(field,"invalid final field");
    let create:string,prefix:string|undefined;
    if(shape(attr,"repr(C,packed)")||shape(attr,"repr(C,packed(1))")){
      prefix=shape(args[0],"@name:u8")?.name;
      ensure(args.length===2&&prefix&&prefix!==field,"expected one packed byte");
      create="Slot.packed(17, 1)";
    }else{
      const align=natural(attr.at(-3)!);
      ensure((shape(attr,"repr(align("+align+"))")||shape(attr,"repr(C,align("+align+"))"))&&
        args.length===1&&align>=16&&align<=65536&&!(align&(align-1)),"invalid alignment");
      create="Slot.aligned("+align+")";
    }
    this.layouts.set(name,{type:name,field,prefix});
    return "const "+name+" = "+create+";\ntype "+name+" = Slot;";
  }
  table(row:Row){
    const name=this.bind(row[1]),n=natural(row[12]);
    ensure(shape(row.slice(0,15),"const @name:[(i128,i128,i128);"+n+"]=")&&row[15]==="["&&
      groupEnd(row,15)===row.length-1&&row.at(-1)===";","invalid integer table");
    const cases=parts(row.slice(16,-2)).map(item=>{
      ensure(item[0]==="("&&groupEnd(item,0)===item.length,"expected tuple");
      const values=parts(item.slice(1,-1));ensure(values.length===3,"expected three integers");
      return "["+values.map(integer).join(", ")+"]";
    });
    ensure(n===cases.length,"declared length mismatch");this.tables.add(name);
    return "const "+name+": [i128, i128, i128][] = [\n"+indent(cases.join(",\n"))+"\n];";
  }
  private make(type:Layout,value:string,row:Row){
    if(type.bytes!==undefined){
      if(shape(row,"@v.to_ne_bytes()",{v:value})){
        ensure(type.bytes===16,"invalid integer width");return "return Slot.to_ne_bytes("+value+");";
      }
      const n=type.bytes,k=natural(row[row.indexOf("..")-1]);
      const b=shape(row,`let mut @buf=[0;${n}];@buf[${k}..].copy_from_slice(&@v.to_ne_bytes());@buf`,{v:value});
      ensure(b&&k+16===n&&n<=65536&&b.buf!==value,"invalid offset array");
      const id=this.env.bind(b.buf);
      return "let "+id+" = Slot.zero("+n+");\n"+id+".slice("+k+").copy_from_slice(Slot.to_ne_bytes("+value+"));\nreturn "+id+";";
    }
    ensure(row[0]===type.type&&row[1]==="{"&&groupEnd(row,1)===row.length,"unexpected record initializer");
    const fields=parts(row.slice(2,-1)),last=fields.at(-1)??[];
    ensure(shape(last,"@key:@value",{key:type.field!,value})||type.field===value&&last.join("")===value,"invalid initializer");
    const args=[value];
    if(type.prefix){
      const prefix=fields[0],pad=natural(prefix[2]);
      ensure(pad<=255&&shape(prefix,"@field:"+pad,{field:type.prefix}),"invalid u8 field");args.unshift(String(pad));
    }
    ensure(fields.length===args.length,"unexpected fields");return "return "+type.type+"("+args.join(", ")+");";
  }
  private read(type:Layout,x:string,y:string,row:Row){
    for(const op of ["saturating_add","saturating_sub"]){
      if(type.bytes!==undefined){
        if(type.bytes===16&&shape(row,"i128::from_ne_bytes(*@x)."+op+"(@y)",{x,y}))
          return "return "+x+".from_ne_bytes()."+op+"("+y+");";
        if(!row.includes("read_unaligned"))continue;
        const offset=natural(row[row.indexOf("add")+2]);
        const p=shape(row,`let @local=unsafe{@x.as_ptr().add(${offset}).cast::<i128>().read_unaligned()};@local.${op}(@y)`,{x,y});
        if(!p)continue;
        ensure(offset+16<=type.bytes&&![x,y].includes(p.local),"invalid unaligned read");
        const local=this.env.bind(p.local);
        return "let "+local+" = "+x+".as_ptr().add("+offset+").cast(i128).read_unaligned();\nreturn "+local+"."+op+"("+y+");";
      }else{
        const vars={x,y,field:type.field!};
        if(shape(row,"@x.@field."+op+"(@y)",vars))return "return "+x+".value."+op+"("+y+");";
        const p=shape(row,"@module::"+op+"(@x.@field,@y)",vars);
        if(p&&this.env.imported(p.module)==="intrinsics"&&this.env.external([p.module,op])==="intrinsics::"+op)
          return "return "+p.module+"."+op+"("+x+".value, "+y+");";
      }
    }
    throw SyntaxError("unsupported read operation");
  }
  fn(row:Row){
    const h=functionHeader(row,0);
    ensure(h&&!h.generics.length&&!h.predicates.length&&row[h.body]==="{"&&groupEnd(row,h.body)===row.length,"unsupported reader");
    const name=this.bind(h.name),body=row.slice(h.body+1,-1);
    const a=h.params[0]??[],b=h.params[1]??[];
    ensure(a[1]===":","expected parameter");const x=this.env.bind(a[0]);
    if(h.params.length===1&&shape(a,"@x:i128")){
      const type=this.layout(h.result);
      this.makers.set(name,type);
      return "function "+name+"("+x+": i128): "+type.type+" {\n"+indent(this.make(type,x,body))+"\n}";
    }
    ensure(h.params.length===2&&a[2]==="&"&&shape(b,"@y:i128")&&x!==b[0]&&shape(h.result,"i128"),"invalid operation signature");
    const type=this.layout(a.slice(3)),y=this.env.bind(b[0]),code=this.read(type,x,y,body);
    this.readers.set(name,type);
    const args="("+x+": "+type.type+", "+y+": i128)";
    // Both packed and aligned values carry their own offset. Reuse only
    // functions with identical checked implementation and JS parameter names.
    const same=this.impls.get(code);
    if(same)return "const "+name+": "+args+" => i128 = "+same+";";
    this.impls.set(code,name);
    return "function "+name+args+": i128 {\n"+indent(code)+"\n}";
  }
}
