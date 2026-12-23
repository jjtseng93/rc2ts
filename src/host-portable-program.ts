import {parts,type Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {indent} from "./record-code";
import {memberName} from "./record-fields";
import type {RecordScope} from "./record-index";
import {groupEnd,tsName} from "./rust";
import {floatLiteral,vectorBlock,VectorImports,vectorItems} from "./host-vector-syntax";
import {bits,width,wordLiteral,type Term} from "./host-word-expr";

type Kind="integer"|"vector"|"array"|"buffer"|"borrow"|"mutBorrow"|"ptrs"|"mutPtrs"|"mask"|"unit";
type Type={kind:Kind;scalar:string;count:number};
type Expr=Type&{code:string};
type Local=Expr&{name:string;mutable:boolean;slot:boolean};
const unit={kind:"unit",scalar:"()",count:0} as const;
const int=/^[iu](?:8|16|32|64|size)$/;
const sizes=/^(?:1|2|4|8|16|32|64)$/;
function type(kind:Kind,scalar:string,count=1):Type{return {kind,scalar,count};}
function checked(value:Expr,want:Type){
  if(value.kind!==want.kind||value.scalar!==want.scalar||value.count!==want.count)
    throw SyntaxError("incompatible SIMD argument");
  return value.code;
}
function arrayParts(row:Row){
  if(row[0]!=="["||groupEnd(row,0)!==row.length)throw SyntaxError("expected an array");
  return parts(row.slice(1,-1),true);
}
function integerOperand(row:Row,scalar:string,env:Portable):Term{
  if(!int.test(scalar)||!env.scope.primitive(scalar))throw SyntaxError("invalid SIMD integer");
  const literal=wordLiteral(row);
  if(literal)return width(literal,scalar);
  if(row.length===3&&row[0]===scalar&&row[1]==="::"&&["MIN","MAX"].includes(row[2])){
    const top=1n<<BigInt(bits(scalar)-Number(scalar[0]==="i"));
    const n=row[2]==="MAX"?top-1n:scalar[0]==="i"?-top:0n;
    return {kind:"integer",type:scalar,literal:n,code:env.use(scalar)+"."+row[2]};
  }
  throw SyntaxError("expected an integer literal or bound");
}
function integerCode(row:Row,scalar:string,env:Portable){
  const split=row.findIndex((t,i)=>i>0&&(t==="+"||t==="-"));
  if(split<0)return integerOperand(row,scalar,env).code;
  const a=integerOperand(row.slice(0,split),scalar,env),b=integerOperand(row.slice(split+1),scalar,env);
  // Check constant overflow at the source width, leaving arithmetic in TS.
  const literal=row[split]==="+"?a.literal!+b.literal!:a.literal!-b.literal!;
  width({kind:"integer",type:scalar,literal,code:""},scalar);
  return a.code+" "+row[split]+" "+b.code;
}

class Portable extends VectorImports{
  readonly aliases=new Map<string,string>();
  private alias(key:string,path:string){
    const m=/^(?:core_simd::alias|simd::prelude)::([iu](?:8|16|32|64|size)|f32|f64)x(\d+)$/.exec(path);
    if(!m||!sizes.test(m[2])||!this.scope.primitive(m[1])||this.bound.has(key)&&!this.aliases.has(key)||this.imports.has(key))
      throw SyntaxError("unknown portable SIMD type");
    this.bound.add(key);
    const scalar=m[1],count=Number(m[2]);
    const value=this.use("Simd")+"."+(int.test(scalar)?"int":"float")+"("+this.use(scalar)+", "+count+")";
    this.aliases.set(key,"const "+key+" = "+value+";");
    return type("vector",scalar,count);
  }
  private trait(kind:"Int"|"Uint"|"Float"){
    const key="Simd"+kind,path=this.imported(key);
    if(path!=="core_simd::simd::num::"+kind.toLowerCase()+"::"+key&&path!=="simd::prelude::"+key)
      throw SyntaxError("missing standard SIMD trait "+key);
  }
  pointerType(row:Row){
    const [name,open,star,qualifier,scalar,comma,count,close]=row;
    if(row.length!==8||open!=="<"||star!=="*"||!["const","mut"].includes(qualifier)||comma!==","||close!==">"||
       !int.test(scalar)||!this.scope.primitive(scalar)||!sizes.test(count)||
       !["core_simd::vector::Simd","simd::prelude::Simd"].includes(this.imported(name)))
      throw SyntaxError("expected a vector of primitive pointers");
    const writable=qualifier==="mut",pointer=this.use(writable?"RawMut":"Raw");
    return {type:type(writable?"mutPtrs":"ptrs",scalar,Number(count)),
      code:this.use("Simd",name)+"<"+pointer+"<"+this.use(scalar)+">, "+count+">"};
  }
  private pointers(row:Row,hint:Type,locals:Map<string,Local>){
    const data=arrayParts(row),writable=hint.kind==="mutPtrs",nullFn=writable?"null_mut":"null";
    if(data.length!==hint.count)throw SyntaxError("incorrect pointer count");
    return data.map(p=>{
      if(p.length===7&&p[1]==="::"&&p[3]==="::"&&p[4]===nullFn&&p[5]==="("&&p[6]===")"&&
         this.external([p[0],p[2],p[4]])==="ptr::"+nullFn)return this.use("ptr")+"."+nullFn+"()";
      const slot=locals.get(p[3]);
      if(p.length!==4||p[0]!=="&"||p[1]!=="raw"||p[2]!== (writable?"mut":"const")||!slot?.slot||
         slot.scalar!==hint.scalar||slot.kind!=="integer"||writable&&!slot.mutable)
        throw SyntaxError("expected the address of a live scalar");
      return slot.name;
    });
  }
  private array(row:Row,scalar?:string,mutable=false,narrow=true):Expr{
    const items=arrayParts(row),repeat=items.length===1&&items[0][1]===";";
    const first=items[0]?.[0],kind=scalar??(first&&wordLiteral([first])?.type);
    if(!kind||!this.scope.primitive(kind))throw SyntaxError("missing scalar type for array");
    if(repeat){
      if(!int.test(kind)||items[0].length!==3||!/^(0|[1-9]\d*)$/.test(items[0][2]))throw SyntaxError("unsupported repeated value");
      const count=Number(items[0][2]),init=integerCode([first],kind,this);
      if(count>0xffff_ffff)throw SyntaxError("array too long");
      const array=mutable?(kind[0]==="u"?"BigUint64Array":"BigInt64Array"):"Array<bigint>";
      return {...type(mutable?"buffer":"array",kind,count),code:"new "+array+"("+count+").fill("+init+")"};
    }
    const values=items.map(r=>{
      if(int.test(kind))return integerCode(r,kind,this);
      if(!["f32","f64"].includes(kind))throw SyntaxError("unsupported SIMD lane");
      if(r.length===3&&r[0]===kind&&r[1]==="::"&&["NAN","MAX","MIN","INFINITY","NEG_INFINITY"].includes(r[2]))
        return this.use(kind)+"."+r[2];
      return floatLiteral(r,kind,narrow);
    });
    if(mutable)throw SyntaxError("unverified mutable SIMD input");
    return {...type("array",kind,values.length),code:"["+values.join(", ")+"]"};
  }
  private associated(name:string,method:string,args:Row[],locals:Map<string,Local>,unsafe:boolean,hint?:Type):Expr{
    const path=this.imported(name);
    const input=(i:number)=>this.expr(args[i],locals,unsafe);
    if(["core_simd::masks::Mask","simd::prelude::Mask"].includes(path)&&method==="from_array"&&args.length===1){
      const mask=arrayParts(args[0]);
      if(!sizes.test(String(mask.length))||mask.some(v=>v.length!==1||!["true","false"].includes(v[0])))
        throw SyntaxError("expected a boolean mask");
      return {...type("mask","bool",mask.length),code:this.use("Mask",name)+".from_array(["+mask.map(v=>v[0]).join(", ")+"])"};
    }
    if(["core_simd::vector::Simd","simd::prelude::Simd"].includes(path)){
      const prefix=this.use("Simd",name)+"."+method+"(";
      if(method==="from_array"&&args.length===1&&hint&&(hint.kind==="ptrs"||hint.kind==="mutPtrs")){
        const values=this.pointers(args[0],hint,locals);
        return {...hint,code:prefix+"["+values.join(", ")+"])"};
      }
      if(unsafe&&method==="gather_select_ptr"&&args.length===3){
        const ptrs=input(0),mask=input(1),fallback=input(2);
        const {scalar,count}=ptrs;
        if(ptrs.kind!=="ptrs")throw SyntaxError("expected const pointers");
        checked(mask,type("mask","bool",count));
        checked(fallback,type("vector",scalar,count));
        return {...fallback,code:prefix+[ptrs,mask,fallback].map(v=>v.code).join(", ")+")"};
      }
      throw SyntaxError("unsupported pointer SIMD operation");
    }
    const vector=this.alias(name,path),{scalar,count}=vector,prefix=name+"."+method+"(";
    if(method==="from_array"&&args.length===1){
      // FloatType.from_array performs the actual narrowing at construction.
      const values=checked(this.array(args[0],scalar,false,false),type("array",scalar,count));
      return {...vector,code:prefix+values+")"};
    }
    if(int.test(scalar)&&method==="splat"&&args.length===1)
      return {...vector,code:prefix+integerCode(args[0],scalar,this)+")"};
    if(int.test(scalar)&&method==="gather_or_default"&&args.length===2){
      const array=input(0),indices=input(1);
      if(array.kind!=="borrow"||array.scalar!==scalar)throw SyntaxError("expected a borrowed source array");
      checked(indices,type("vector","usize",count));
      return {...vector,code:prefix+array.code+", "+indices.code+")"};
    }
    throw SyntaxError("unsupported SIMD constructor");
  }

  private method(value:Expr,cursor:MethodSyntax,locals:Map<string,Local>,unsafe:boolean):Expr{
    if(value.kind!=="vector")throw SyntaxError("expected a SIMD receiver");
    const name=cursor.take(),{scalar,count}=value;
    let cast="";
    if(cursor.accept("::","<")){
      cast=cursor.take();
      cursor.need(">");
      if(name!=="cast"||!int.test(cast)||!this.scope.primitive(cast))throw SyntaxError("invalid SIMD cast");
    }
    const args=parts(cursor.group("("),true),prefix=value.code+"."+name+"(";
    if(name==="to_array"&&!args.length)return {...type("array",scalar,count),code:prefix+")"};
    if(name==="cast"&&cast&&!args.length&&["f32","f64"].includes(scalar)){
      this.trait("Float");
      return {...type("vector",cast,count),code:prefix+this.use(cast)+")"};
    }
    if(!int.test(scalar))throw SyntaxError("expected SIMD integers");
    const input=(i:number)=>this.expr(args[i],locals,unsafe);
    if(["saturating_add","saturating_sub"].includes(name)&&args.length===1){
      this.trait(scalar[0]==="i"?"Int":"Uint");
      return {...value,code:prefix+checked(input(0),value)+")"};
    }
    if(["saturating_neg","saturating_abs"].includes(name)&&scalar[0]==="i"&&!args.length){
      this.trait("Int");
      return {...value,code:prefix+")"};
    }
    if(args.length===2&&(name==="scatter"||unsafe&&name==="scatter_select_ptr")){
      const dest=input(0),indices=input(1);
      if(name==="scatter"){
        if(dest.kind!=="mutBorrow"||dest.scalar!==scalar)throw SyntaxError("expected a mutable output slice");
        checked(indices,type("vector","usize",count));
      }else{
        checked(dest,type("mutPtrs",scalar,count));
        checked(indices,type("mask","bool",count));
      }
      return {...unit,code:prefix+dest.code+", "+indices.code+")"};
    }
    throw SyntaxError("unsupported SIMD operation "+name);
  }

  private expr(row:Row,locals:Map<string,Local>,unsafe:boolean,hint?:Type,mutable=false):Expr{
    if(!row.length)throw SyntaxError("empty vector expression");
    if(!unsafe&&row[0]==="unsafe"&&row[1]==="{"&&groupEnd(row,1)===row.length)
      return this.expr(row.slice(2,-1),locals,true,hint);
    if(row[0]==="[")return this.array(row,hint?.scalar,mutable);
    if(row[0]==="&"){
      const mut=row[1]==="mut",place=locals.get(row[mut?2:1]);
      if(row.length!==(mut?3:2)||!place||(mut?place.kind!=="buffer"||!place.mutable:place.kind!=="array"))
        throw SyntaxError("unverified SIMD array borrow");
      return {...type(mut?"mutBorrow":"borrow",place.scalar,place.count),code:place.code};
    }
    const integer=wordLiteral(row);
    if(integer){
      const scalar=hint?.scalar??integer.type;
      if(!int.test(scalar)||!this.scope.primitive(scalar))throw SyntaxError("missing SIMD integer type");
      return {...type("integer",scalar),code:width(integer,scalar).code};
    }
    const cursor=new MethodSyntax(row),name=cursor.take(),local=locals.get(name);
    let value:Expr;
    if(local)value=local;
    else if(cursor.accept("::")){
      const method=cursor.take();
      value=this.associated(name,method,parts(cursor.group("("),true),locals,unsafe,hint);
    }else{
      const args=parts(cursor.group("("),true);
      if(!args.length&&this.functions.has(name))value={...unit,code:name+"()"};
      else if(args.length===1&&this.imported(name)==="hint::black_box"){
        const arg=this.expr(args[0],locals,unsafe,hint);
        if(arg.kind==="unit")throw SyntaxError("expected a numeric value");
        value={...arg,code:this.use("black_box",name)+"("+arg.code+")"};
      }else throw SyntaxError("unexpected SIMD call");
    }
    while(cursor.accept("."))value=this.method(value,cursor,locals,unsafe);
    cursor.done();
    return value;
  }

  private assertionCall(row:Row,locals:Map<string,Local>,unsafe:boolean){
    const args=parts(row.slice(3,-1),true);
    if(args.length!==2)throw SyntaxError("expected a pair of SIMD values");
    const a=this.expr(args[0],locals,unsafe),t=a.kind==="buffer"?type("array",a.scalar,a.count):a;
    const b=this.expr(args[1],locals,unsafe,t);
    checked(b,t);
    if(!["integer","array","vector"].includes(t.kind))throw SyntaxError("unverified vector comparison");
    const plain=(v:Expr)=>v.kind==="buffer"?"Array.from("+v.code+")":v.kind==="vector"?v.code+".to_array()":v.code;
    return this.assertion(t.kind==="integer")+"("+plain(a)+", "+plain(b)+");";
  }

  functionBody(row:Row){
    const addressed=new Set<string>();
    for(let i=0;i<row.length-3;i++)if(row[i]==="&"&&row[i+1]==="raw")addressed.add(row[i+3]);
    return vectorBlock(row,new Map<string,Local>(),false,(stmt,locals,unsafe)=>{
      if(stmt[0]==="let"){
        const mutable=stmt[1]==="mut",at=mutable?2:1,eq=stmt.indexOf("=");
        const key=memberName(stmt[at]),previous=locals.get(key);
        const name=previous?"$"+previous.name:tsName(key);
        if(this.imports.has(key)||this.functions.has(key)||this.aliases.has(key)||
           ["Math","Array","BigInt64Array","BigUint64Array","undefined"].includes(key))
          throw SyntaxError("shadowed portable SIMD name");
        this.bound.add(key);
        const hint=stmt[at+1]===":"?this.pointerType(stmt.slice(at+2,eq)):undefined;
        if(eq<0||!hint&&eq!==at+1)throw SyntaxError("unexpected SIMD declaration");
        const rhs=this.expr(stmt.slice(eq+1),locals,unsafe,hint?.type,mutable);
        if(hint)checked(rhs,hint.type);
        if(!["array","buffer","integer","vector","ptrs","mutPtrs","mask"].includes(rhs.kind)||
           mutable&&rhs.kind!=="integer"&&rhs.kind!=="buffer")throw SyntaxError("unsupported SIMD storage");
        // Mutable buffers need an independent array when copied by value.
        const init=rhs.kind==="buffer"&&stmt[eq+1]!=="["?rhs.code+".slice()":rhs.code;
        const slot=addressed.has(key)&&rhs.kind==="integer";
        locals.set(key,{...rhs,mutable,slot,name,code:name+(slot?".value":"")});
        return "let "+name+(hint?": "+hint.code:"")+" = "+(slot?"{ value: "+init+" }":init)+";";
      }
      if(stmt[0]==="assert_eq"&&stmt[1]==="!"&&stmt[2]==="("&&groupEnd(stmt,2)===stmt.length)
        return this.assertionCall(stmt,locals,unsafe);
      return checked(this.expr(stmt,locals,unsafe),unit)+";";
    });
  }

  emit(){
    if(!this.aliases.size)throw SyntaxError("missing portable SIMD values");
    return [this.render(),"",...this.aliases.values()];
  }
}

export function portableSimd(tokens:Row,scope:RecordScope,cfg:ReadonlySet<string>){
  if(!cfg.has("target_pointer_width=64"))throw SyntaxError("unsupported pointer width");
  const {items,uses,header,footer}=vectorItems(tokens),ctx=new Portable(scope,uses);
  const names=items.map(item=>ctx.declare(item.row));
  const output=items.map(({comments},i)=>{
    const name=names[i],body=ctx.functionBody(ctx.functions.get(name)!);
    return [...comments,"function "+name+"() {",indent(body),"}"].join("\n");
  });
  return [...header,...ctx.emit(),"",output.join("\n\n"),...footer,"","main();",""].join("\n");
}
