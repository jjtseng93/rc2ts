import {attributeComment,metadataAttribute} from "./item-attributes";
import {functionHeader,parts,type Row} from "./item-syntax";
import {indent} from "./record-code";
import {pathAt,typeName} from "./record-fields";
import {attributes,type RecordScope} from "./record-index";
import {groupEnd} from "./rust";
import {floatLiteral,type Item,vectorBlock,VectorImports,vectorItems} from "./host-vector-syntax";

type Shape={scalar:string;lanes:number};
type RecordVector=Shape&{name:string;type:string;methods:Map<string,string>};
type Value={code:string;type:string;vector?:RecordVector;array?:Shape};

function shape(row:Row,scope:RecordScope):Shape{
  const scalar=row[1];
  if(row.length!==5||row[0]!=="["||!["f32","f64"].includes(scalar)||row[2]!==";"||
     !/^[1-9]\d*$/.test(row[3])||row[4]!=="]"||!scope.primitive(scalar))
    throw SyntaxError("expected a fixed-length floating array");
  const lanes=Number(row[3]);
  if(lanes>65535)throw SyntaxError("SIMD lane count out of range");
  return {scalar,lanes};
}

function same(a:Shape,b:Shape){return a.scalar===b.scalar&&a.lanes===b.lanes;}

class Repr extends VectorImports{
  readonly vectors=new Map<string,RecordVector>();
  private intrinsics=0;
  record({row,attrs}:Item){
    const derives=new Set<string>();
    let simd=false;
    for(const attr of attrs){
      if(attr.join(" ")==="repr ( simd )"&&!simd){simd=true;continue;}
      if(metadataAttribute(attr))continue;
      if(attr[0]!=="derive"||attr[1]!=="("||groupEnd(attr,1)!==attr.length)throw SyntaxError("unsupported SIMD attribute");
      for(const d of parts(attr.slice(2,-1))){
        if(d.length!==1||!["Copy","Clone","Debug","PartialEq"].includes(d[0])||!this.scope.prelude(d[0])||derives.has(d[0]))
          throw SyntaxError("invalid SIMD derive");
        derives.add(d[0]);
      }
    }
    const name=this.bind(row[1]);
    if(!simd||!derives.has("Copy")||!derives.has("Clone")||row[2]!=="("||groupEnd(row,2)!==row.length-1||
       row.at(-1)!==";"||this.vectors.has(name)||this.functions.has(name))throw SyntaxError("expected a copyable SIMD tuple");
    const field=parts(row.slice(3,-2));
    if(field.length!==1)throw SyntaxError("expected a single SIMD array field");
    const layout=shape(field[0].slice(Number(field[0][0]==="pub")),this.scope);
    const type=this.use("Lanes")+"<"+this.use(layout.scalar)+", "+layout.lanes+">";
    this.vectors.set(name,{...layout,name,type,methods:new Map()});
  }

  methods({row,comments}:Item){
    const vector=this.vectors.get(row[1]);
    if(!vector||row[2]!=="{"||groupEnd(row,2)!==row.length||row.length===4)throw SyntaxError("expected an inherent SIMD implementation");
    for(let i=3;i<row.length-1;){
      if(row[i].startsWith("//")){comments=[...comments,row[i++]];continue;}
      const {attrs,end}=attributes(row,i),fn=functionHeader(row,end);
      if(!fn||fn.generics.length||fn.predicates.length||fn.params.length!==1||fn.params[0].join(" ")!=="self"||
         attrs.some(a=>!metadataAttribute(a))||!same(shape(fn.result,this.scope),vector)||row[fn.body]!=="{")
        throw SyntaxError("expected a same-layout SIMD conversion");
      const next=groupEnd(row,fn.body),body=row.slice(fn.body+1,next-1),name=typeName(fn.name);
      if(body[0]!=="unsafe"||body[1]!=="{"||groupEnd(body,1)!==body.length||vector.methods.has(name)||["lanes","constructor"].includes(name))
        throw SyntaxError("invalid SIMD method");
      const call=pathAt(body,2);
      const target=call.path.length===1?this.imported(call.path[0]):this.external(call.path);
      if(!["mem::transmute","intrinsics::transmute"].includes(target)||body.slice(call.end).join(" ")!=="( self ) }")
        throw SyntaxError("expected a standard same-layout transmute");
      const transmute=this.use("simd_transmute",call.path.at(-1)!);
      const notes=attrs.map(attr=>attributeComment(["#","[",...attr,"]"]));
      vector.methods.set(name,[...comments,...notes,name+"(): "+vector.type+" { return "+transmute+"(this); }"].join("\n"));
      comments=[];
      i=next;
    }
    if(comments.length)throw SyntaxError("trailing comments in SIMD implementation");
  }

