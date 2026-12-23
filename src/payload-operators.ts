// Resolve the operator trait and both operands in the defining module.
// Only expressions whose checked operation and failure path are known
// can become methods of an immutable scalar record.
import {parts,type Row} from "./item-syntax";
import {metadataAttribute} from "./item-attributes";
import {indent,stringToken} from "./record-code";
import {matchRows} from "./record-repetitions";
import {typeName} from "./record-fields";
import type {RecordBinding} from "./record-index";
import {members,method,ty,type Type} from "./receiver-types";
import {typedIntegerText} from "./package-constants";
import type {Calls} from "./receiver-calls";
import {id} from "./receiver-inputs";
import type {Portion} from "./receiver-contract";

type Signature={instance:boolean;params:string[];type:string};
export type Operators={mul?:boolean;reverse?:boolean};

function panic(row:Row,left:string,right:string){
  if(row[0]!=="panic"||row[1]!=="!"||row[2]!=="("||row.at(-1)!==")")return;
  const [fmt,l,r,...rest]=parts(row.slice(3,-1),true);
  if(rest.length||fmt?.length!==1||l?.join("")!==left||r?.join("")!==right)return;
  const chunks=stringToken(fmt[0])?.split("{}");
  if(!chunks||chunks.length!==3||chunks.some(part=>/[{}]/.test(part)))return;
  const text=(s:string)=>s.startsWith("self.")?"this."+s.slice(5):s;
  const [a,b,c]=chunks.map(s=>JSON.stringify(s));
  return "panic("+a+" + "+text(left)+" + "+b+" + "+text(right)+" + "+c+")";
}

function multiply(row:Row,name:string,param:string,table:ReadonlyMap<string,Signature>){
  const open=row.indexOf("{"),read=table.get(row[3]),lhs="self."+row[3]+"()";
  if(!read?.instance||read.params.length||read.type!=="u64"||
     row.slice(1,open).join("")!==lhs+".checked_mul("+param+")")return;
  const arms=matchRows(row,open);
  if(!arms||arms.length!==2||arms[1].pattern.join("")!=="None")return;
  const {pattern,expr}=arms[0],ctor=expr[2],make=table.get(ctor);
  if(pattern.length!==4||pattern[0]!=="Some"||pattern[1]!=="("||pattern[3]!==")"||
     !make||make.instance||make.params.join()!=="TryInto<u64>"||make.type!==name)return;
  const key=typeName(pattern[2]);
  if([param,name,"u64","panic","self","this"].includes(key)||expr.join("")!==name+"::"+ctor+"("+key+")")return;
  const error=panic(arms[1].expr,lhs,param);
  if(!error)return;
  return [
    "const "+key+" = u64.checked_mul(this."+row[3]+"(), "+param+");",
    "if ("+key+" !== null) { return "+name+"."+ctor+"("+key+"); }",
    "return "+error+";",
  ];
}

export function scalarOperators(p:Portion,b:RecordBinding,table:ReadonlyMap<string,Signature>,source:{rs:string;ts:string}){
  const ops:Operators={},name=b.name,scope=b.owner;
  if(!scope.primitive("u64")||!scope.prelude("panic")||!scope.prelude("None")||!scope.prelude("Some"))return ops;
  const methods:Row=[],original:Row=[];
  for(const d of scope.source().implementations){
    const row=d.row.slice(d.start),trait=row[1],open=row.indexOf("{");
    if(d.vis||d.attrs.some(a=>!metadataAttribute(a))||row[0]!=="impl"||trait!=="Mul"||table.has("mul"))continue;
    const head=row.slice(2,open).join(" ");
    const reverse=head==="< "+name+" > for u64";
    if(!reverse&&head!=="< u64 > for "+name)continue;
    const item=scope.find([trait]);
    if(!item?.external||!/^(?:std|core)::ops::(?:arith::)?Mul$/.test(item.external))continue;
    const [output,fn,...other]=members(row,open);
    if(other.length||output?.row.join(" ")!=="type Output = "+name+" ;"||!fn||fn.vis||
       fn.attrs.some(a=>!metadataAttribute(a)))continue;
    const f=method(fn),body=f?.body;
    if(!f||!body||f.receiver!=="value"||f.name!=="mul"||f.result.join("")!==name||
       f.generics.length||f.predicates.length||f.params.length!==1||f.params[0].type.join("")!==(reverse?name:"u64"))continue;
    const param=typeName(f.params[0].name);
    if([name,"this","self","panic","u64"].includes(param))continue;
    let text:string;
    if(reverse){
      if(ops.reverse||body.join(" ")!==param+" * self")continue;
      text="public static mul(self: u64, "+param+": "+name+"): "+name+" { return "+param+".mul(self); }";
      ops.reverse=true;
    }else{
      const lines=multiply(body,name,param,table);
      if(ops.mul||!lines)continue;
      text="public mul("+param+": u64): "+name+" {\n"+lines.map(indent).join("\n")+"\n}";
      ops.mul=true;
    }
    original.push(d.row.join(" "));
    methods.push(indent(text));
  }
  if(!ops.mul)return {};
  p.nativeUses.set("Mul",scope.find(["Mul"])!);
  p.compat.add("panic");p.compat.add("u64");
  source.rs+="\n"+original.join("\n");
  source.ts=source.ts.slice(0,-1)+methods.join("\n")+"\n}";
  return ops;
}

export function product(c:Calls,row:Row,op:number,expected?:Type){
  const b=expected?.binding;
  if(!b||expected.borrow||row[op]!=="*")return;
  const ops=c.graph.operators.get(id(b));
  if(!ops?.mul)return;
  // The literal has no side effects, so the verified forwarding arm may
  // place it after the value. Other expressions keep their original order.
  const reversed=op===1&&typedIntegerText(row[0],"u64")!==undefined;
  if(reversed&&!ops.reverse)throw SyntaxError("unverified reverse multiplication");
  const value=c.expr(reversed?row.slice(op+1):row.slice(0,op),expected);
  const count=c.expr(reversed?row.slice(0,op):row.slice(op+1),ty("u64"));
  c.match(value.type,expected);c.match(count.type,ty("u64"));
  return {text:value.text+".mul("+count.text+")",type:expected};
}
