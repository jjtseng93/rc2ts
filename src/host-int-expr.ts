// Only accept integer expressions with a proven Rust width. Operators
// check every intermediate before a wider cast can conceal an overflow.
import type {Row} from "./item-syntax";
import {groupEnd} from "./rust";
import {width,wordLiteral,type WordBindings} from "./host-word-expr";

type Expr={code:string;kind:"scalar"|"tuple"|"option";receiver?:string;boxed?:boolean};
const scalar=(code:string,receiver?:string):Expr=>({code,kind:"scalar",receiver});
function operator(row:Row){
  let rank=9,op="",at=-1;
  for(let i=0;i<row.length;i++){
    const t=row[i];
    if(t==="("){i=groupEnd(row,i)-1;continue;}
    const shift=(t==="<"||t===">")&&row[i+1]===t;
    const r=shift?1:t==="+"||t==="-"?2:t==="*"||t==="/"?3:t==="as"?4:t==="."?5:0;
    if(i&&r&&r<=rank){rank=r;op=shift?t+t:t;at=i;}
    if(shift)i++;
  }
  return {op,at};
}

export class IntExpr {
  readonly aliases=new Map<string,string>();
  readonly values=new Map<string,string>();
  constructor(readonly env:WordBindings){}
  type(key:string){return this.aliases.has(key)?key:this.env.primitive(key);}
  private infer(row:Row){
    const found=new Set<string>();
    for(const t of row){
      const type=this.values.get(t)??(this.aliases.has(t)?t:wordLiteral([t])?.type);
      if(type)found.add(type);
    }
    if(found.size>1)throw SyntaxError("ambiguous integer source");
    return this.type([...found][0]??"i32");
  }
  private scalar(row:Row,type:string){
    const value=this.parse(row,type);
    if(value.kind!=="scalar")throw SyntaxError("expected a scalar operand");
    return value;
  }
  parse(row:Row,type:string):Expr{
    const first=row[0],literal=wordLiteral(row);
    if(literal)return scalar(width(literal,this.aliases.get(type)??type).code);
    if(row.length===1&&this.values.get(first)===type)return scalar(first+".n",first);
    if(row.length===3&&first===type&&row[1]==="::"&&["MIN","MAX"].includes(row[2]))return scalar(first+"."+row[2]);
    if(first==="("&&groupEnd(row,0)===row.length)return this.parse(row.slice(1,-1),type);
    if(this.env.imports.get(first)==="black_box"&&row[1]==="("&&groupEnd(row,1)===row.length)
      return {...scalar(this.env.use("black_box",first)+"("+this.scalar(row.slice(2,-1),type).code+")"),boxed:true};
    const {at,op}=operator(row);
    if(at<0)throw SyntaxError("unsupported integer expression "+row.join(" "));
    const lhs=row.slice(0,at),rhs=row.slice(at+(op==="as"?1:op.length));
    if(op==="as"){
      if(rhs.length!==1||rhs[0]!==type)throw SyntaxError("unexpected integer cast");
      return scalar(this.env.use("narrow")+"("+type+", "+this.scalar(lhs,this.infer(lhs)).code+")");
    }
    const left=this.scalar(lhs,type);
    if(op==="."){
      const method=rhs[0];
      const m=/^(checked|wrapping|saturating|overflowing)_(add|sub|mul|div|shl|shr)$/.exec(method);
      if(!m||rhs[1]!=="("||groupEnd(rhs,1)!==rhs.length)throw SyntaxError("unsupported integer method");
      const shift=m[2].startsWith("sh");
      if(shift&&!["checked","wrapping"].includes(m[1]))throw SyntaxError("invalid shift method");
      const arg=rhs.slice(2,-1);
      if(shift&&!this.env.scope.primitive("u32"))throw SyntaxError("shadowed shift count");
      const n=this.scalar(arg,shift?"u32":type);
      const receiver=left.receiver??"new "+this.env.use("Integer")+"("+type+", "+left.code+")";
      return {code:receiver+"."+method+"("+n.code+")",kind:m[1]==="checked"?"option":m[1]==="overflowing"?"tuple":"scalar"};
    }
    if(op==="<<"||op===">>"){
      const amount=this.scalar(rhs,this.infer(rhs));
      const code=left.code+" "+op+" "+this.env.use("shift")+"("+type+", "+amount.code+")";
      return scalar(this.env.use("narrow")+"("+type+", "+code+")");
    }
    // A program can use the same black_box with both enums and integer values.
    // Restore the precise BigInt domain before native arithmetic.
    const exact=(v:Expr)=>v.boxed?"BigInt("+v.code+")":v.code;
    return scalar(type+".check("+exact(left)+" "+op+" "+exact(this.scalar(rhs,type))+")");
  }
}