  private lane(row:Row,type:string,locals:Map<string,Value>){
    const slot=locals.get(row[0]);
    if(row.length===1&&slot?.type===type&&!slot.array&&!slot.vector)return slot.code;
    if(row[0]===type&&row[1]==="::"&&row.length===3&&["NAN","INFINITY","NEG_INFINITY","MIN","MAX"].includes(row[2]))
      return this.use(type)+"."+row[2];
    return floatLiteral(row,type);
  }

  private value(row:Row,locals:Map<string,Value>,unsafe:boolean):Value{
    const name=row[0],local=locals.get(name);
    if(local&&row.length===1)return local;
    if(local?.vector&&row.length===5&&row[1]==="."&&row[3]==="("&&row[4]===")"&&local.vector.methods.has(row[2]))
      return {type:local.vector.type,array:local.vector,code:local.code+"."+row[2]+"()"};
    if(["f32","f64"].includes(name)&&this.scope.primitive(name))return {type:name,code:this.lane(row,name,locals)};
    if(local||row[1]!=="("||groupEnd(row,1)!==row.length)throw SyntaxError("invalid SIMD call");
    const args=parts(row.slice(2,-1),true),vector=this.vectors.get(name);
    if(vector){
      if(args.length!==1||args[0][0]!=="["||groupEnd(args[0],0)!==args[0].length)
        throw SyntaxError("expected SIMD array");
      const lanes=parts(args[0].slice(1,-1),true);
      if(lanes.length!==vector.lanes)throw SyntaxError("incorrect SIMD length");
      const input=lanes.map(l=>this.lane(l,vector.scalar,locals));
      return {type:name,vector,code:"new "+name+"(["+input.join(", ")+"])"};
    }
    const target=this.imported(name).match(/^intrinsics::simd::(simd_(?:minimum|maximum)_number_nsz)$/)?.[1];
    if(!target||args.length!==2||!unsafe)throw SyntaxError("unsupported SIMD intrinsic");
    const [x,y]=args.map(a=>this.value(a,locals,unsafe));
    if(!x.vector||x.vector!==y.vector)throw SyntaxError("different SIMD representations");
    this.intrinsics++;
    const call=this.use(target,name)+"("+x.code+", "+y.code+")";
    return {type:x.type,vector:x.vector,code:"new "+x.type+"("+call+")"};
  }

  private statement(row:Row,locals:Map<string,Value>,unsafe:boolean){
    if(row[0]==="let"&&row[2]==="="){
      const name=this.bind(row[1]),previous=locals.get(name),id=previous?"$"+previous.code:name;
      if(this.vectors.has(name)||this.functions.has(name))throw SyntaxError("shadowed SIMD declaration");
      const value=this.value(row.slice(3),locals,unsafe);
      locals.set(name,{...value,code:id});
      return "let "+id+" = "+value.code+";";
    }
    if(row[0]==="assert_eq"&&row[1]==="!"&&row[2]==="("&&groupEnd(row,2)===row.length){
      const args=parts(row.slice(3,-1),true);
      if(args.length!==2)throw SyntaxError("expected an array comparison");
      const [x,y]=args.map(a=>this.value(a,locals,unsafe));
      if(!x.array||!y.array||!same(x.array,y.array))throw SyntaxError("expected comparable arrays");
      return this.assertion()+"("+x.code+", "+y.code+");";
    }
    if(row.length===3&&row[1]==="("&&row[2]===")"&&this.functions.has(row[0]))return row[0]+"();";
    throw SyntaxError("unsupported vector statement");
  }

  emit(items:Item[]){
    for(const item of items){
      if(item.row[0]==="struct")this.record(item);
      if(item.row[0]==="fn"){
        const name=this.declare(item.row);
        if(this.vectors.has(name))throw SyntaxError("ambiguous SIMD declaration");
      }
    }
    for(const item of items)if(item.row[0]==="impl")this.methods(item);
    const output:Row=[];
    for(const {row,comments} of items){
      const name=row[1];
      if(row[0]==="struct"){
        const v=this.vectors.get(name)!;
        const body=["constructor(readonly lanes: "+v.type+") {}",...v.methods.values()].join("\n");
        output.push([...comments,"class "+name+" {",indent(body),"}"].join("\n"));
      }else if(row[0]==="fn"){
        const body=vectorBlock(this.functions.get(name)!,new Map<string,Value>(),false,(s,m,u)=>this.statement(s,m,u));
        output.push([...comments,"function "+name+"() {",indent(body),"}"].join("\n"));
      }
    }
    if(!this.intrinsics)throw SyntaxError("missing SIMD operations");
    return output;
  }
}

export function reprSimd(tokens:Row,scope:RecordScope){
  const {items,header,footer,uses}=vectorItems(tokens);
  const ctx=new Repr(scope,uses);
  const output=ctx.emit(items);
  return [...header,ctx.render(),"",output.join("\n\n"),...footer,"","main();",""].join("\n");
}
